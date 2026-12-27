export interface CaretPoint {
  node: Text;
  offset: number;
}

export interface PenSelectionAnchor {
  pageNumber: number;
  textLayer: HTMLElement;
  startNode: Text;
  startOffset: number;
  endNode: Text;
  endOffset: number;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function getFirstTextNode(el: Node): Text | null {
  if (el.nodeType === Node.TEXT_NODE) return el as Text;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode() as Text | null;
  while (node) {
    if ((node.nodeValue?.length ?? 0) > 0) return node;
    node = walker.nextNode() as Text | null;
  }
  return null;
}

function isInsideTextLayer(node: Node | null, textLayer: HTMLElement): boolean {
  return Boolean(node && textLayer.contains(node));
}

/**
 * Bullet-proof caret hit-testing inside a PDF.js v4 text layer.
 * Uses post-transform `span.getBoundingClientRect()` geometry as the primary source
 * so transformed, transparent, scanned-OCR, and 1-char-per-span Chinese PDFs all
 * resolve cleanly on Android WebView (both stylus and finger).
 */
export function resolveTextLayerCaret(
  clientX: number,
  clientY: number,
  textLayer: HTMLElement
): CaretPoint | null {
  const spans = textLayer.querySelectorAll('span');
  if (spans.length === 0) return null;

  type SpanHit = { span: HTMLSpanElement; rect: DOMRect; dx: number; dy: number; inside: boolean };
  let bestExact: SpanHit | null = null;
  let bestLine: SpanHit | null = null;
  let bestLineScore = Infinity;

  for (let i = 0; i < spans.length; i++) {
    const span = spans[i] as HTMLSpanElement;
    const raw = span.textContent;
    if (!raw || raw.length === 0) continue;
    const rect = span.getBoundingClientRect();
    if (rect.width <= 0.5 || rect.height <= 0.5) continue;

    const dx =
      clientX < rect.left ? rect.left - clientX : clientX > rect.right ? clientX - rect.right : 0;
    const dy =
      clientY < rect.top ? rect.top - clientY : clientY > rect.bottom ? clientY - rect.bottom : 0;
    const inside = dx === 0 && dy === 0;

    if (inside) {
      if (!bestExact || rect.width * rect.height < bestExact.rect.width * bestExact.rect.height) {
        bestExact = { span, rect, dx, dy, inside };
      }
      continue;
    }

    // Prefer spans on the same horizontal line band (vertical overlap or tight dy)
    if (dy > 44) continue;
    const score = dy * 4 + dx;
    if (score < bestLineScore) {
      bestLineScore = score;
      bestLine = { span, rect, dx, dy, inside };
    }
  }

  const chosen = bestExact ?? bestLine;
  if (chosen) {
    const textNode = getFirstTextNode(chosen.span);
    if (textNode && textNode.nodeValue && textNode.nodeValue.length > 0) {
      const len = textNode.nodeValue.length;
      const frac = clamp((clientX - chosen.rect.left) / Math.max(1, chosen.rect.width), 0, 1);
      // For exact 1-char spans, snap cleanly to start (left half) or end (right half)
      const offset = len === 1 ? (frac >= 0.45 ? 1 : 0) : clamp(Math.round(frac * len), 0, len);
      return { node: textNode, offset };
    }
  }

  // Secondary fallback: browser caretRangeFromPoint / caretPositionFromPoint
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  if (typeof doc.caretRangeFromPoint === 'function') {
    const r = doc.caretRangeFromPoint(clientX, clientY);
    if (r && isInsideTextLayer(r.startContainer, textLayer)) {
      const tn = getFirstTextNode(r.startContainer);
      if (tn && tn.nodeValue) {
        const len = tn.nodeValue.length;
        return {
          node: tn,
          offset: r.startContainer === tn ? clamp(r.startOffset, 0, len) : 0,
        };
      }
    }
  } else if (typeof doc.caretPositionFromPoint === 'function') {
    const pos = doc.caretPositionFromPoint(clientX, clientY);
    if (pos && isInsideTextLayer(pos.offsetNode, textLayer)) {
      const tn = getFirstTextNode(pos.offsetNode);
      if (tn && tn.nodeValue) {
        const len = tn.nodeValue.length;
        return {
          node: tn,
          offset: pos.offsetNode === tn ? clamp(pos.offset, 0, len) : 0,
        };
      }
    }
  }

  return null;
}

/**
 * Expands a single caret hit into a crisp initial word / character range.
 * Always handles 1-char-per-span PDFs cleanly so the entire character under the tip
 * is selected (never a collapsed 0-width range).
 */
export function startPenSelectionAtPoint(
  clientX: number,
  clientY: number,
  pageEl: HTMLElement
): PenSelectionAnchor | null {
  const pageNumber = Number(pageEl.dataset.pdfPage || 0);
  const textLayer = pageEl.querySelector('.pdf-text-layer') as HTMLElement | null;
  if (!pageNumber || !textLayer) return null;
  if (!textLayer.querySelector('span')) return null;

  const caret = resolveTextLayerCaret(clientX, clientY, textLayer);
  if (!caret) return null;

  const text = caret.node.nodeValue || '';
  if (!text.length) return null;

  let start = clamp(caret.offset >= text.length ? text.length - 1 : caret.offset, 0, text.length - 1);
  let end = Math.min(text.length, start + 1);

  const isAsciiWord = (ch: string) => /[A-Za-z0-9'\u2019-]/.test(ch);
  const ch = text[start];
  if (ch && isAsciiWord(ch) && text.length > 1) {
    while (start > 0 && isAsciiWord(text[start - 1])) start--;
    while (end < text.length && isAsciiWord(text[end])) end++;
  } else if (text.length > 1 && typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    try {
      const seg = new (Intl as unknown as {
        Segmenter: new (loc?: string, opts?: { granularity: string }) => {
          segment: (input: string) => Iterable<{ index: number; segment: string }>;
        };
      }).Segmenter('zh', { granularity: 'word' });
      for (const part of seg.segment(text)) {
        const pEnd = part.index + part.segment.length;
        if (start >= part.index && start < pEnd) {
          start = part.index;
          end = pEnd;
          break;
        }
      }
    } catch {
      // Keep single character range
    }
  }

  // If landing on whitespace inside a multi-char span, nudge to nearest non-space char
  if (!text.slice(start, end).trim()) {
    const prevIdx = text.slice(0, start).search(/\S\s*$/);
    if (prevIdx >= 0) {
      start = prevIdx;
      end = Math.min(text.length, start + 1);
    } else {
      const nextIdx = text.slice(end).search(/\S/);
      if (nextIdx >= 0) {
        start = end + nextIdx;
        end = Math.min(text.length, start + 1);
      } else {
        return null;
      }
    }
  }

  const range = document.createRange();
  range.setStart(caret.node, start);
  range.setEnd(caret.node, end);

  const sel = window.getSelection();
  if (!sel) return null;
  sel.removeAllRanges();
  sel.addRange(range);

  return {
    pageNumber,
    textLayer,
    startNode: caret.node,
    startOffset: start,
    endNode: caret.node,
    endOffset: end,
  };
}

function applyOrderedRange(
  aNode: Text,
  aOffset: number,
  bNode: Text,
  bOffset: number,
  requireNonEmpty = true
): boolean {
  const sel = window.getSelection();
  if (!sel) return false;

  const rA = document.createRange();
  rA.setStart(aNode, clamp(aOffset, 0, aNode.nodeValue?.length ?? 0));
  rA.collapse(true);

  const rB = document.createRange();
  rB.setStart(bNode, clamp(bOffset, 0, bNode.nodeValue?.length ?? 0));
  rB.collapse(true);

  const cmp = rA.compareBoundaryPoints(Range.START_TO_START, rB);
  const next = document.createRange();
  if (cmp <= 0) {
    next.setStart(rA.startContainer, rA.startOffset);
    next.setEnd(rB.startContainer, rB.startOffset);
  } else {
    next.setStart(rB.startContainer, rB.startOffset);
    next.setEnd(rA.startContainer, rA.startOffset);
  }

  if (requireNonEmpty && next.toString().trim().length === 0) return false;
  sel.removeAllRanges();
  sel.addRange(next);
  return true;
}

/**
 * Updates the active stylus selection range smoothly as the pen drags forward or backward.
 */
export function extendPenSelectionToPoint(
  anchor: PenSelectionAnchor,
  clientX: number,
  clientY: number
): boolean {
  const caret = resolveTextLayerCaret(clientX, clientY, anchor.textLayer);
  if (!caret) return false;

  const anchorStart = document.createRange();
  anchorStart.setStart(anchor.startNode, anchor.startOffset);
  anchorStart.collapse(true);

  const anchorEnd = document.createRange();
  anchorEnd.setStart(anchor.endNode, anchor.endOffset);
  anchorEnd.collapse(true);

  const cur = document.createRange();
  cur.setStart(caret.node, caret.offset);
  cur.collapse(true);

  if (cur.compareBoundaryPoints(Range.START_TO_START, anchorStart) < 0) {
    return applyOrderedRange(caret.node, caret.offset, anchor.endNode, anchor.endOffset, true);
  }
  if (cur.compareBoundaryPoints(Range.START_TO_START, anchorEnd) > 0) {
    return applyOrderedRange(anchor.startNode, anchor.startOffset, caret.node, caret.offset, true);
  }
  return applyOrderedRange(anchor.startNode, anchor.startOffset, anchor.endNode, anchor.endOffset, true);
}

/**
 * Adjusts either edge of an active selection from a draggable handle while keeping
 * the opposite boundary fixed.
 */
export function adjustSelectionWithFixedPoint(
  textLayer: HTMLElement,
  fixedNode: Text,
  fixedOffset: number,
  clientX: number,
  clientY: number
): boolean {
  const caret = resolveTextLayerCaret(clientX, clientY, textLayer);
  if (!caret) return false;
  return applyOrderedRange(fixedNode, fixedOffset, caret.node, caret.offset, true);
}

/**
 * Extracts exact Text node boundaries from the current live selection inside `textLayer`.
 */
export function getSelectionTextBounds(textLayer: HTMLElement): {
  startNode: Text;
  startOffset: number;
  endNode: Text;
  endOffset: number;
} | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const r = sel.getRangeAt(0);
  if (!textLayer.contains(r.commonAncestorContainer)) return null;

  const startNode = getFirstTextNode(r.startContainer);
  const endNode = getFirstTextNode(r.endContainer);
  if (!startNode || !endNode) return null;

  const sOff = r.startContainer === startNode ? r.startOffset : 0;
  const eOff =
    r.endContainer === endNode ? r.endOffset : (endNode.nodeValue?.length ?? 0);

  return {
    startNode,
    startOffset: clamp(sOff, 0, startNode.nodeValue?.length ?? 0),
    endNode,
    endOffset: clamp(eOff, 0, endNode.nodeValue?.length ?? 0),
  };
}
