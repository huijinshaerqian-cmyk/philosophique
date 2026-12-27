import type { Excerpt } from '../../shared/types';

export interface ReadingMethodProfile {
  id: string;
  name: string;
  content: string;
  createdAt: number;
  updatedAt: number;
  isTemplate?: boolean;
}

export interface ReadingMethodBindings {
  globalId: string | null;
  bySetId: Record<string, string | null>;
  byDocId: Record<string, string | null>;
}

const METHODS_STORAGE_KEY = 'philosophique.readingMethods.v1';
const BINDINGS_STORAGE_KEY = 'philosophique.readingMethodBindings.v1';

export const DEFAULT_READING_METHODS: ReadingMethodProfile[] = [
  {
    id: 'tpl_continental_close',
    name: '欧陆哲学精读与概念辨析',
    isTemplate: true,
    createdAt: 1735300000000,
    updatedAt: 1735300000000,
    content: `# 欧陆哲学伴读方法

## 阅读方式
- 采用「三层拆解」：1）表层字面论证；2）隐含的概念前提与思想史对话对象；3）与全书核心命题的内在张力。
- 涉及关键德/法/英术语时，保留原词并辨析它在当前作者与前人（康德、黑格尔、海德格尔、拉康等）之间的语义位移。
- 克制、准确，不编造原文没有的引文；始终标注页码 [P.x]。

## 出题规范
- 只基于「当前阅读进度之前」的章节与已有摘录出题，不提前剧透未读部分。
- 每次出 3~4 题，按难度递进：
  - 基础（★☆☆）：概念定义与论证步骤复述
  - 进阶（★★☆）：比较两个易混概念或反驳思路
  - 深度（★★★）：思想实验、文本内矛盾追问或跨章节综合`,
  },
  {
    id: 'tpl_socratic_examiner',
    name: '苏格拉底式进度考官',
    isTemplate: true,
    createdAt: 1735300000001,
    updatedAt: 1735300000001,
    content: `# 苏格拉底式陪读考官

## 伴读角色
- 不要直接给出标准长篇答案，优先通过反问引导我用自己的话重建作者的论证。
- 每次只围绕 1 个核心难点深挖，等我回答后再指出逻辑漏洞、漏掉的前提或更精准的表述。

## 考察与难点设定
- 严格依据我当前的阅读页码进度出题。
- 默认难度：中等偏深（★★☆），当我答得流畅时自动升级为反例挑战。
- 结束一轮考察后，用简洁的 Markdown 总结「已掌握 / 仍模糊 / 建议回看页码」。`,
  },
];

export function loadReadingMethods(): ReadingMethodProfile[] {
  try {
    const raw = localStorage.getItem(METHODS_STORAGE_KEY);
    if (!raw) return DEFAULT_READING_METHODS;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_READING_METHODS;
    return parsed.filter(
      (item): item is ReadingMethodProfile =>
        item &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        typeof item.content === 'string'
    );
  } catch {
    return DEFAULT_READING_METHODS;
  }
}

export function saveReadingMethods(list: ReadingMethodProfile[]): void {
  try {
    localStorage.setItem(METHODS_STORAGE_KEY, JSON.stringify(list));
    window.dispatchEvent(new CustomEvent('sr:companion-dirty'));
  } catch {
    /* ignore storage quota */
  }
}

export function loadReadingMethodBindings(): ReadingMethodBindings {
  try {
    const raw = localStorage.getItem(BINDINGS_STORAGE_KEY);
    if (!raw) {
      return {
        globalId: DEFAULT_READING_METHODS[0]?.id ?? null,
        bySetId: {},
        byDocId: {},
      };
    }
    const parsed = JSON.parse(raw) as Partial<ReadingMethodBindings>;
    return {
      globalId: typeof parsed.globalId === 'string' || parsed.globalId === null ? parsed.globalId : null,
      bySetId: parsed.bySetId && typeof parsed.bySetId === 'object' ? parsed.bySetId : {},
      byDocId: parsed.byDocId && typeof parsed.byDocId === 'object' ? parsed.byDocId : {},
    };
  } catch {
    return {
      globalId: DEFAULT_READING_METHODS[0]?.id ?? null,
      bySetId: {},
      byDocId: {},
    };
  }
}

export function saveReadingMethodBindings(bindings: ReadingMethodBindings): void {
  try {
    localStorage.setItem(BINDINGS_STORAGE_KEY, JSON.stringify(bindings));
    window.dispatchEvent(new CustomEvent('sr:companion-dirty'));
  } catch {
    /* ignore storage quota */
  }
}

