import type * as pdfjsLib from 'pdfjs-dist';
import { api } from '../api/client';
import type { FloatingOutlineItem } from '../components/FloatingDocNavSheet';

const AI_TOC_STORAGE_PREFIX = 'philosophique.aiToc.v1.';

interface StoredAiToc {
  outline: FloatingOutlineItem[];
  totalPages: number;
  createdAt: number;
}

export function loadCachedAiOutline(docId: string | null): FloatingOutlineItem[] | null {
  if (!docId) return null;
  try {
    const raw = localStorage.getItem(AI_TOC_STORAGE_PREFIX + docId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredAiToc;
    if (!Array.isArray(parsed?.outline) || parsed.outline.length === 0) return null;
    return parsed.outline;
  } catch {
    return null;
  }
}

export function saveCachedAiOutline(
  docId: string | null,
  outline: FloatingOutlineItem[],
  totalPages: number
): void {
  if (!docId) return;
  try {
    const payload: StoredAiToc = {
      outline,
      totalPages,
      createdAt: Date.now(),
    };
    localStorage.setItem(AI_TOC_STORAGE_PREFIX + docId, JSON.stringify(payload));
  } catch {
    // ignore storage quota errors
  }
}

export function clearCachedAiOutline(docId: string | null): void {
  if (!docId) return;
  try {
    localStorage.removeItem(AI_TOC_STORAGE_PREFIX + docId);
  } catch {
    // ignore
  }
}

async function extractPageLines(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageNum: number
): Promise<{ text: string; lines: Array<{ text: string; fontSize: number }> }> {
  try {
    const page = await pdfDoc.getPage(pageNum);
    const tc = await page.getTextContent();
    const rawItems = tc.items as Array<{
      str?: string;
      transform?: number[];
      hasEOL?: boolean;
    }>;

    // Group text items into visual lines by Y coordinate
    const grouped: Array<{ y: number; parts: string[]; maxFont: number }> = [];
    for (const item of rawItems) {
      const s = (item.str ?? '').trim();
      if (!s) continue;
      const tr = item.transform ?? [12, 0, 0, 12, 0, 0];
      const fontSize = Math.max(Math.abs(tr[0] || 0), Math.abs(tr[3] || 0), 8);
      const y = Math.round(tr[5] || 0);
      const last = grouped[grouped.length - 1];
      if (last && Math.abs(last.y - y) <= Math.max(4, fontSize * 0.45)) {
        last.parts.push(s);
        if (fontSize > last.maxFont) last.maxFont = fontSize;
      } else {
        grouped.push({ y, parts: [s], maxFont: fontSize });
      }
    }

    const lines = grouped
      .map((g) => ({
        text: g.parts.join(' ').replace(/\s+/g, ' ').trim(),
        fontSize: Math.round(g.maxFont * 10) / 10,
      }))
      .filter((l) => l.text.length > 0);

    return {
      text: lines.map((l) => l.text).join('\n'),
      lines,
    };
  } catch {
    return { text: '', lines: [] };
  }
}

const HEADING_RE =
  /^(第[一二三四五六七八九十百零\d]+[编部卷篇章回节讲课]|序言|前言|导言|导论|引言|绪论|后记|跋|附录|参考文献|索引|目\s*录|目\s*次|contents|table of contents|preface|introduction|part\s+[ivx\d]+|chapter\s+[ivx\d]+|section\s+[\d.]+|§\s*\d+|\d+(?:\.\d+){0,2}\s+\S|[一二三四五六七八九十]+[、.．]\s*\S)/i;

const TOC_KEYWORD_RE = /(目\s*录|目\s*次|table\s+of\s+contents|\bcontents\b)/i;

async function renderPageToJpegDataUrl(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageNum: number,
  maxWidth = 1100
): Promise<string | null> {
  try {
    const page = await pdfDoc.getPage(pageNum);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.max(0.5, Math.min(1.8, maxWidth / Math.max(1, base.width)));
    const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(vp.width));
    canvas.height = Math.max(1, Math.floor(vp.height));
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const url = canvas.toDataURL('image/jpeg', 0.8);
    canvas.width = 0;
    canvas.height = 0;
    return url;
  } catch {
    return null;
  }
}

interface RawAiTocNode {
  title?: unknown;
  page?: unknown;
  items?: unknown;
  children?: unknown;
}

