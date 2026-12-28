import type {
  AiHomeCycle,
  AiHomeRecommendation,
  AiHomeReminder,
  AiHomeState,
  Excerpt,
  StudySet,
} from '../../shared/types';
import { isSystemStandaloneShelf } from './studySetHelpers';
import type { LongTermMemoryState } from './longTermMemory';

const AI_HOME_STORAGE_KEY = 'philosophique.aiHomeState.v1';
const PLAN_STORAGE_KEY = 'philosophique.home.studyPlan.v1';

export function loadAiHomeState(): AiHomeState | null {
  try {
    const raw = localStorage.getItem(AI_HOME_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AiHomeState;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      greetingTitle: typeof parsed.greetingTitle === 'string' ? parsed.greetingTitle : undefined,
      greetingSub: typeof parsed.greetingSub === 'string' ? parsed.greetingSub : undefined,
      focusRecommendations: Array.isArray(parsed.focusRecommendations) ? parsed.focusRecommendations : [],
      reminders: Array.isArray(parsed.reminders) ? parsed.reminders : [],
      cycle: parsed.cycle ?? null,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      generatedByModel: parsed.generatedByModel,
    };
  } catch {
    return null;
  }
}

export function saveAiHomeState(state: AiHomeState): void {
  try {
    localStorage.setItem(AI_HOME_STORAGE_KEY, JSON.stringify(state));
    window.dispatchEvent(new CustomEvent('sr:ai-home-updated', { detail: state }));
    window.dispatchEvent(new CustomEvent('sr:companion-dirty'));
  } catch {
    /* ignore quota */
  }
}

function daysSince(ts?: number): string {
  if (!ts) return '未读';
  const d = Math.floor((Date.now() - ts) / 86_400_000);
  if (d <= 0) return '今天';
  if (d === 1) return '1天前';
  return `${d}天前`;
}

