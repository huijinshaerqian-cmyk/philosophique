import type { PDFDocumentProxy } from 'pdfjs-dist';

export type ReflowBlockKind = 'h2' | 'h3' | 'p' | 'li';

export interface ReflowBlock {
  kind: ReflowBlockKind;
  text: string;
}

export interface ReflowPageData {
  pageNumber: number;
  blocks: ReflowBlock[];
  /** True when the page has no usable embedded text (likely a scanned image page). */
  isScanned: boolean;
  /** Raw character count for diagnostics / progress weighting. */
  charCount: number;
}

interface PositionedGlyph {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
  hasEOL: boolean;
}

interface VisualLine {
  y: number;
  xStart: number;
  xEnd: number;
  height: number;
  text: string;
}

const CJK_RE = /[\u2E80-\u9FFF\uF900-\uFAFF\u3000-\u303F\uFF00-\uFFEF]/;
const SENTENCE_END_RE = /[。！？!?…：:；;”」』）)\]]$/;
const LIST_START_RE = /^(?:[-•·▪◦●○]\s*|\d{1,3}[.、．)）]\s*|[（(][一二三四五六七八九十\d]{1,3}[)）]\s*|[一二三四五六七八九十]{1,3}[、．.]\s*)/;
const STANDALONE_PAGE_NUM_RE = /^[-—–·•\s]*(?:P\.?\s*)?\d{1,5}(?:\s*\/\s*\d{1,5})?[-—–·•\s]*$/i;

function joinInlineSegments(prev: string, next: string): string {
  if (!prev) return next;
  if (!next) return prev;
  const last = prev[prev.length - 1];
  const first = next[0];
  if (last === '-' && /[A-Za-z]/.test(first) && prev.length >= 2 && /[A-Za-z]/.test(prev[prev.length - 2])) {
    return prev.slice(0, -1) + next;
  }
  if (/\s/.test(last) || /\s/.test(first)) {
    return prev + next;
  }
  if (CJK_RE.test(last) || CJK_RE.test(first)) {
    return prev + next;
  }
  return `${prev} ${next}`;
}

function joinWrappedLines(prev: string, next: string): string {
  const a = prev.trimEnd();
  const b = next.trimStart();
  if (!a) return b;
  if (!b) return a;
  const last = a[a.length - 1];
  const first = b[0];
  if (last === '-' && /[A-Za-z]/.test(first) && a.length >= 2 && /[A-Za-z]/.test(a[a.length - 2])) {
    return a.slice(0, -1) + b;
  }
  if (CJK_RE.test(last) || CJK_RE.test(first)) {
    return a + b;
  }
  return `${a} ${b}`;
}

