import type { Excerpt, StudySet } from '../../shared/types';
import { isSystemStandaloneShelf } from './studySetHelpers';
import type { ReadingMethodProfile } from './readingMethods';

export type ConceptMastery = 'fuzzy' | 'learning' | 'mastered';

export interface MemoryConcept {
  id: string;
  term: string;
  note: string;
  mastery: ConceptMastery;
  source?: string;
  studySetName?: string;
  updatedAt: number;
}

export interface MemoryOpenQuestion {
  id: string;
  text: string;
  source?: string;
  createdAt: number;
}

export interface LongTermMemoryState {
  includeInAiChat: boolean;
  learnerProfile: string;
  concepts: MemoryConcept[];
  openQuestions: MemoryOpenQuestion[];
  updatedAt?: number;
}

const MEMORY_STORAGE_KEY = 'philosophique.longTermMemory.v1';
const PLAN_STORAGE_KEY = 'philosophique.home.studyPlan.v1';

export const DEFAULT_LONG_TERM_MEMORY: LongTermMemoryState = {
  includeInAiChat: true,
  learnerProfile: '',
  concepts: [],
  openQuestions: [],
};

export const MASTERY_LABELS: Record<ConceptMastery, string> = {
  fuzzy: '仍模糊',
  learning: '理解中',
  mastered: '已掌握',
};

export function loadLongTermMemory(): LongTermMemoryState {
  try {
    const raw = localStorage.getItem(MEMORY_STORAGE_KEY);
    if (!raw) return DEFAULT_LONG_TERM_MEMORY;
    const parsed = JSON.parse(raw) as Partial<LongTermMemoryState>;
    return {
      includeInAiChat: parsed.includeInAiChat !== false,
      learnerProfile: typeof parsed.learnerProfile === 'string' ? parsed.learnerProfile : '',
      concepts: Array.isArray(parsed.concepts) ? parsed.concepts : [],
      openQuestions: Array.isArray(parsed.openQuestions) ? parsed.openQuestions : [],
    };
  } catch {
    return DEFAULT_LONG_TERM_MEMORY;
  }
}

export function saveLongTermMemory(state: LongTermMemoryState): void {
  try {
    const payload = { ...state, updatedAt: Date.now() };
    localStorage.setItem(MEMORY_STORAGE_KEY, JSON.stringify(payload));
    window.dispatchEvent(new CustomEvent('sr:companion-dirty'));
  } catch {
    /* ignore storage quota */
  }
}

export function cycleMastery(cur: ConceptMastery): ConceptMastery {
  if (cur === 'fuzzy') return 'learning';
  if (cur === 'learning') return 'mastered';
  return 'fuzzy';
}

/**
 * Compact memory block injected into AI companion prompts (capped <= 1,400 chars
 * so KV-cache keeps marginal cost near zero — under ¥0.0001/turn on deepseek-flash).
 */
export function buildMemoryPromptBlock(state: LongTermMemoryState): string {
  if (!state.includeInAiChat) return '';
  const parts: string[] = [];

  if (state.learnerProfile.trim()) {
    parts.push(`学习者偏好：${state.learnerProfile.trim().slice(0, 220)}`);
  }

  const fuzzy = state.concepts.filter((c) => c.mastery === 'fuzzy').slice(0, 12);
  const learning = state.concepts.filter((c) => c.mastery === 'learning').slice(0, 10);
  const mastered = state.concepts.filter((c) => c.mastery === 'mastered').slice(0, 15);

  if (fuzzy.length > 0) {
    parts.push(
      `仍模糊/易错概念（请重点辨析与考察）：${fuzzy
        .map((c) => `${c.term}${c.note ? `(${c.note.slice(0, 36)})` : ''}`)
        .join('；')}`
    );
  }
  if (learning.length > 0) {
    parts.push(
      `理解中概念：${learning.map((c) => c.term).join('、')}`
    );
  }
  if (mastered.length > 0) {
    parts.push(
      `已掌握概念（无需重复入门解释，可直接用来进阶类比）：${mastered.map((c) => c.term).join('、')}`
    );
  }

  if (state.openQuestions.length > 0) {
    parts.push(
      `待深挖问题：${state.openQuestions
        .slice(0, 6)
        .map((q) => q.text.slice(0, 60))
        .join('；')}`
    );
  }

  if (parts.length === 0) return '';
  return `\n\n【学习者长期记忆档案】\n${parts.join('\n')}`.slice(0, 1450);
}