function sanitizeAiOutlineNodes(
  raw: unknown,
  totalPages: number,
  prefix: string,
  depth = 0
): FloatingOutlineItem[] {
  if (!Array.isArray(raw) || depth > 4) return [];
  const result: FloatingOutlineItem[] = [];
  raw.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const node = entry as RawAiTocNode;
    const title = typeof node.title === 'string' ? node.title.replace(/\s+/g, ' ').trim() : '';
    if (!title) return;
    const rawPage = Number(node.page);
    const page =
      Number.isFinite(rawPage) && rawPage >= 1
        ? Math.min(totalPages, Math.max(1, Math.round(rawPage)))
        : undefined;
    const id = `${prefix}-${idx}`;
    const kidsRaw = Array.isArray(node.items)
      ? node.items
      : Array.isArray(node.children)
        ? node.children
        : [];
    const items = sanitizeAiOutlineNodes(kidsRaw, totalPages, id, depth + 1);
    result.push({
      id,
      title,
      dest: null,
      page,
      items,
    });
  });
  return result;
}

function extractJsonArrayFromAiAnswer(answer: string): unknown[] | null {
  const cleaned = answer
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();

  const tryParse = (s: string): unknown[] | null => {
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) return parsed;
      if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        const arr = obj.outline ?? obj.toc ?? obj.items ?? obj.chapters;
        if (Array.isArray(arr)) return arr;
      }
    } catch {
      // fallback below
    }
    return null;
  };

  const direct = tryParse(cleaned);
  if (direct) return direct;

  const firstBracket = cleaned.indexOf('[');
  const lastBracket = cleaned.lastIndexOf(']');
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    const sliced = tryParse(cleaned.slice(firstBracket, lastBracket + 1));
    if (sliced) return sliced;
  }

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const sliced = tryParse(cleaned.slice(firstBrace, lastBrace + 1));
    if (sliced) return sliced;
  }

  return null;
}

