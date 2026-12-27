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

function isInsideTextLayer(node: Node | null, textLayer: HTMLElement): node is Text {
  return Boolean(node && node.nodeType === Node.TEXT_NODE && textLayer.contains(node) && (node.nodeValue?.length ?? 0) > 0);
}

/**
 * Finds the best text caret inside `textLayer` for screen coordinates `(clientX, clientY)`.
 * Falls back to the nearest text span within a small vertical/horizontal tolerance
 * so slightly imprecise stylus long-presses still snap cleanly to text.
 */
export function resolveTextLayerCaret(
  clientX: number,
  clientY: number,
  textLayer: HTMLElement
): CaretPoint | null {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };

  if (typeof doc.caretRangeFromPoint === 'function') {
    const r = doc.caretRangeFromPoint(clientX, clientY);
    if (r && isInsideTextLayer(r.startContainer, textLayer)) {
      const len = r.startContainer.nodeValue?.length ?? 0;
      return { node: r.startContainer, offset: clamp(r.startOffset, 0, len) };
    }
  } else if (typeof doc.caretPositionFromPoint === 'function') {
    const pos = doc.caretPositionFromPoint(clientX, clientY);
    if (pos && isInsideTextLayer(pos.offsetNode, textLayer)) {
      const len = pos.offsetNode.nodeValue?.length ?? 0;
      return { node: pos.offsetNode, offset: clamp(pos.offset, 0, len) };
    }
  }

  // Fallback: locate nearest span inside textLayer (tolerance ~32px vertically)
  const spans = textLayer.querySelectorAll('span');
  let bestSpan: HTMLSpanElement | null = null;
  let bestDist = Infinity;
  let bestRect: DOMRect | null = null;
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i] as HTMLSpanElement;
    if (!span.textContent || span.textContent.trim().length === 0) continue;
    const rect = span.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const dx =
      clientX < rect.left ? rect.left - clientX : clientX > rect.right ? clientX - rect.right : 0;
    const dy =
      clientY < rect.top ? rect.top - clientY : clientY > rect.bottom ? clientY - rect.bottom : 0;
    if (dy > 32) continue;
    const dist = dy * 2.4 + dx;
    if (dist < bestDist) {
      bestDist = dist;
      bestSpan = span;
      bestRect = rect;
    }
  }
  if (!bestSpan || !bestRect) return null;

  const walker = document.createTreeWalker(bestSpan, NodeFilter.SHOW_TEXT);
  const firstText = walker.nextNode() as Text | null;
  if (!firstText || !firstText.nodeValue) return null;

  const len = firstText.nodeValue.length;
  const frac = clamp((clientX - bestRect.left) / Math.max(1, bestRect.width), 0, 1);
  return { node: firstText, offset: clamp(Math.round(frac * len), 0, len) };
}

/**
 * Expands a single caret point into a natural initial word / character range
 * so the user immediately sees a crisp highlight box on stylus long-press.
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

  let start = clamp(caret.offset, 0, Math.max(0, text.length - 1));
  let end = Math.min(text.length, start + 1);

  const isAsciiWord = (ch: string) => /[A-Za-z0-9'\u2019-]/.test(ch);
  const ch = text[start];
  if (ch && isAsciiWord(ch)) {
    while (start > 0 && isAsciiWord(text[start - 1])) start--;
    while (end < text.length && isAsciiWord(text[end])) end++;
  } else if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    try {
      const seg = new (Intl as unknown as {
        Segmenter: new (loc?: string, opts?: { granularity: string }) => {
          segment: (input: string) => Iterable<{ index: number; segment: string; isWordLike?: boolean }>;
        };
      }).Segmenter('zh', { granularity: 'word' });
      for (const part of seg.segment(text)) {
        const pEnd = part.index + part.segment.length;
        if (caret.offset >= part.index && caret.offset < pEnd) {
          start = part.index;
          end = pEnd;
          break;
        }
      }
    } catch {
      // Fall back to single character range
    }
  }

  // Avoid selecting empty whitespace when tapping near margin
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

  const sel = window.getSelection();
  if (!sel) return false;

  const anchorStart = document.createRange();
  anchorStart.setStart(anchor.startNode, anchor.startOffset);
  anchorStart.collapse(true);

  const anchorEnd = document.createRange();
  anchorEnd.setStart(anchor.endNode, anchor.endOffset);
  anchorEnd.collapse(true);

  const cur = document.createRange();
  cur.setStart(caret.node, caret.offset);
  cur.collapse(true);

  const next = document.createRange();
  if (cur.compareBoundaryPoints(Range.START_TO_START, anchorStart) < 0) {
    // Dragging backwards before the anchor word
    next.setStart(caret.node, caret.offset);
    next.setEnd(anchor.endNode, anchor.endOffset);
  } else if (cur.compareBoundaryPoints(Range.START_TO_START, anchorEnd) > 0) {
    // Dragging forwards after the anchor word
    next.setStart(anchor.startNode, anchor.startOffset);
    next.setEnd(caret.node, caret.offset);
  } else {
    // Still inside the initial anchor word
    next.setStart(anchor.startNode, anchor.startOffset);
    next.setEnd(anchor.endNode, anchor.endOffset);
  }

  if (next.toString().trim().length === 0) return false;
  sel.removeAllRanges();
  sel.addRange(next);
  return true;
}