function median(values: number[]): number {
  if (values.length === 0) return 12;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

export async function extractPdfPageReflow(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number
): Promise<ReflowPageData> {
  const page = await pdfDoc.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const pageHeight = viewport.height || 800;
  const tc = await page.getTextContent();

  const rawItems: PositionedGlyph[] = [];
  for (const item of tc.items) {
    if (!('str' in item)) continue;
    const str = item.str;
    if (!str) continue;
    const tx = item.transform;
    const x = tx[4] ?? 0;
    const y = tx[5] ?? 0;
    const h = Math.max(
      1,
      typeof item.height === 'number' && item.height > 0
        ? item.height
        : Math.hypot(tx[2] ?? 0, tx[3] ?? 0) || Math.hypot(tx[0] ?? 0, tx[1] ?? 0) || 12
    );
    const w = typeof item.width === 'number' && item.width >= 0 ? item.width : str.length * h * 0.5;
    rawItems.push({ str, x, y, w, h, hasEOL: Boolean(item.hasEOL) });
  }

  // Group positioned items into visual horizontal lines
  const lines: VisualLine[] = [];
  const lineBuckets: Array<{ y: number; hMax: number; items: PositionedGlyph[] }> = [];

  for (const glyph of rawItems) {
    if (!glyph.str.trim()) continue;
    const tol = Math.max(3, glyph.h * 0.45);
    let bucket = lineBuckets.find((b) => Math.abs(b.y - glyph.y) <= Math.max(tol, b.hMax * 0.45));
    if (!bucket) {
      bucket = { y: glyph.y, hMax: glyph.h, items: [] };
      lineBuckets.push(bucket);
    } else {
      bucket.y = (bucket.y * bucket.items.length + glyph.y) / (bucket.items.length + 1);
      if (glyph.h > bucket.hMax) bucket.hMax = glyph.h;
    }
    bucket.items.push(glyph);
  }

  // Sort top-to-bottom (PDF origin is bottom-left so higher Y is higher on page)
  lineBuckets.sort((a, b) => b.y - a.y);

  for (const bucket of lineBuckets) {
    bucket.items.sort((a, b) => a.x - b.x);
    let text = '';
    let prevEndX = -Infinity;
    const heights: number[] = [];

    for (const item of bucket.items) {
      const part = item.str.replace(/\u00a0/g, ' ');
      if (!part) continue;
      heights.push(item.h);
      if (!text) {
        text = part.trimStart();
      } else {
        const gap = item.x - prevEndX;
        const lastChar = text[text.length - 1];
        const firstChar = part.trimStart()[0] ?? '';
        const shouldSpace =
          gap > item.h * 0.45 &&
          !CJK_RE.test(lastChar) &&
          !CJK_RE.test(firstChar);
        if (shouldSpace && !/\s$/.test(text) && !/^\s/.test(part)) {
          text += ' ' + part.trimStart();
        } else {
          text = joinInlineSegments(text, gap > item.h * 0.85 ? ` ${part.trimStart()}` : part.trimStart());
        }
      }
      prevEndX = Math.max(prevEndX, item.x + item.w);
    }

    const cleaned = text.replace(/[ \t]{2,}/g, ' ').trim();
    if (!cleaned) continue;

    const firstItem = bucket.items[0];
    const lastItem = bucket.items[bucket.items.length - 1];
    lines.push({
      y: bucket.y,
      xStart: firstItem.x,
      xEnd: lastItem.x + lastItem.w,
      height: median(heights),
      text: cleaned,
    });
  }

  // Strip isolated running page numbers at very top/bottom margins
  const filteredLines = lines.filter((line, idx) => {
    const nearTop = line.y > pageHeight * 0.9 || idx === 0;
    const nearBottom = line.y < pageHeight * 0.095 || idx === lines.length - 1;
    if ((nearTop || nearBottom) && line.text.length <= 14 && STANDALONE_PAGE_NUM_RE.test(line.text)) {
      return false;
    }
    return true;
  });

  const nonEmptyText = filteredLines.map((l) => l.text).join('');
  if (nonEmptyText.replace(/\s+/g, '').length < 4) {
    return {
      pageNumber,
      blocks: [],
      isScanned: true,
      charCount: 0,
    };
  }

  // Compute body typography metrics weighted by line length
  const weightedHeights: number[] = [];
  for (const l of filteredLines) {
    const weight = Math.min(8, Math.max(1, Math.round(l.text.length / 8)));
    for (let i = 0; i < weight; i++) weightedHeights.push(l.height);
  }
  const bodyHeight = median(weightedHeights);

  const bodyLines = filteredLines.filter((l) => Math.abs(l.height - bodyHeight) <= bodyHeight * 0.25 && l.text.length >= 10);
  const bodyLeft = bodyLines.length > 0 ? percentile(bodyLines.map((l) => l.xStart), 0.15) : percentile(filteredLines.map((l) => l.xStart), 0.15);
  const bodyRight = bodyLines.length > 0 ? percentile(bodyLines.map((l) => l.xEnd), 0.85) : percentile(filteredLines.map((l) => l.xEnd), 0.85);
  const columnWidth = Math.max(120, bodyRight - bodyLeft);

  const lineGaps: number[] = [];
  for (let i = 1; i < filteredLines.length; i++) {
    const gap = filteredLines[i - 1].y - filteredLines[i].y;
    if (gap > bodyHeight * 0.4 && gap < bodyHeight * 3.2) {
      lineGaps.push(gap);
    }
  }
  const normalLineStep = median(lineGaps.length > 0 ? lineGaps : [bodyHeight * 1.45]);

  const blocks: ReflowBlock[] = [];
  let curText = '';
  let curKind: ReflowBlockKind = 'p';
  let prevLine: VisualLine | null = null;

  const flush = () => {
    const t = curText.trim();
    if (!t) return;
    blocks.push({ kind: curKind, text: t });
    curText = '';
  };

  for (const line of filteredLines) {
    const isH2 = line.height >= bodyHeight * 1.42 && line.text.length <= 64 && !SENTENCE_END_RE.test(line.text.slice(0, -1));
    const isH3 = !isH2 && line.height >= bodyHeight * 1.2 && line.text.length <= 72;
    const isList = !isH2 && !isH3 && LIST_START_RE.test(line.text);

    if (isH2 || isH3) {
      const nextKind: ReflowBlockKind = isH2 ? 'h2' : 'h3';
      const sameHeading =
        prevLine &&
        curKind === nextKind &&
        prevLine.y - line.y <= Math.max(line.height * 1.9, normalLineStep * 1.35) &&
        curText.length + line.text.length <= 90;
      if (sameHeading) {
        curText = joinWrappedLines(curText, line.text);
      } else {
        flush();
        curKind = nextKind;
        curText = line.text;
      }
      prevLine = line;
      continue;
    }

    if (!prevLine || curKind === 'h2' || curKind === 'h3') {
      flush();
      curKind = isList ? 'li' : 'p';
      curText = line.text;
      prevLine = line;
      continue;
    }

    const vGap = prevLine.y - line.y;
    const hasBigGap = vGap > normalLineStep * 1.42;
    const hasIndent = line.xStart > bodyLeft + bodyHeight * 1.25 && line.xStart < bodyLeft + columnWidth * 0.35;
    const prevWasShort = prevLine.xEnd - bodyLeft < columnWidth * 0.84;
    const prevEndedSentence = SENTENCE_END_RE.test(prevLine.text);
    const shouldBreak =
      isList ||
      hasBigGap ||
      (hasIndent && (prevEndedSentence || prevWasShort)) ||
      (prevEndedSentence && prevWasShort);

    if (shouldBreak) {
      flush();
      curKind = isList ? 'li' : 'p';
      curText = line.text;
    } else {
      curText = joinWrappedLines(curText, line.text);
    }
    prevLine = line;
  }
  flush();

  const charCount = blocks.reduce((sum, b) => sum + b.text.length, 0);
  return {
    pageNumber,
    blocks,
    isScanned: false,
    charCount,
  };
}