export async function generateAiPdfOutline(opts: {
  studySetId: string;
  docId: string;
  docTitle: string;
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  currentPage: number;
  onStatus?: (msg: string) => void;
}): Promise<FloatingOutlineItem[]> {
  const { studySetId, docId, docTitle, pdfDoc, currentPage, onStatus } = opts;
  const totalPages = pdfDoc.numPages;

  onStatus?.('正在扫描书页结构…');

  // Step 1: Scan front matter (up to first 20 pages) to locate printed TOC + page-number offset
  const frontLimit = Math.min(totalPages, 20);
  const frontPages: Array<{ page: number; text: string; lines: Array<{ text: string; fontSize: number }> }> = [];
  let frontChars = 0;
  let detectedTocStart = -1;

  for (let p = 1; p <= frontLimit; p += 1) {
    const extracted = await extractPageLines(pdfDoc, p);
    frontPages.push({ page: p, ...extracted });
    frontChars += extracted.text.length;
    if (detectedTocStart < 0 && TOC_KEYWORD_RE.test(extracted.text.slice(0, 400))) {
      detectedTocStart = p;
    }
  }

  // Scanned PDF fallback: send current page image to Vision AI (if user is viewing printed TOC page)
  if (frontChars < 120) {
    onStatus?.('识别扫描页目录…');
    const targetPage = Math.min(totalPages, Math.max(1, currentPage));
    const imgUrl = await renderPageToJpegDataUrl(pdfDoc, targetPage);
    if (!imgUrl) {
      throw new Error('这是扫描件，请先翻到印刷目录页再试');
    }
    const prompt = [
      `请识别这张 PDF 第 ${targetPage} 页图像中的目录或章节标题（全书共 ${totalPages} 页，书名《${docTitle}》）。`,
      '严格只输出纯 JSON 数组，不要任何解释、不要 Markdown 以外的文字。格式：',
      '[{"title":"章节标题","page":12,"items":[{"title":"子节标题","page":15}]}]',
      `注意：page 必须是 1 到 ${totalPages} 之间的 PDF 页码（若印有书内页码，请按常规前文偏移估算或直接保留合理页码）。如果图片里没有目录内容，返回 []。`,
    ].join('\n');

    const res = await api.aiChat({
      setId: studySetId,
      docId,
      docTitle,
      question: prompt,
      attachedImageDataUrl: imgUrl,
      page: targetPage,
      totalPages,
      reasoningEffort: 'none',
    });

    const arr = extractJsonArrayFromAiAnswer(res.answer || '');
    const items = sanitizeAiOutlineNodes(arr, totalPages, 'ai-toc');
    if (items.length === 0) {
      throw new Error('未识别到目录，请先翻到印刷目录页后再点一次');
    }
    return items;
  }

  // Step 2: Build compact high-signal evidence packet
  const blocks: string[] = [];

  if (detectedTocStart > 0) {
    // Include printed TOC pages + a few body pages right after so AI can calibrate PDF page offset!
    const tocEnd = Math.min(totalPages, detectedTocStart + 7);
    blocks.push('【书前印刷目录页全文】');
    for (let p = detectedTocStart; p <= tocEnd; p += 1) {
      const fp = frontPages[p - 1] ?? { page: p, ...(await extractPageLines(pdfDoc, p)) };
      if (fp.text.trim()) {
        blocks.push(`--- PDF 第 ${p} 页 ---\n${fp.text.slice(0, 1600)}`);
      }
    }
    // Also sample a few anchor body pages to help AI map printed page number -> physical PDF page
    const probePages = [
      Math.min(totalPages, tocEnd + 1),
      Math.min(totalPages, tocEnd + 3),
      Math.min(totalPages, tocEnd + 6),
      Math.min(totalPages, Math.round(totalPages * 0.25)),
      Math.min(totalPages, Math.round(totalPages * 0.5)),
      Math.min(totalPages, Math.round(totalPages * 0.75)),
    ];
    const uniqueProbes = Array.from(new Set(probePages)).filter((p) => p > tocEnd && p <= totalPages);
    if (uniqueProbes.length > 0) {
      blocks.push('【正文物理页码校准样本】');
      for (const p of uniqueProbes) {
        const ext = await extractPageLines(pdfDoc, p);
        const head = ext.lines.slice(0, 6).map((l) => l.text).join(' | ');
        if (head) blocks.push(`PDF 第 ${p} 页页首：${head.slice(0, 260)}`);
      }
    }
  } else {
    // No printed TOC found in first 20 pages -> scan headings across the whole book
    const step = totalPages <= 150 ? 1 : totalPages <= 360 ? 2 : Math.ceil(totalPages / 180);
    const candidates: string[] = [];

    for (let p = 1; p <= totalPages; p += step) {
      const ext = p <= frontLimit ? frontPages[p - 1] : await extractPageLines(pdfDoc, p);
      if (!ext || ext.lines.length === 0) continue;
      const medianSize =
        ext.lines
          .map((l) => l.fontSize)
          .sort((a, b) => a - b)[Math.floor(ext.lines.length / 2)] ?? 12;

      const picked: string[] = [];
      for (const l of ext.lines.slice(0, 12)) {
        const isHeadingLike =
          (l.fontSize >= medianSize * 1.18 && l.text.length >= 2 && l.text.length <= 68) ||
          (HEADING_RE.test(l.text) && l.text.length <= 72);
        if (isHeadingLike) {
          picked.push(l.text);
          if (picked.length >= 3) break;
        }
      }
      if (picked.length > 0) {
        candidates.push(`P.${p}: ${picked.join(' / ')}`);
      } else if (p <= 10 || p % Math.max(10, step * 8) === 0) {
        const firstLine = ext.lines[0]?.text?.slice(0, 50);
        if (firstLine) candidates.push(`P.${p}: ${firstLine}`);
      }
      if (candidates.length >= 220) break;
    }

    blocks.push('【全书各页候选标题摘录（P.x 为真实 PDF 物理页码）】');
    blocks.push(candidates.join('\n'));
  }

  const evidence = blocks.join('\n\n').slice(0, 13000);

  onStatus?.('AI 正在整理目录层级…');

  const prompt = [
    `你是专业的学术图书编目助手。请根据下面从 PDF《${docTitle}》（全书共 ${totalPages} 页）提取的内容，生成清晰准确的多级书签目录。`,
    '要求：',
    '1. 严格只返回纯 JSON 数组，不要任何前言、说明或多余文字。',
    '2. JSON 结构：[{"title":"一级标题","page":12,"items":[{"title":"二级标题","page":15}]}]，最多 3 级，无子级时 items 为 []。',
    `3. page 必须是 1 到 ${totalPages} 之间的真实 PDF 物理页码（如果来自印刷目录页，请结合“正文物理页码校准样本”换算出真实 PDF 物理页码，并确保页码大致递增）。`,
    '4. 过滤掉页眉页脚、纯页码、重复无意义碎行，保留真正有价值的编/章/节结构。',
    '',
    evidence,
  ].join('\n');

  const res = await api.aiChat({
    setId: studySetId,
    docId,
    docTitle,
    question: prompt,
    page: currentPage,
    totalPages,
    reasoningEffort: 'none',
  });

  const arr = extractJsonArrayFromAiAnswer(res.answer || '');
  const items = sanitizeAiOutlineNodes(arr, totalPages, 'ai-toc');
  if (items.length === 0) {
    throw new Error('AI 未能提取出有效目录，请检查 AI 模型配置后重试');
  }
  return items;
}
