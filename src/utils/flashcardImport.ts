import type { FlashcardType } from '../../shared/types';

export interface ParsedImportCard {
  type: FlashcardType;
  front: string;
  back: string;
  tags: string[];
}

function cleanCell(s: string): string {
  return s.replace(/^\uFEFF/, '').trim();
}

function detectType(front: string): FlashcardType {
  return /\{\{c\d+::.+?\}\}/i.test(front) ? 'cloze' : 'qa';
}

function isHeaderRow(a: string, b: string): boolean {
  const x = a.toLowerCase().trim();
  const y = b.toLowerCase().trim();
  const frontHeaders = ['front', 'question', 'q', 'term', 'prompt', '正面', '问题', '题目', '卡片正面'];
  const backHeaders = ['back', 'answer', 'a', 'definition', 'explanation', '背面', '答案', '解析', '卡片背面'];
  return frontHeaders.includes(x) && backHeaders.includes(y);
}

/** RFC-4180 compliant CSV/TSV parser supporting quoted newlines and escaped quotes. */
function parseDelimitedRows(raw: string, delimiter: ',' | '\t'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inQuotes) {
      if (ch === '"') {
        if (raw[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cleanCell(field));
      field = '';
    } else if (ch === '\r') {
      if (raw[i + 1] === '\n') i += 1;
      row.push(cleanCell(field));
      field = '';
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
    } else if (ch === '\n') {
      row.push(cleanCell(field));
      field = '';
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(cleanCell(field));
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function tryParseJson(raw: string, defaultTag: string): ParsedImportCard[] | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    const list: unknown[] = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object'
        ? ((parsed as Record<string, unknown>).cards as unknown[]) ||
          ((parsed as Record<string, unknown>).flashcards as unknown[]) ||
          ((parsed as Record<string, unknown>).items as unknown[]) ||
          []
        : [];
    if (!Array.isArray(list) || list.length === 0) return null;
    const out: ParsedImportCard[] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const front = String(
        r.front ?? r.question ?? r.q ?? r.term ?? r.prompt ?? r['正面'] ?? r['问题'] ?? ''
      ).trim();
      const back = String(
        r.back ?? r.answer ?? r.a ?? r.definition ?? r.explanation ?? r['背面'] ?? r['答案'] ?? ''
      ).trim();
      if (!front || !back) continue;
      const rawTags = Array.isArray(r.tags)
        ? r.tags.map((t) => String(t).trim()).filter(Boolean)
        : [];
      out.push({
        type: detectType(front),
        front,
        back,
        tags: Array.from(new Set([defaultTag, ...rawTags].filter(Boolean))),
      });
    }
    return out.length > 0 ? out : null;
  } catch {
    return null;
  }
}

function tryParseMarkdownTable(raw: string, defaultTag: string): ParsedImportCard[] | null {
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('|') && l.endsWith('|'));
  if (lines.length < 2) return null;
  const out: ParsedImportCard[] = [];
  for (const line of lines) {
    if (/^\|[\s:|-]+\|$/.test(line)) continue;
    const cells = line
      .slice(1, -1)
      .split('|')
      .map((c) => c.trim());
    if (cells.length < 2) continue;
    const [front, back] = cells;
    if (!front || !back || isHeaderRow(front, back)) continue;
    out.push({
      type: detectType(front),
      front,
      back,
      tags: defaultTag ? [defaultTag] : [],
    });
  }
  return out.length > 0 ? out : null;
}

function tryParseQaBlocks(raw: string, defaultTag: string): ParsedImportCard[] | null {
  const text = raw.replace(/\r\n?/g, '\n').trim();
  const qRe = /^(?:\*\*|###?\s*|\d+[.)、]\s*)?(?:Q|Question|Front|问|问题|正面)\s*[:：]\s*(.+)$/i;
  const aRe = /^(?:\*\*|###?\s*)?(?:A|Answer|Back|答|答案|背面)\s*[:：]\s*(.+)$/i;

  const lines = text.split('\n');
  const out: ParsedImportCard[] = [];
  let curFront = '';
  let curBack: string[] = [];
  let mode: 'idle' | 'front' | 'back' = 'idle';

  const flush = () => {
    const f = curFront.replace(/\*\*$/g, '').trim();
    const b = curBack.join('\n').replace(/\*\*$/g, '').trim();
    if (f && b) {
      out.push({
        type: detectType(f),
        front: f,
        back: b,
        tags: defaultTag ? [defaultTag] : [],
      });
    }
    curFront = '';
    curBack = [];
    mode = 'idle';
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (mode === 'back') curBack.push('');
      continue;
    }
    const qm = qRe.exec(line);
    if (qm) {
      if (curFront && curBack.length > 0) flush();
      curFront = qm[1].replace(/\*\*$/g, '').trim();
      curBack = [];
      mode = 'front';
      continue;
    }
    const am = aRe.exec(line);
    if (am && curFront) {
      curBack.push(am[1].replace(/\*\*$/g, '').trim());
      mode = 'back';
      continue;
    }
    if (mode === 'front') curFront += '\n' + line;
    else if (mode === 'back') curBack.push(line);
  }
  if (curFront && curBack.length > 0) flush();
  return out.length > 0 ? out : null;
}

/**
 * Parses flashcards exported or copied from NotebookLM, Anki, CSV, TSV, JSON, or Markdown.
 */
export function parseImportedFlashcards(
  rawInput: string,
  defaultTag = 'NotebookLM'
): ParsedImportCard[] {
  const raw = rawInput.replace(/^\uFEFF/, '').trim();
  if (!raw) return [];

  // 1. JSON (NotebookLM JSON / custom export)
  const fromJson = tryParseJson(raw, defaultTag);
  if (fromJson) return fromJson;

  // 2. Markdown table (| Front | Back |)
  const fromMdTable = tryParseMarkdownTable(raw, defaultTag);
  if (fromMdTable) return fromMdTable;

  // 3. Q:/A: or 问:/答: or Front:/Back: blocks (NotebookLM copy-paste)
  const fromQa = tryParseQaBlocks(raw, defaultTag);
  if (fromQa) return fromQa;

  // 4. TSV (Anki / NotebookLM tab-separated)
  if (raw.includes('\t')) {
    const rows = parseDelimitedRows(raw, '\t');
    const out: ParsedImportCard[] = [];
    rows.forEach((cols, idx) => {
      if (cols.length < 2) return;
      const [front, back, extraTag] = cols;
      if (!front || !back) return;
      if (idx === 0 && isHeaderRow(front, back)) return;
      const tags = [defaultTag, ...(extraTag ? extraTag.split(/[,;\s]+/) : [])].filter(Boolean);
      out.push({ type: detectType(front), front, back, tags: Array.from(new Set(tags)) });
    });
    if (out.length > 0) return out;
  }

  // 5. Standard CSV (NotebookLM CSV export: Front,Back or Question,Answer)
  if (raw.includes(',')) {
    const rows = parseDelimitedRows(raw, ',');
    const out: ParsedImportCard[] = [];
    rows.forEach((cols, idx) => {
      if (cols.length < 2) return;
      const [front, back, extraTag] = cols;
      if (!front || !back) return;
      if (idx === 0 && isHeaderRow(front, back)) return;
      const tags = [defaultTag, ...(extraTag ? extraTag.split(/[;\s]+/) : [])].filter(Boolean);
      out.push({ type: detectType(front), front, back, tags: Array.from(new Set(tags)) });
    });
    if (out.length > 0) return out;
  }

  return [];
}