export function buildHomeDirectorPrompt(opts: {
  instruction: string;
  studySets: StudySet[];
  excerpts: Excerpt[];
  flashcardCount: number;
  dueCount: number;
  todayPomodoros: number;
  todayMinutes: number;
  memory: LongTermMemoryState;
  currentHome: AiHomeState | null;
}): { systemPrompt: string; userPrompt: string } {
  const realSets = opts.studySets.filter((s) => !isSystemStandaloneShelf(s));
  const shelfLines: string[] = [];
  for (const s of opts.studySets) {
    const label = isSystemStandaloneShelf(s) ? '单本阅读书架' : `学习集「${s.name}」`;
    shelfLines.push(`- ${label} (setId=${s.id}, ${s.docs.length}本):`);
    for (const d of s.docs.slice(0, 12)) {
      const pg = d.lastPage && d.lastPage > 0 ? d.lastPage : 1;
      const tot = d.pageCount && d.pageCount > 0 ? d.pageCount : 0;
      const prog = tot > 0 ? `P.${pg}/${tot}(${Math.round((pg / tot) * 100)}%)` : `P.${pg}`;
      shelfLines.push(
        `  * 《${d.title}》 (docId=${d.id}, ${prog}, 最近:${daysSince(d.lastReadAt)})`
      );
    }
  }

  let currentPlansText = '无';
  try {
    const raw = localStorage.getItem(PLAN_STORAGE_KEY);
    if (raw) {
      const list = JSON.parse(raw) as Array<{ text: string; done: boolean; tag: string }>;
      if (Array.isArray(list) && list.length > 0) {
        currentPlansText = list
          .slice(0, 12)
          .map((p) => `[${p.done ? 'x' : ' '}] (${p.tag}) ${p.text}`)
          .join('；');
      }
    }
  } catch {
    /* ignore */
  }

  const fuzzyConcepts = opts.memory.concepts
    .filter((c) => c.mastery === 'fuzzy')
    .slice(0, 10)
    .map((c) => c.term)
    .join('、');
  const openQs = opts.memory.openQuestions
    .slice(0, 5)
    .map((q) => q.text)
    .join('；');

  const now = new Date();
  const timeStr = `${now.getMonth() + 1}月${now.getDate()}日 ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  const systemPrompt = [
    '你是 philosophique 阅读软件的「全权 AI 主页总管与学术教练」。',
    '你可以直接决定用户主页上的：问候语、今日读什么/续读什么推荐、久未阅读与薄弱点提醒、阅读周期规划、今日详细计划、以及长期记忆更新。',
    '风格克制、有书卷气、精准直达重点，绝不要堆砌多余符号或空话。',
    '请严格输出一个合法 JSON 对象（不要在 JSON 外面加解释）：',
    '{',
    '  "greetingTitle": "简短温暖的问候标题（<=16字）",',
    '  "greetingSub": "结合当前时间、进度与薄弱点的1句副标题（<=45字）",',
    '  "cycle": { "name": "当前阅读周期名称", "dayIndex": 1, "totalDays": 7, "weeklyTargetPomodoros": 14, "cadenceNote": "一句话节奏建议" },',
    '  "focusRecommendations": [',
    '    { "setId": "真实setId", "docId": "真实docId", "title": "书名或任务", "badge": "续读优先|新书启封|久未重温|复习冲刺", "reason": "简短推荐理由(<=36字)", "suggestedMinutes": 25 }',
    '  ],',
    '  "reminders": [',
    '    { "title": "提醒标题(<=16字)", "detail": "具体提醒内容(<=48字)", "level": "info|nudge|urgent", "actionLabel": "去阅读|去复习|查看", "setId": "可选真实setId", "docId": "可选真实docId", "navTarget": "可选: review|excerpts|cards|studysets|pdfs|ai" }',
    '  ],',
    '  "plans": [',
    '    { "text": "具体可执行的今日任务", "tag": "精读|复习|写作|思考", "estPomodoros": 1, "studySetId": "可选真实setId" }',
    '  ],',
    '  "replacePlans": false,',
    '  "addOpenQuestions": [],',
    '  "needsLibraryAction": false,',
    '  "summary": "向用户简短汇报这次调整(<=60字)"',
    '}',
    '注意：setId 和 docId 必须严格来自下方实时书库快照，切勿编造。如果用户要求重命名/移动/整理书目，把 needsLibraryAction 设为 true。',
  ].join('\n');

  const userPrompt = [
    `当前时间：${timeStr}`,
    `学习集数量：${realSets.length}；摘录：${opts.excerpts.length} 条；闪卡：${opts.flashcardCount} 张（待复习 ${opts.dueCount} 张）`,
    `今日番茄：已完成 ${opts.todayPomodoros} 轮（${opts.todayMinutes} 分钟）`,
    `当前阅读周期：${opts.currentHome?.cycle ? `${opts.currentHome.cycle.name}（第${opts.currentHome.cycle.dayIndex}/${opts.currentHome.cycle.totalDays}天）` : '尚未设定'}`,
    `当前今日计划：${currentPlansText}`,
    `长期记忆-模糊概念：${fuzzyConcepts || '暂无'}`,
    `长期记忆-待深挖问题：${openQs || '暂无'}`,
    `学习者画像：${opts.memory.learnerProfile || '哲学深度阅读者'}`,
    '',
    '【实时书库快照】',
    shelfLines.join('\n') || '（暂无文档）',
    '',
    `【用户指令】：${opts.instruction}`,
  ].join('\n');

  return { systemPrompt, userPrompt };
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    const p = JSON.parse(cleaned);
    return p && typeof p === 'object' ? (p as Record<string, unknown>) : null;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const p = JSON.parse(cleaned.slice(start, end + 1));
        return p && typeof p === 'object' ? (p as Record<string, unknown>) : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function applyAiHomeJson(
  rawJsonText: string,
  prevHome: AiHomeState | null,
  model?: string
): {
  nextHome: AiHomeState;
  summary: string;
  addedPlans: number;
  needsLibraryAction: boolean;
  addOpenQuestions: string[];
} | null {
  const obj = extractJsonObject(rawJsonText);
  if (!obj) return null;

  const now = Date.now();
  const cycleRaw = obj.cycle as Record<string, unknown> | undefined;
  const cycle: AiHomeCycle | null =
    cycleRaw && typeof cycleRaw.name === 'string' && cycleRaw.name.trim()
      ? {
          name: cycleRaw.name.trim(),
          dayIndex: Math.max(1, Number(cycleRaw.dayIndex) || 1),
          totalDays: Math.max(1, Number(cycleRaw.totalDays) || 7),
          weeklyTargetPomodoros: Math.max(1, Number(cycleRaw.weeklyTargetPomodoros) || 14),
          cadenceNote: typeof cycleRaw.cadenceNote === 'string' ? cycleRaw.cadenceNote.trim() : '',
          updatedAt: now,
        }
      : prevHome?.cycle ?? null;

  const focusRecommendations: AiHomeRecommendation[] = Array.isArray(obj.focusRecommendations)
    ? obj.focusRecommendations
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object' && typeof (x as Record<string, unknown>).title === 'string'))
        .slice(0, 4)
        .map((x) => ({
          setId: typeof x.setId === 'string' ? x.setId : undefined,
          docId: typeof x.docId === 'string' ? x.docId : undefined,
          title: String(x.title).trim(),
          reason: typeof x.reason === 'string' ? x.reason.trim() : '',
          badge: typeof x.badge === 'string' ? x.badge.trim() : 'AI 推荐',
          suggestedMinutes: typeof x.suggestedMinutes === 'number' ? x.suggestedMinutes : undefined,
        }))
    : prevHome?.focusRecommendations ?? [];

  const reminders: AiHomeReminder[] = Array.isArray(obj.reminders)
    ? obj.reminders
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object' && typeof (x as Record<string, unknown>).title === 'string'))
        .slice(0, 5)
        .map((x, idx) => ({
          id: `rem_${now}_${idx}`,
          title: String(x.title).trim(),
          detail: typeof x.detail === 'string' ? x.detail.trim() : '',
          level: x.level === 'urgent' || x.level === 'nudge' || x.level === 'info' ? x.level : 'info',
          actionLabel: typeof x.actionLabel === 'string' ? x.actionLabel.trim() : undefined,
          setId: typeof x.setId === 'string' ? x.setId : undefined,
          docId: typeof x.docId === 'string' ? x.docId : undefined,
          navTarget: typeof x.navTarget === 'string' ? (x.navTarget as AiHomeReminder['navTarget']) : undefined,
        }))
    : prevHome?.reminders ?? [];

  const nextHome: AiHomeState = {
    greetingTitle:
      typeof obj.greetingTitle === 'string' && obj.greetingTitle.trim()
        ? obj.greetingTitle.trim()
        : prevHome?.greetingTitle,
    greetingSub:
      typeof obj.greetingSub === 'string' && obj.greetingSub.trim()
        ? obj.greetingSub.trim()
        : prevHome?.greetingSub,
    focusRecommendations,
    reminders,
    cycle,
    updatedAt: now,
    generatedByModel: model,
  };
  saveAiHomeState(nextHome);

  // Apply daily plans if provided
  let addedPlans = 0;
  if (Array.isArray(obj.plans) && obj.plans.length > 0) {
    const validTags = new Set(['精读', '复习', '写作', '思考']);
    const incoming = obj.plans
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object' && typeof (x as Record<string, unknown>).text === 'string'))
      .slice(0, 12)
      .map((x, idx) => ({
        id: `aiplan_${now}_${idx}`,
        text: String(x.text).trim(),
        done: false,
        tag: typeof x.tag === 'string' && validTags.has(x.tag) ? x.tag : '精读',
        estPomodoros: Math.max(1, Math.min(8, Number(x.estPomodoros) || 1)),
        studySetId: typeof x.studySetId === 'string' && x.studySetId ? x.studySetId : undefined,
        createdAt: now,
      }));
    addedPlans = incoming.length;
    try {
      const replace = obj.replacePlans === true;
      const existingRaw = localStorage.getItem(PLAN_STORAGE_KEY);
      const existing = existingRaw ? (JSON.parse(existingRaw) as unknown[]) : [];
      const merged = replace ? incoming : [...incoming, ...(Array.isArray(existing) ? existing : [])];
      localStorage.setItem(PLAN_STORAGE_KEY, JSON.stringify(merged));
      window.dispatchEvent(new CustomEvent('sr:home-plans-updated', { detail: merged }));
      window.dispatchEvent(new CustomEvent('sr:companion-dirty'));
    } catch {
      /* ignore */
    }
  }

  const addOpenQuestions = Array.isArray(obj.addOpenQuestions)
    ? obj.addOpenQuestions.filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
    : [];

  return {
    nextHome,
    summary: typeof obj.summary === 'string' && obj.summary.trim() ? obj.summary.trim() : '已由 AI 更新主页规划、问候与提醒',
    addedPlans,
    needsLibraryAction: obj.needsLibraryAction === true,
    addOpenQuestions,
  };
}