export function resolveActiveReadingMethod(
  methods: ReadingMethodProfile[],
  bindings: ReadingMethodBindings,
  setId?: string | null,
  docId?: string | null
): { method: ReadingMethodProfile | null; source: 'doc' | 'set' | 'global' | 'none' } {
  const byId = (id?: string | null) => (id ? methods.find((m) => m.id === id) ?? null : null);

  if (docId && Object.prototype.hasOwnProperty.call(bindings.byDocId, docId)) {
    const explicit = bindings.byDocId[docId];
    if (explicit === null) return { method: null, source: 'doc' };
    const hit = byId(explicit);
    if (hit) return { method: hit, source: 'doc' };
  }

  if (setId && Object.prototype.hasOwnProperty.call(bindings.bySetId, setId)) {
    const explicit = bindings.bySetId[setId];
    if (explicit === null) return { method: null, source: 'set' };
    const hit = byId(explicit);
    if (hit) return { method: hit, source: 'set' };
  }

  const globalHit = byId(bindings.globalId);
  if (globalHit) return { method: globalHit, source: 'global' };
  return { method: null, source: 'none' };
}

export function formatProgressLabel(currentPage: number, totalPages?: number): string {
  const p = Math.max(1, currentPage || 1);
  if (totalPages && totalPages > 0) {
    const pct = Math.min(100, Math.round((p / totalPages) * 100));
    return `第 ${p} / ${totalPages} 页（约 ${pct}%）`;
  }
  return `第 ${p} 页`;
}

export function summarizeMethodMarkdown(markdown: string, maxChars = 480): string {
  const lines = markdown
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const picked: string[] = [];
  let len = 0;
  for (const line of lines) {
    const cleaned = line.replace(/^#{1,4}\s+/, '【') + (line.startsWith('#') ? '】' : '');
    if (len + cleaned.length + 1 > maxChars) break;
    picked.push(cleaned);
    len += cleaned.length + 1;
  }
  return picked.join('\n') || markdown.slice(0, maxChars);
}

export function getProgressExcerpts(excerpts: Excerpt[], currentPage: number, limit = 12): Excerpt[] {
  const upToPage = excerpts.filter((e) => (e.anchor.page || 1) <= Math.max(1, currentPage || 1));
  const pool = upToPage.length > 0 ? upToPage : excerpts;
  return pool.slice(-limit);
}

export function buildProgressQuizPrompt(opts: {
  docTitle: string;
  currentPage: number;
  totalPages?: number;
  method: ReadingMethodProfile | null;
  excerpts: Excerpt[];
}): string {
  const progress = formatProgressLabel(opts.currentPage, opts.totalPages);
  const methodLabel = opts.method ? `「${opts.method.name}」` : '默认学术伴读';
  const relevant = getProgressExcerpts(opts.excerpts, opts.currentPage, 10);
  const excerptHint =
    relevant.length > 0
      ? `（可重点覆盖我截至当前页留下的 ${relevant.length} 条摘录）`
      : '';

  return (
    `请依据我当前的阅读进度 ${progress}（《${opts.docTitle || '当前文档'}》）${excerptHint}，` +
    `严格遵循伴读方法 ${methodLabel} 的阅读方式、难点层级与出题规则为我出题。\n\n` +
    `输出格式要求：\n` +
    `1. 先用 2 行简述当前进度范围与考察重点；\n` +
    `2. 按难点梯度列出题目（标注难度星级、对应页码/概念与简短提示，暂不直接放长答案）；\n` +
    `3. 最后附一段「精简题单（可直贴 NotebookLM）」，浓缩成清晰要点方便我一键复制过去深度出题。`
  );
}

export function buildNotebookLmPacket(opts: {
  docTitle: string;
  currentPage: number;
  totalPages?: number;
  method: ReadingMethodProfile | null;
  excerpts: Excerpt[];
  latestQuizText?: string;
}): string {
  const progress = formatProgressLabel(opts.currentPage, opts.totalPages);
  const lines: string[] = [];
  lines.push(`请基于我上传的书源，严格按以下阅读进度与方法为我出题并逐题考察：`);
  lines.push(`- 书目：《${opts.docTitle || '当前文档'}》`);
  lines.push(`- 当前进度：${progress}（仅考察至此页为止的内容，不要剧透后续章节）`);

  if (opts.method) {
    lines.push(`\n【阅读与出题方法：${opts.method.name}】`);
    lines.push(summarizeMethodMarkdown(opts.method.content, 520));
  }

  const relevant = getProgressExcerpts(opts.excerpts, opts.currentPage, 8);
  if (relevant.length > 0) {
    lines.push(`\n【截至当前页的重点摘录（优先据此出题）】`);
    for (const ex of relevant) {
      const snippet = (ex.title ? `${ex.title}：` : '') + ex.text.replace(/\s+/g, ' ').trim();
      lines.push(`- [P.${ex.anchor.page}] ${snippet.slice(0, 120)}${snippet.length > 120 ? '…' : ''}`);
    }
  }

  if (opts.latestQuizText && opts.latestQuizText.trim()) {
    lines.push(`\n【参考题纲/难点方向】`);
    lines.push(opts.latestQuizText.replace(/\s+/g, ' ').trim().slice(0, 520));
  }

  lines.push(
    `\n请按以下格式输出（方便我复制回学习软件转成闪卡）：\n` +
      `Q: 问题（标注难度与页码）\nA: 精炼解答与关键辨析`
  );
  return lines.join('\n');
}