function formatDateShort(ts?: number): string {
  if (!ts) return '未阅读';
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getTodayFileDate(): string {
  return formatDateShort(Date.now());
}

/**
 * Exports a clean, portable Obsidian/AI-ready Markdown dossier containing:
 * - active reading method prompt(s)
 * - full reading progress across Study Sets & books
 * - daily study plan & Pomodoro summary
 * - long-term memory (key concepts grouped by mastery + open questions)
 * - recent excerpt highlights
 */
export function exportStudyMemoryMarkdown(opts: {
  studySets: StudySet[];
  excerpts?: Excerpt[];
  activeMethod?: ReadingMethodProfile | null;
  allMethods?: ReadingMethodProfile[];
  memory: LongTermMemoryState;
  flashcardCount?: number;
  dueCount?: number;
  todayPomodoros?: number;
  todayMinutes?: number;
}): string {
  const realSets = opts.studySets.filter((s) => !isSystemStandaloneShelf(s));
  const standaloneSets = opts.studySets.filter((s) => isSystemStandaloneShelf(s));
  const totalDocs = opts.studySets.reduce((acc, s) => acc + s.docs.length, 0);
  const nowStr = new Date().toLocaleString('zh-CN');

  const lines: string[] = [];
  lines.push('---');
  lines.push('app: philosophique');
  lines.push(`exported_at: "${nowStr}"`);
  lines.push(`study_sets: ${realSets.length}`);
  lines.push(`total_docs: ${totalDocs}`);
  if (typeof opts.excerpts?.length === 'number') lines.push(`excerpts: ${opts.excerpts.length}`);
  if (typeof opts.flashcardCount === 'number') lines.push(`flashcards: ${opts.flashcardCount}`);
  if (typeof opts.dueCount === 'number') lines.push(`due_review: ${opts.dueCount}`);
  if (typeof opts.todayPomodoros === 'number') lines.push(`today_pomodoros: ${opts.todayPomodoros}`);
  lines.push('---');
  lines.push('');
  lines.push(`# philosophique 长期学习记忆与进度档案（${getTodayFileDate()}）`);
  lines.push('');
  lines.push('> 可直接拖入 Obsidian、上传到 NotebookLM，或整篇粘贴给 ChatGPT / Gemini / Claude / DeepSeek 作为跨工具长期上下文。');
  lines.push('');

  // 1. Personal status & profile
  lines.push('## 一、个人学习概览');
  const statsParts: string[] = [`学习集 **${realSets.length}** 个`, `书籍/文档 **${totalDocs}** 份`];
  if (typeof opts.excerpts?.length === 'number') statsParts.push(`摘录 **${opts.excerpts.length}** 条`);
  if (typeof opts.flashcardCount === 'number') statsParts.push(`闪卡 **${opts.flashcardCount}** 张`);
  if (typeof opts.dueCount === 'number') statsParts.push(`待复习 **${opts.dueCount}** 张`);
  if (typeof opts.todayPomodoros === 'number') {
    statsParts.push(`今日番茄 **${opts.todayPomodoros}** 轮${opts.todayMinutes ? `（${opts.todayMinutes} 分钟）` : ''}`);
  }
  lines.push(`- ${statsParts.join(' · ')}`);
  if (opts.memory.learnerProfile.trim()) {
    lines.push(`- **研究偏好 / 画像**：${opts.memory.learnerProfile.trim()}`);
  }

  // Pull daily plan from localStorage if present
  try {
    const rawPlan = localStorage.getItem(PLAN_STORAGE_KEY);
    if (rawPlan) {
      const plans = JSON.parse(rawPlan) as Array<{ text?: string; done?: boolean; tag?: string }>;
      if (Array.isArray(plans) && plans.length > 0) {
        lines.push('');
        lines.push('### 今日详细计划');
        for (const p of plans.slice(0, 15)) {
          if (!p?.text) continue;
          lines.push(`- [${p.done ? 'x' : ' '}] ${p.tag ? `\`${p.tag}\` ` : ''}${p.text}`);
        }
      }
    }
  } catch {
    /* ignore */
  }
  lines.push('');

  // 2. Reading Progress across ALL Study Sets
  lines.push('## 二、全书库阅读进度');
  const appendSetSection = (set: StudySet, heading: string) => {
    lines.push(`### ${heading}（${set.docs.length} 份）`);
    if (set.docs.length === 0) {
      lines.push('- （暂无文档）');
      return;
    }
    const sorted = [...set.docs].sort((a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0));
    for (const d of sorted) {
      const page = d.lastPage && d.lastPage > 0 ? d.lastPage : 1;
      const total = d.pageCount && d.pageCount > 0 ? d.pageCount : 0;
      const pct = total > 0 ? `（约 ${Math.min(100, Math.round((page / total) * 100))}%）` : '';
      const progress = total > 0 ? `P.${page}/${total}${pct}` : `P.${page}`;
      lines.push(`- **《${d.title}》** — ${progress} · 最近阅读：${formatDateShort(d.lastReadAt)}`);
    }
    lines.push('');
  };

  for (const s of realSets) {
    appendSetSection(s, s.name);
  }
  for (const s of standaloneSets) {
    if (s.docs.length > 0) appendSetSection(s, '单本阅读书架');
  }
  if (realSets.length === 0 && standaloneSets.every((s) => s.docs.length === 0)) {
    lines.push('- （暂无已导入文档）\n');
  }

  // 3. Long-Term Concepts Memory
  lines.push('## 三、长期记忆：关键概念与掌握状态');
  if (opts.memory.concepts.length === 0) {
    lines.push('- （暂未录入关键概念，可在阅读器 AI 伴读栏中一键「记入记忆」持续沉淀）');
  } else {
    const order: ConceptMastery[] = ['fuzzy', 'learning', 'mastered'];
    for (const level of order) {
      const group = opts.memory.concepts.filter((c) => c.mastery === level);
      if (group.length === 0) continue;
      lines.push(`### ${MASTERY_LABELS[level]}（${group.length}）`);
      for (const c of group) {
        const meta = [c.studySetName, c.source].filter(Boolean).join(' · ');
        lines.push(`- **${c.term}**${c.note ? `：${c.note}` : ''}${meta ? ` _(${meta})_` : ''}`);
      }
    }
  }
  lines.push('');

  // 4. Open Questions / Blind Spots
  lines.push('## 四、待深挖问题与薄弱点');
  if (opts.memory.openQuestions.length === 0) {
    lines.push('- （暂无待深挖问题）');
  } else {
    for (const q of opts.memory.openQuestions) {
      lines.push(`- [ ] ${q.text}${q.source ? ` _(${q.source})_` : ''}`);
    }
  }
  lines.push('');

  // 5. Recent Excerpts Snapshot
  if (opts.excerpts && opts.excerpts.length > 0) {
    lines.push('## 五、最近重点摘录快照');
    for (const ex of opts.excerpts.slice(-20).reverse()) {
      const txt = ex.text.replace(/\s+/g, ' ').trim();
      const snippet = txt.length > 180 ? `${txt.slice(0, 180)}…` : txt;
      lines.push(
        `- **[${ex.anchor.docTitle || '文档'} P.${ex.anchor.page}]** ${ex.title ? `**${ex.title}**：` : ''}${snippet}`
      );
    }
    lines.push('');
  }

  // 6. Active Reading Method Prompt(s)
  lines.push('## 六、伴读方法与出题提示词');
  if (opts.activeMethod) {
    lines.push(`### 当前启用：${opts.activeMethod.name}`);
    lines.push(opts.activeMethod.content.trim());
    lines.push('');
  } else if (opts.allMethods && opts.allMethods.length > 0) {
    for (const m of opts.allMethods.slice(0, 5)) {
      lines.push(`### ${m.name}`);
      lines.push(m.content.trim());
      lines.push('');
    }
  } else {
    lines.push('- （当前未启用自定义伴读方法）\n');
  }

  lines.push('---');
  lines.push(
    '请先基于以上「阅读进度」「长期记忆（已掌握 vs 仍模糊）」「待深挖问题」与「伴读方法」，确认你已了解我的学习状况，然后围绕我的薄弱点展开伴读或按进度出题。'
  );

  return lines.join('\n');
}
