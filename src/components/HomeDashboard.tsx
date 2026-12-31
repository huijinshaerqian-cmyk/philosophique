import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bell,
  BookOpen,
  Calendar,
  Check,
  Clock,
  Coffee,
  Download,
  FileUp,
  FolderOpen,
  FolderPlus,
  Loader2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { AiHomeState, Excerpt, StudyDoc, StudySet, UiTheme } from '../../shared/types';
import { api } from '../api/client';
import { ACCEPTED_DOC_INPUT } from '../utils/folderImport';
import { isSystemStandaloneShelf } from '../utils/studySetHelpers';
import { downloadMarkdownFile } from '../utils/markdownExport';
import {
  formatReadingTime,
  getStudySetReadSeconds,
  getTotalReadSeconds,
} from '../utils/readingTime';
import {
  exportStudyMemoryMarkdown,
  getTodayFileDate,
  loadLongTermMemory,
  saveLongTermMemory,
} from '../utils/longTermMemory';
import { loadAiThinkingEffort, loadReadingMethods } from '../utils/readingMethods';
import {
  applyAiHomeJson,
  buildHomeDirectorPrompt,
  loadAiHomeState,
} from '../utils/aiHomeState';
import PdfCoverThumb from './PdfCoverThumb';
import { formatMmSs, type PomodoroMode, type UsePomodoroReturn } from './PomodoroWidget';
import { SpringCheckbox } from './MicroPrimitives';

const PLAN_STORAGE_KEY = 'philosophique.home.studyPlan.v1';

type PlanTag = '精读' | '复习' | '写作' | '思考';

interface StudyPlanItem {
  id: string;
  text: string;
  done: boolean;
  tag: PlanTag;
  estPomodoros?: number;
  studySetId?: string;
  createdAt: number;
}

const PLAN_TAG_STYLES: Record<PlanTag, { light: string; dark: string; dot: string }> = {
  精读: {
    light: 'bg-[#111114]/[0.07] text-[#111114]',
    dark: 'bg-white/[0.12] text-[#f4f4f6]',
    dot: 'bg-[#111114]',
  },
  复习: {
    light: 'bg-[#52a675]/12 text-[#2d7a52]',
    dark: 'bg-[#52a675]/20 text-[#86d4a6]',
    dot: 'bg-[#52a675]',
  },
  写作: {
    light: 'bg-[#e6b84c]/18 text-[#8f6714]',
    dark: 'bg-[#e6b84c]/20 text-[#f1cd77]',
    dot: 'bg-[#e6b84c]',
  },
  思考: {
    light: 'bg-[#4a90d9]/14 text-[#2c66a4]',
    dark: 'bg-[#4a90d9]/20 text-[#8bc0f5]',
    dot: 'bg-[#4a90d9]',
  },
};

const STARTER_PLANS: Array<{ text: string; tag: PlanTag; estPomodoros: number }> = [
  { text: '专注精读一章原典并做摘录', tag: '精读', estPomodoros: 2 },
  { text: '清理今日到期复习闪卡', tag: '复习', estPomodoros: 1 },
  { text: '梳理核心概念之间的联系', tag: '思考', estPomodoros: 1 },
];

const GREETING_LINES = {
  morning: {
    title: '早上好',
    sub: '晨光适合精读难啃的段落，先挑一本书开始今天的节奏。',
  },
  noon: {
    title: '午安',
    sub: '小憩片刻，午后适合翻几页轻快的笔记或回顾旧摘录。',
  },
  afternoon: {
    title: '下午好',
    sub: '思路正清晰，来一轮专注番茄，把今天最关键的问题读透。',
  },
  evening: {
    title: '晚上好',
    sub: '夜色安静下来，适合沉思、整理批注与沉淀今天的阅读。',
  },
  night: {
    title: '夜深了',
    sub: '读完手边这一页就早点歇息，好睡眠是最好的长期记忆。',
  },
};

function getGreeting(now: Date): { title: string; sub: string } {
  const h = now.getHours();
  if (h >= 5 && h < 12) return GREETING_LINES.morning;
  if (h >= 12 && h < 14) return GREETING_LINES.noon;
  if (h >= 14 && h < 18) return GREETING_LINES.afternoon;
  if (h >= 18 && h < 23) return GREETING_LINES.evening;
  return GREETING_LINES.night;
}

function formatTodayLabel(now: Date): string {
  const weeks = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  return `${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${weeks[now.getDay()]}`;
}

function formatRelative(ts?: number): string {
  if (!ts) return '尚未阅读';
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  const days = Math.floor(diff / 86_400_000);
  if (days === 1) return '昨天';
  if (days < 30) return `${days} 天前`;
  return `${Math.floor(days / 30)} 个月前`;
}

function getSetLastReadAt(set: StudySet): number {
  let maxTs = 0;
  for (const d of set.docs) {
    if (d.lastReadAt && d.lastReadAt > maxTs) maxTs = d.lastReadAt;
  }
  return maxTs;
}

function getSetLatestDoc(set: StudySet): StudyDoc | null {
  if (set.docs.length === 0) return null;
  return [...set.docs].sort((a, b) => {
    const readDiff = (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0);
    if (readDiff !== 0) return readDiff;
    return (b.addedAt ?? 0) - (a.addedAt ?? 0);
  })[0];
}

function loadStudyPlans(): StudyPlanItem[] {
  try {
    const raw = localStorage.getItem(PLAN_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export interface HomeDashboardProps {
  theme: UiTheme;
  studySets: StudySet[];
  excerpts: Excerpt[];
  flashcardCount: number;
  dueCount: number;
  pomodoro: UsePomodoroReturn;
  onOpenDoc: (setId: string, docId: string) => void;
  onEnterStudySet: (setId: string) => void;
  onNavigate: (section: 'pdfs' | 'studysets' | 'gdrive' | 'excerpts' | 'cards' | 'review' | 'ai' | 'mindmap') => void;
  onCreateStudySet: (name: string) => Promise<void>;
  onOpenCreateStudySetFromLibrary?: () => void;
  onUploadPdf: (file: File, options?: { preferStandalonePdf?: boolean }) => Promise<void>;
}

const FOCUS_PRESETS = [15, 25, 45, 50];
const STALE_DAYS_MS = 3 * 86_400_000;
const NEW_SET_DAYS_MS = 7 * 86_400_000;

export default function HomeDashboard({
  theme,
  studySets,
  excerpts,
  flashcardCount,
  dueCount,
  pomodoro,
  onOpenDoc,
  onEnterStudySet,
  onNavigate,
  onCreateStudySet,
  onOpenCreateStudySetFromLibrary,
  onUploadPdf,
}: HomeDashboardProps) {
  const dark = theme === 'dark';
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [now] = useState(() => new Date());
  const greeting = useMemo(() => getGreeting(now), [now]);
  const todayLabel = useMemo(() => formatTodayLabel(now), [now]);

  // Persistent Study Plan state
  const [plans, setPlans] = useState<StudyPlanItem[]>(() => loadStudyPlans());
  const [planInput, setPlanInput] = useState('');
  const [planTag, setPlanTag] = useState<PlanTag>('精读');
  const [planPomos, setPlanPomos] = useState<number>(1);
  const [planSetId, setPlanSetId] = useState<string>('');
  const [planFilter, setPlanFilter] = useState<'all' | 'todo' | 'done'>('all');
  const [creatingSet, setCreatingSet] = useState(false);
  const [newSetName, setNewSetName] = useState('');

  // AI Home Director state (greeting, reading cycle, recommendations, reminders)
  const [aiHome, setAiHome] = useState<AiHomeState | null>(() => loadAiHomeState());
  const totalReadSeconds = useMemo(() => getTotalReadSeconds(studySets), [studySets]);
  const totalReadLabel = formatReadingTime(totalReadSeconds) || '0m';

  const [aiBarOpen, setAiBarOpen] = useState(false);
  const [aiCommand, setAiCommand] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiFeedback, setAiFeedback] = useState<string | null>(null);

  useEffect(() => {
    const onPlansUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<StudyPlanItem[]>).detail;
      if (Array.isArray(detail)) setPlans(detail);
    };
    const onHomeUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<AiHomeState>).detail;
      if (detail) setAiHome(detail);
    };
    window.addEventListener('sr:home-plans-updated', onPlansUpdated);
    window.addEventListener('sr:ai-home-updated', onHomeUpdated);
    return () => {
      window.removeEventListener('sr:home-plans-updated', onPlansUpdated);
      window.removeEventListener('sr:ai-home-updated', onHomeUpdated);
    };
  }, []);

  const runAiHomeDirector = async (instructionText: string) => {
    const clean = instructionText.trim();
    if (!clean || aiBusy) return;
    setAiBusy(true);
    setAiFeedback(null);
    try {
      const memory = loadLongTermMemory();
      const { systemPrompt, userPrompt } = buildHomeDirectorPrompt({
        instruction: clean,
        studySets,
        excerpts,
        flashcardCount,
        dueCount,
        todayPomodoros: pomodoro.todayCount,
        todayMinutes: pomodoro.todayMinutes,
        memory,
        currentHome: aiHome,
      });

      const res = await api.aiChat({
        setId: studySets[0]?.id ?? '',
        docTitle: 'philosophique 主页总管',
        question: userPrompt,
        methodName: 'AI 主页总管',
        methodInstruction: systemPrompt,
        reasoningEffort: loadAiThinkingEffort(),
      });

      const applied = applyAiHomeJson(res.answer, aiHome, res.model);
      if (applied) {
        setAiHome(applied.nextHome);
        if (applied.addOpenQuestions.length > 0) {
          const curMem = loadLongTermMemory();
          const nowTs = Date.now();
          saveLongTermMemory({
            ...curMem,
            openQuestions: [
              ...applied.addOpenQuestions.map((text, idx) => ({
                id: `aiq_${nowTs}_${idx}`,
                text,
                createdAt: nowTs,
              })),
              ...curMem.openQuestions,
            ],
          });
        }
        let msg = applied.summary;
        if (applied.addedPlans > 0) msg += `（已同步 ${applied.addedPlans} 条今日计划）`;
        if (applied.needsLibraryAction) {
          const agentRes = await api.runAgent({
            message: clean,
            activeSetId: studySets[0]?.id,
          });
          if (agentRes.reply) msg += ` · 书库整理：${agentRes.reply.slice(0, 80)}`;
        }
        setAiFeedback(msg);
        setAiCommand('');
      } else {
        setAiFeedback(res.answer.slice(0, 140));
      }
    } catch (err) {
      setAiFeedback(`执行失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setAiBusy(false);
    }
  };

  useEffect(() => {
    try {
      localStorage.setItem(PLAN_STORAGE_KEY, JSON.stringify(plans));
      window.dispatchEvent(new CustomEvent('sr:companion-dirty'));
    } catch {
      /* ignore storage quota */
    }
  }, [plans]);

  // Real user Study Sets (exclude hidden standalone system shelves)
  const userStudySets = useMemo(
    () =>
      studySets
        .filter((s) => !isSystemStandaloneShelf(s))
        .sort((a, b) => {
          const readDiff = getSetLastReadAt(b) - getSetLastReadAt(a);
          if (readDiff !== 0) return readDiff;
          return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
        }),
    [studySets]
  );

  // Recent docs across all sets (including standalone PDFs)
  const recentDocs = useMemo(() => {
    const all: Array<{ setId: string; setName: string; isSystem: boolean; doc: StudyDoc }> = [];
    for (const s of studySets) {
      const sys = isSystemStandaloneShelf(s);
      for (const d of s.docs) {
        all.push({ setId: s.id, setName: s.name, isSystem: sys, doc: d });
      }
    }
    return all
      .sort((a, b) => {
        const readDiff = (b.doc.lastReadAt ?? 0) - (a.doc.lastReadAt ?? 0);
        if (readDiff !== 0) return readDiff;
        return (b.doc.addedAt ?? 0) - (a.doc.addedAt ?? 0);
      })
      .slice(0, 4);
  }, [studySets]);

  // Smart Study Set nudges: newly added vs. neglected (no duplicates)
  const { newSets, staleSets } = useMemo(() => {
    const currentTs = Date.now();
    const fresh: Array<{ set: StudySet; doc: StudyDoc | null; daysOld: number }> = [];
    const stale: Array<{ set: StudySet; doc: StudyDoc | null; daysIdle: number; neverRead: boolean }> = [];

    for (const s of userStudySets) {
      if (s.docs.length === 0) continue;
      const lastRead = getSetLastReadAt(s);
      const created = s.createdAt || s.updatedAt || 0;
      const doc = getSetLatestDoc(s);

      // Neglected: previously read >= 3 days ago
      if (lastRead > 0 && currentTs - lastRead >= STALE_DAYS_MS) {
        stale.push({
          set: s,
          doc,
          daysIdle: Math.max(3, Math.floor((currentTs - lastRead) / 86_400_000)),
          neverRead: false,
        });
        continue;
      }

      // Newly added within 7 days (prioritize unread ones as gentle recommendation!)
      if (created > 0 && currentTs - created <= NEW_SET_DAYS_MS && lastRead === 0) {
        fresh.push({
          set: s,
          doc,
          daysOld: Math.floor((currentTs - created) / 86_400_000),
        });
        continue;
      }

      // Created >= 2 days ago and still never opened
      if (lastRead === 0 && created > 0 && currentTs - created > 2 * 86_400_000) {
        stale.push({
          set: s,
          doc,
          daysIdle: Math.floor((currentTs - created) / 86_400_000),
          neverRead: true,
        });
      } else if (created > 0 && currentTs - created <= NEW_SET_DAYS_MS) {
        fresh.push({
          set: s,
          doc,
          daysOld: Math.floor((currentTs - created) / 86_400_000),
        });
      }
    }

    stale.sort((a, b) => b.daysIdle - a.daysIdle);
    fresh.sort((a, b) => (b.set.createdAt || 0) - (a.set.createdAt || 0));

    return {
      newSets: fresh.slice(0, 2),
      staleSets: stale.slice(0, 2),
    };
  }, [userStudySets]);

  // Plan helpers
  const doneCount = useMemo(() => plans.filter((p) => p.done).length, [plans]);
  const filteredPlans = useMemo(() => {
    if (planFilter === 'todo') return plans.filter((p) => !p.done);
    if (planFilter === 'done') return plans.filter((p) => p.done);
    return plans;
  }, [plans, planFilter]);

  const addPlan = (text?: string, tag?: PlanTag, est?: number) => {
    const clean = (text ?? planInput).trim();
    if (!clean) return;
    setPlans((prev) => [
      {
        id: `plan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        text: clean,
        done: false,
        tag: tag ?? planTag,
        estPomodoros: est ?? planPomos,
        studySetId: !text && planSetId ? planSetId : undefined,
        createdAt: Date.now(),
      },
      ...prev,
    ]);
    if (!text) setPlanInput('');
  };

  const togglePlan = (id: string) => {
    setPlans((prev) => prev.map((p) => (p.id === id ? { ...p, done: !p.done } : p)));
  };

  const removePlan = (id: string) => {
    setPlans((prev) => prev.filter((p) => p.id !== id));
  };

  const clearDonePlans = () => {
    setPlans((prev) => prev.filter((p) => !p.done));
  };

  const handleCreateSetSubmit = async () => {
    const name = newSetName.trim();
    if (!name) return;
    setCreatingSet(false);
    setNewSetName('');
    await onCreateStudySet(name);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await onUploadPdf(file, { preferStandalonePdf: true });
  };

  // Pomodoro ring math
  const progress =
    pomodoro.totalSec > 0 ? Math.min(1, Math.max(0, 1 - pomodoro.remainingSec / pomodoro.totalSec)) : 0;
  const ringR = 50;
  const ringC = 2 * Math.PI * ringR;
  const ringOffset = ringC * (1 - progress);
  const isBreak = pomodoro.mode !== 'focus';
  const ringStroke = isBreak ? '#52a675' : dark ? '#f4f4f6' : '#111114';

  const cardCls = dark
    ? 'border-white/[0.08] bg-[#161619] shadow-[0_8px_24px_rgba(0,0,0,0.32)]'
    : 'border-[#e6e6eb] bg-white shadow-[0_6px_22px_-12px_rgba(0,0,0,0.09),0_1px_2px_rgba(0,0,0,0.03)]';
  const subtleSurface = dark ? 'bg-white/[0.045] hover:bg-white/[0.08]' : 'bg-[#f4f4f6] hover:bg-[#eaeaf0]';
  const mutedText = dark ? 'text-[#8e8e98]' : 'text-[#71717a]';
  const headingText = dark ? 'text-[#f4f4f6]' : 'text-[#111114]';

  const setById = useMemo(() => {
    const m = new Map<string, StudySet>();
    for (const s of studySets) m.set(s.id, s);
    return m;
  }, [studySets]);

  return (
    <div className={`relative h-full min-h-0 flex-1 overflow-y-auto ${dark ? 'updf-canvas-dark' : 'updf-canvas-light'}`}>
      <input
        ref={fileInputRef}
        type="file"
        accept={ACCEPTED_DOC_INPUT}
        className="hidden"
        onChange={(e) => void handleFileChange(e)}
      />

      <div className="relative mx-auto max-w-[1180px] px-5 pb-14 pt-7 sm:px-8 sm:pt-9">
        {/* ================= 1. Greeting Header & Quiet Stats ================= */}
        <header className="mb-7 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <div className={`mb-2 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-medium ${
              dark
                ? 'border-white/[0.08] bg-white/[0.04] text-[#b4b4be]'
                : 'border-black/[0.06] bg-white/80 text-[#5c5c66]'
            }`}>
              <Calendar size={12} className="opacity-70" />
              <span>{todayLabel}</span>
            </div>
            <h1 className={`text-[30px] font-semibold tracking-[-0.025em] sm:text-[34px] ${headingText}`}>
              {aiHome?.greetingTitle || greeting.title}
            </h1>
            <p className={`mt-1.5 max-w-[540px] text-[13.5px] leading-relaxed ${mutedText}`}>
              {aiHome?.greetingSub || greeting.sub}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('review')}
              className={`group flex items-center gap-2.5 rounded-[14px] border px-3.5 py-2.5 text-left transition-all ${cardCls} hover:-translate-y-[1px]`}
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-emerald-500/12 text-emerald-500">
                <BookOpen size={15} />
              </span>
              <div>
                <div className={`text-[15px] font-semibold leading-none tabular-nums ${headingText}`}>
                  {dueCount}
                </div>
                <div className={`mt-1 text-[11px] ${mutedText}`}>待复习</div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('excerpts')}
              className={`group flex items-center gap-2.5 rounded-[14px] border px-3.5 py-2.5 text-left transition-all ${cardCls} hover:-translate-y-[1px]`}
            >
              <span className={`flex h-8 w-8 items-center justify-center rounded-[10px] ${dark ? 'bg-white/[0.08] text-[#f4f4f6]' : 'bg-[#f4f4f6] text-[#111114]'}`}>
                <Sparkles size={15} />
              </span>
              <div>
                <div className={`text-[15px] font-semibold leading-none tabular-nums ${headingText}`}>
                  {excerpts.length}
                </div>
                <div className={`mt-1 text-[11px] ${mutedText}`}>批注摘录</div>
              </div>
            </button>

            <div className={`flex items-center gap-2.5 rounded-[14px] border px-3.5 py-2.5 ${cardCls}`}>
              <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-amber-500/12 text-amber-500">
                <Clock size={15} />
              </span>
              <div>
                <div className={`text-[15px] font-semibold leading-none tabular-nums ${headingText}`}>
                  {totalReadLabel}
                </div>
                <div className={`mt-1 text-[11px] ${mutedText}`}>
                  累计阅读{pomodoro.todayCount > 0 ? ` · ${pomodoro.todayCount}番茄` : ''}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                const md = exportStudyMemoryMarkdown({
                  studySets,
                  excerpts,
                  allMethods: loadReadingMethods(),
                  memory: loadLongTermMemory(),
                  flashcardCount,
                  dueCount,
                  todayPomodoros: pomodoro.todayCount,
                  todayMinutes: pomodoro.todayMinutes,
                });
                downloadMarkdownFile(`philosophique-memory-${getTodayFileDate()}.md`, md);
              }}
              data-tip="导出提示词 + 阅读进度 + 长期记忆 (.md)"
              className={`group flex h-[52px] items-center gap-2 rounded-[14px] border px-3.5 text-[12.5px] font-medium transition-all ${cardCls} hover:-translate-y-[1px]`}
            >
              <Download size={14} className="opacity-75" />
              <span>导出记忆</span>
            </button>

            <button
              type="button"
              onClick={() => setAiBarOpen((v) => !v)}
              data-tip="让 AI 管家安排问候、推荐阅读、提醒与书架整理"
              className={`group flex h-[52px] items-center gap-2 rounded-[14px] border px-3.5 text-[12.5px] font-medium transition-all hover:-translate-y-[1px] ${
                aiBarOpen
                  ? dark
                    ? 'border-[#f4f4f6] bg-[#f4f4f6] text-[#0c0c0e]'
                    : 'border-[#111114] bg-[#111114] text-white'
                  : cardCls
              }`}
            >
              <Sparkles size={14} className="opacity-85" />
              <span>AI 管家</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="updf-ai-btn flex h-[52px] items-center gap-2 rounded-[14px] px-4 text-[13px] font-medium transition-all active:scale-[0.98]"
            >
              <FileUp size={15} />
              <span>导入 PDF</span>
            </button>
          </div>
        </header>

        {/* ================= 1.5 AI Home Director Command Bar ================= */}
        {aiBarOpen && (
          <section className={`mb-5 rounded-[18px] border p-4 backdrop-blur-md ${cardCls}`}>
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles size={14} className="opacity-80" />
                <span className={`text-[13px] font-semibold ${headingText}`}>
                  AI 主页与全库总管
                </span>
                <span className={`text-[11px] ${mutedText}`}>
                  可管理问候、推荐阅读、提醒与书架整理
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('ai')}
                  className="text-[11px] font-medium text-[var(--sr-accent)] hover:underline"
                >
                  打开全权限控制台 →
                </button>
                <button
                  type="button"
                  onClick={() => setAiBarOpen(false)}
                  aria-label="收起 AI 管家"
                  className={`flex h-6 w-6 items-center justify-center rounded-full ${subtleSurface}`}
                >
                  <X size={13} />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={aiCommand}
                onChange={(e) => setAiCommand(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    void runAiHomeDirector(aiCommand);
                  }
                }}
                placeholder="例如：更新今天的问候、推荐阅读和提醒，或整理书架书名…"
                className={`h-[38px] min-w-0 flex-1 rounded-[11px] border px-3.5 text-[12.8px] outline-none ${
                  dark
                    ? 'border-white/[0.1] bg-white/[0.04] text-[#f0f0f5] placeholder:text-[#6f6f78] focus:border-[#6d5dfc]/60'
                    : 'border-black/[0.08] bg-[#f7f7fb] text-[#1c1c22] placeholder:text-[#9696a2] focus:border-[#6d5dfc]/50'
                }`}
              />
              <button
                type="button"
                disabled={aiBusy || !aiCommand.trim()}
                onClick={() => void runAiHomeDirector(aiCommand)}
                className="updf-ai-btn inline-flex h-[38px] shrink-0 items-center gap-1.5 rounded-[11px] px-4 text-[12.5px] font-medium disabled:opacity-45"
              >
                {aiBusy ? <Loader2 size={14} className="animate-spin" /> : <Send size={13.5} />}
                <span>{aiBusy ? '规划中…' : '执行'}</span>
              </button>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {[
                { label: '生成今日问候与读什么', prompt: '根据我的书库进度、久未阅读的书、待复习数和长期记忆，为我生成今天的个性化问候、今日续读推荐、提醒和 3 条具体今日计划。' },
                { label: '清理并整理书架书名', prompt: '检查我的整个书库与学习集，整理冗余或乱码书名，给出提醒和合理的分类建议。' },
              ].map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  disabled={aiBusy}
                  onClick={() => void runAiHomeDirector(chip.prompt)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-45 ${subtleSurface} ${headingText}`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            {aiFeedback && (
              <div
                className={`mt-2.5 rounded-[10px] px-3 py-2 text-[12px] ${
                  dark ? 'bg-[#6d5dfc]/14 text-[#c9c1ff]' : 'bg-[#f3f0ff] text-[#4e3fd4]'
                }`}
              >
                {aiFeedback}
              </div>
            )}
          </section>
        )}

        {/* ================= 2. Main Balanced Grid ================= */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* ---------- Left Column: Pomodoro + Detailed Study Plan ---------- */}
          <div className="flex flex-col gap-5 lg:col-span-5">
            {/* Pomodoro Focus Card */}
            <section className={`rounded-[20px] border p-5 backdrop-blur-md ${cardCls}`}>
              <div className="mb-4 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className={`h-2 w-2 rounded-full ${isBreak ? 'bg-[#52a675]' : dark ? 'bg-[#f4f4f6]' : 'bg-[#111114]'} ${pomodoro.running ? 'animate-pulse' : ''}`} />
                  <h2 className={`text-[14.5px] font-semibold tracking-[-0.01em] ${headingText}`}>
                    专注番茄
                  </h2>
                </div>
                <div className={`inline-flex rounded-[10px] p-0.5 text-[11.5px] ${dark ? 'bg-white/[0.05]' : 'bg-black/[0.045]'}`}>
                  {([
                    { id: 'focus', label: '专注' },
                    { id: 'shortBreak', label: '短休' },
                    { id: 'longBreak', label: '长休' },
                  ] as Array<{ id: PomodoroMode; label: string }>).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => pomodoro.switchMode(m.id, false)}
                      className={`rounded-[8px] px-2.5 py-1 font-medium transition-all ${
                        pomodoro.mode === m.id
                          ? dark
                            ? 'bg-[#2c2c34] text-white shadow-sm'
                            : 'bg-white text-[#1c1c22] shadow-sm'
                          : mutedText
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-5">
                {/* Sleek SVG Progress Ring */}
                <div className="relative flex h-[124px] w-[124px] shrink-0 items-center justify-center">
                  <svg className="h-full w-full -rotate-90" viewBox="0 0 120 120">
                    <circle
                      cx="60"
                      cy="60"
                      r={ringR}
                      fill="none"
                      stroke={dark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.065)'}
                      strokeWidth="7"
                    />
                    <circle
                      cx="60"
                      cy="60"
                      r={ringR}
                      fill="none"
                      stroke={ringStroke}
                      strokeWidth="7"
                      strokeLinecap="round"
                      strokeDasharray={ringC}
                      strokeDashoffset={ringOffset}
                      className="transition-[stroke-dashoffset] duration-500 ease-linear"
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span className={`text-[24px] font-semibold tracking-[-0.02em] tabular-nums ${headingText}`}>
                      {formatMmSs(pomodoro.remainingSec)}
                    </span>
                    <span className={`mt-0.5 flex items-center gap-1 text-[10.5px] ${mutedText}`}>
                      {isBreak ? <Coffee size={10} /> : null}
                      {pomodoro.running ? (isBreak ? '休息中' : '专注中') : isBreak ? '待休息' : '待开始'}
                    </span>
                  </div>
                </div>

                {/* Controls & Presets */}
                <div className="flex min-w-0 flex-1 flex-col gap-3">
                  <input
                    type="text"
                    value={pomodoro.label}
                    onChange={(e) => pomodoro.setLabel(e.target.value)}
                    placeholder="这一轮想专注做什么…"
                    className={`w-full rounded-[10px] border px-3 py-1.5 text-[12.5px] outline-none transition-colors ${
                      dark
                        ? 'border-white/[0.08] bg-white/[0.04] text-[#ececf2] placeholder:text-[#6f6f78] focus:border-[#6d5dfc]/60'
                        : 'border-black/[0.07] bg-[#f7f7fb] text-[#1c1c22] placeholder:text-[#9a9aa6] focus:border-[#6d5dfc]/50'
                    }`}
                  />

                  <div className="flex flex-wrap items-center gap-1.5">
                    {FOCUS_PRESETS.map((min) => {
                      const activePreset = !isBreak && pomodoro.settings.focusMinutes === min;
                      return (
                        <button
                          key={min}
                          type="button"
                          onClick={() => pomodoro.updateFocusMinutes(min)}
                          className={`rounded-full px-2.5 py-1 text-[11px] font-medium tabular-nums transition-colors ${
                            activePreset
                              ? dark
                                ? 'bg-[#f4f4f6] text-[#0c0c0e]'
                                : 'bg-[#111114] text-white'
                              : dark
                                ? 'bg-white/[0.05] text-[#a2a2ad] hover:bg-white/[0.09]'
                                : 'bg-[#f4f4f6] text-[#5e5e68] hover:bg-[#eaeaf0]'
                          }`}
                        >
                          {min}m
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={pomodoro.startOrToggle}
                      className={`inline-flex h-[34px] flex-1 items-center justify-center gap-1.5 rounded-[10px] px-3 text-[12.5px] font-medium transition-all active:scale-[0.98] ${
                        isBreak
                          ? 'bg-[#52a675] text-white hover:opacity-90'
                          : 'updf-ai-btn'
                      }`}
                    >
                      {pomodoro.running ? <Pause size={14} /> : <Play size={14} />}
                      <span>{pomodoro.running ? '暂停' : '开始'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={pomodoro.reset}
                      data-tip="重置计时"
                      aria-label="重置计时"
                      className={`flex h-[34px] w-[34px] items-center justify-center rounded-[10px] transition-colors ${subtleSurface} ${mutedText}`}
                    >
                      <RotateCcw size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={pomodoro.toggleSound}
                      data-tip={pomodoro.settings.soundEnabled ? '提示音已开' : '已静音'}
                      aria-label="切换提示音"
                      className={`flex h-[34px] w-[34px] items-center justify-center rounded-[10px] transition-colors ${subtleSurface} ${mutedText}`}
                    >
                      {pomodoro.settings.soundEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
                    </button>
                  </div>
                </div>
              </div>

              {/* Quiet today focus dots */}
              <div className={`mt-4 flex items-center justify-between border-t pt-3 text-[11.5px] ${
                dark ? 'border-white/[0.06]' : 'border-black/[0.055]'
              } ${mutedText}`}>
                <div className="flex items-center gap-1.5">
                  {Array.from({ length: Math.max(4, Math.min(8, pomodoro.todayCount)) }).map((_, idx) => (
                    <span
                      key={idx}
                      className={`h-2 w-2 rounded-full transition-colors ${
                        idx < pomodoro.todayCount
                          ? dark
                            ? 'bg-[#f4f4f6]'
                            : 'bg-[#111114]'
                          : dark
                            ? 'bg-white/[0.10]'
                            : 'bg-black/[0.09]'
                      }`}
                    />
                  ))}
                </div>
                <span className="tabular-nums">
                  {pomodoro.todayCount > 0
                    ? `已完成 ${pomodoro.todayCount} 轮 · 共 ${pomodoro.todayMinutes} 分钟`
                    : `今日尚未开始 · 闪卡共 ${flashcardCount} 张`}
                </span>
              </div>
            </section>

            {/* Detailed Study Plan Card */}
            <section className={`flex flex-1 flex-col rounded-[20px] border p-5 backdrop-blur-md ${cardCls}`}>
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className={`text-[14.5px] font-semibold tracking-[-0.01em] ${headingText}`}>
                    详细计划
                  </h2>
                  {plans.length > 0 && (
                    <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium tabular-nums ${
                      dark ? 'bg-white/[0.06] text-[#b4b4be]' : 'bg-black/[0.05] text-[#5e5e68]'
                    }`}>
                      {doneCount} / {plans.length}
                    </span>
                  )}
                </div>

                {doneCount > 0 && (
                  <button
                    type="button"
                    onClick={clearDonePlans}
                    className={`text-[11px] transition-colors hover:underline ${mutedText}`}
                  >
                    清空已完成
                  </button>
                )}
              </div>

              {/* Thin completion progress bar */}
              {plans.length > 0 && (
                <div className={`mb-3.5 h-1 w-full overflow-hidden rounded-full ${dark ? 'bg-white/[0.08]' : 'bg-[#ececf0]'}`}>
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${dark ? 'bg-[#f4f4f6]' : 'bg-[#111114]'}`}
                    style={{ width: `${Math.round((doneCount / plans.length) * 100)}%` }}
                  />
                </div>
              )}

              {/* Add new plan form */}
              <div className={`mb-3 rounded-[12px] border p-2.5 ${
                dark ? 'border-white/[0.08] bg-white/[0.03]' : 'border-[#e6e6eb] bg-[#f8f8fa]'
              }`}>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={planInput}
                    onChange={(e) => setPlanInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        addPlan();
                      }
                    }}
                    placeholder="添加一条今日计划，回车创建…"
                    className={`min-w-0 flex-1 bg-transparent px-1 text-[12.5px] outline-none ${
                      dark ? 'text-[#f0f0f5] placeholder:text-[#6f6f79]' : 'text-[#111114] placeholder:text-[#9696a2]'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => addPlan()}
                    disabled={!planInput.trim()}
                    className="updf-ai-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] transition-opacity disabled:opacity-35"
                    aria-label="添加计划"
                  >
                    <Plus size={14} />
                  </button>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {(Object.keys(PLAN_TAG_STYLES) as PlanTag[]).map((t) => {
                    const active = planTag === t;
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setPlanTag(t)}
                        className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium transition-all ${
                          active
                            ? dark
                              ? PLAN_TAG_STYLES[t].dark
                              : PLAN_TAG_STYLES[t].light
                            : `${mutedText} opacity-75 hover:opacity-100`
                        }`}
                      >
                        {t}
                      </button>
                    );
                  })}

                  <span className={`mx-0.5 h-3 w-px ${dark ? 'bg-white/10' : 'bg-black/10'}`} />

                  <button
                    type="button"
                    onClick={() => setPlanPomos((v) => (v >= 4 ? 1 : v + 1))}
                    className={`rounded-full px-2 py-0.5 text-[10.5px] tabular-nums ${
                      dark ? 'bg-white/[0.06] text-[#c2c2cc]' : 'bg-black/[0.05] text-[#55555f]'
                    }`}
                  >
                    {planPomos} 轮
                  </button>

                  {userStudySets.length > 0 && (
                    <select
                      value={planSetId}
                      onChange={(e) => setPlanSetId(e.target.value)}
                      className={`max-w-[120px] truncate rounded-full border-0 px-2 py-0.5 text-[10.5px] outline-none ${
                        dark ? 'bg-white/[0.06] text-[#c2c2cc]' : 'bg-black/[0.05] text-[#55555f]'
                      }`}
                    >
                      <option value="">关联学习集</option>
                      {userStudySets.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>

              {/* Filter pills */}
              {plans.length > 0 && (
                <div className="mb-2.5 flex items-center gap-1 text-[11px]">
                  {([
                    { id: 'all', label: '全部' },
                    { id: 'todo', label: '待办' },
                    { id: 'done', label: '已完成' },
                  ] as const).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setPlanFilter(f.id)}
                      className={`rounded-full px-2.5 py-0.5 font-medium transition-colors ${
                        planFilter === f.id
                          ? dark
                            ? 'bg-white/[0.11] text-white'
                            : 'bg-black/[0.08] text-[#1c1c22]'
                          : mutedText
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              )}

              {/* Checklist */}
              {plans.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center py-4 text-center">
                  <p className={`mb-3 text-[12px] ${mutedText}`}>还没有安排今天的任务，点选一条快速开始：</p>
                  <div className="flex w-full flex-col gap-1.5">
                    {STARTER_PLANS.map((tpl) => (
                      <button
                        key={tpl.text}
                        type="button"
                        onClick={() => addPlan(tpl.text, tpl.tag, tpl.estPomodoros)}
                        className={`flex items-center justify-between rounded-[11px] px-3 py-2 text-left text-[12px] transition-colors ${subtleSurface} ${headingText}`}
                      >
                        <span className="flex items-center gap-2">
                          <span className={`h-1.5 w-1.5 rounded-full ${PLAN_TAG_STYLES[tpl.tag].dot}`} />
                          <span>{tpl.text}</span>
                        </span>
                        <span className={`text-[10.5px] ${mutedText}`}>+ 添加</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-1.5 overflow-y-auto">
                  {filteredPlans.map((item) => {
                    const linkedSet = item.studySetId ? setById.get(item.studySetId) : undefined;
                    const tagStyle = dark ? PLAN_TAG_STYLES[item.tag].dark : PLAN_TAG_STYLES[item.tag].light;
                    return (
                      <div
                        key={item.id}
                        className={`group flex items-start gap-2.5 rounded-[12px] px-2.5 py-2 transition-colors ${
                          item.done
                            ? dark
                              ? 'bg-white/[0.02] opacity-60'
                              : 'bg-black/[0.02] opacity-60'
                            : dark
                              ? 'hover:bg-white/[0.045]'
                              : 'hover:bg-black/[0.03]'
                        }`}
                      >
                        <div className="mt-0.5">
                          <SpringCheckbox
                            checked={item.done}
                            onChange={() => togglePlan(item.id)}
                            dark={dark}
                            ariaLabel={item.done ? '标为未完成' : '标为已完成'}
                          />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div
                            className={`text-[12.8px] leading-snug ${
                              item.done ? 'line-through opacity-70' : ''
                            } ${headingText}`}
                          >
                            {item.text}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className={`rounded-full px-1.5 py-[1px] text-[10px] font-medium ${tagStyle}`}>
                              {item.tag}
                            </span>
                            {item.estPomodoros ? (
                              <span className={`text-[10px] tabular-nums ${mutedText}`}>
                                预计 {item.estPomodoros} 轮
                              </span>
                            ) : null}
                            {linkedSet && (
                              <button
                                type="button"
                                onClick={() => onEnterStudySet(linkedSet.id)}
                                className="inline-flex items-center gap-0.5 text-[10px] text-[#6d5dfc] hover:underline"
                              >
                                <FolderOpen size={9.5} />
                                <span>{linkedSet.name}</span>
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1 opacity-75 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
                          {!item.done && (
                            <button
                              type="button"
                              onClick={() => pomodoro.startCustomFocus(pomodoro.settings.focusMinutes || 25, item.text)}
                              data-tip="用番茄开始这项"
                              aria-label="开始番茄计时"
                              className={`flex h-6 w-6 items-center justify-center rounded-[7px] ${subtleSurface} text-[#6d5dfc]`}
                            >
                              <Play size={11} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => removePlan(item.id)}
                            data-tip="删除"
                            aria-label="删除计划"
                            className={`flex h-6 w-6 items-center justify-center rounded-[7px] ${subtleSurface} ${mutedText} hover:text-rose-500`}
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {filteredPlans.length === 0 && (
                    <div className={`py-6 text-center text-[12px] ${mutedText}`}>
                      这一栏暂时为空
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>

          {/* ---------- Right Column: Smart Nudges + Continue Reading + Study Sets ---------- */}
          <div className="flex flex-col gap-5 lg:col-span-7">
            {/* AI-Managed Focus Recommendations (weekly cycle removed per preference) */}
            {aiHome?.focusRecommendations && aiHome.focusRecommendations.length > 0 && (
              <section className={`rounded-[20px] border p-5 backdrop-blur-md ${cardCls}`}>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {aiHome.focusRecommendations.map((rec, idx) => (
                    <button
                      key={`${rec.docId || rec.title}-${idx}`}
                      type="button"
                      onClick={() => {
                        if (rec.setId && rec.docId) onOpenDoc(rec.setId, rec.docId);
                        else if (rec.setId) onEnterStudySet(rec.setId);
                      }}
                      className={`group flex items-start justify-between gap-2 rounded-[13px] border p-3 text-left transition-all hover:-translate-y-[1px] ${
                        dark
                          ? 'border-[#6d5dfc]/20 bg-[#6d5dfc]/[0.07] hover:bg-[#6d5dfc]/[0.12]'
                          : 'border-[#6d5dfc]/18 bg-[#f5f3ff] hover:bg-[#ede9ff]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded-full px-1.5 py-[1px] text-[9.5px] font-medium ${
                              dark ? 'bg-[#6d5dfc]/28 text-[#d2cbff]' : 'bg-[#6d5dfc]/16 text-[#5041d9]'
                            }`}
                          >
                            {rec.badge}
                          </span>
                          {rec.suggestedMinutes && (
                            <span className={`text-[10px] tabular-nums ${mutedText}`}>
                              建议 {rec.suggestedMinutes}m
                            </span>
                          )}
                        </div>
                        <div className={`mt-1 truncate text-[13px] font-semibold ${headingText}`}>
                          {rec.title}
                        </div>
                        <div className={`mt-0.5 line-clamp-2 text-[11px] leading-relaxed ${mutedText}`}>
                          {rec.reason}
                        </div>
                      </div>
                      <ArrowRight size={14} className="mt-1 shrink-0 text-[#6d5dfc] transition-transform group-hover:translate-x-0.5" />
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* AI-Managed Custom Reminders */}
            {aiHome?.reminders && aiHome.reminders.length > 0 && (
              <section className="space-y-2">
                {aiHome.reminders.map((rem) => {
                  const styleCls =
                    rem.level === 'urgent'
                      ? dark
                        ? 'border-rose-400/25 bg-rose-500/[0.07]'
                        : 'border-rose-500/22 bg-rose-50/80'
                      : rem.level === 'nudge'
                        ? dark
                          ? 'border-amber-400/22 bg-amber-500/[0.06]'
                          : 'border-amber-500/22 bg-amber-50/80'
                        : dark
                          ? 'border-white/[0.08] bg-white/[0.03]'
                          : 'border-black/[0.06] bg-white/85';
                  return (
                    <button
                      key={rem.id}
                      type="button"
                      onClick={() => {
                        if (rem.setId && rem.docId) onOpenDoc(rem.setId, rem.docId);
                        else if (rem.setId) onEnterStudySet(rem.setId);
                        else if (rem.navTarget) onNavigate(rem.navTarget);
                      }}
                      className={`flex w-full items-center justify-between gap-3 rounded-[14px] border px-3.5 py-2.5 text-left transition-all hover:-translate-y-[1px] ${styleCls}`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Bell size={14} className="shrink-0 opacity-75" />
                        <div className="min-w-0">
                          <span className={`text-[12.5px] font-semibold ${headingText}`}>{rem.title}</span>
                          {rem.detail && (
                            <span className={`ml-2 text-[11.5px] ${mutedText}`}>{rem.detail}</span>
                          )}
                        </div>
                      </div>
                      {rem.actionLabel && (
                        <span className="shrink-0 text-[11px] font-medium text-[#6d5dfc]">
                          {rem.actionLabel} →
                        </span>
                      )}
                    </button>
                  );
                })}
              </section>
            )}

            {/* Smart Gentle Nudges (Neglected Study Sets + Newly Added Recommendations) */}
            {(staleSets.length > 0 || newSets.length > 0) && (
              <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {staleSets.map(({ set, doc, daysIdle, neverRead }) => (
                  <button
                    key={`stale-${set.id}`}
                    type="button"
                    onClick={() => (doc ? onOpenDoc(set.id, doc.id) : onEnterStudySet(set.id))}
                    className={`group flex items-start gap-3 rounded-[18px] border p-4 text-left transition-all hover:-translate-y-[1px] ${
                      dark
                        ? 'border-amber-400/20 bg-amber-500/[0.06] hover:bg-amber-500/[0.09]'
                        : 'border-amber-500/20 bg-amber-50/80 hover:bg-amber-50'
                    }`}
                  >
                    <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] ${
                      dark ? 'bg-amber-400/15 text-amber-300' : 'bg-amber-500/15 text-amber-600'
                    }`}>
                      <Bell size={15} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className={`text-[10.5px] font-medium ${dark ? 'text-amber-300' : 'text-amber-700'}`}>
                          {neverRead ? `加入 ${daysIdle} 天未开读` : `已 ${daysIdle} 天没看过`}
                        </span>
                      </div>
                      <div className={`mt-0.5 truncate text-[13.5px] font-semibold ${headingText}`}>
                        {set.name}
                      </div>
                      <div className={`mt-0.5 truncate text-[11.5px] ${mutedText}`}>
                        {doc ? doc.title : `${set.docs.length} 份文档`}
                      </div>
                    </div>
                    <ArrowRight size={15} className={`mt-1 shrink-0 transition-transform group-hover:translate-x-0.5 ${dark ? 'text-amber-300/80' : 'text-amber-600/80'}`} />
                  </button>
                ))}

                {newSets.map(({ set, doc, daysOld }) => (
                  <button
                    key={`new-${set.id}`}
                    type="button"
                    onClick={() => (doc ? onOpenDoc(set.id, doc.id) : onEnterStudySet(set.id))}
                    className={`group flex items-start gap-3 rounded-[16px] border p-4 text-left transition-all hover:-translate-y-[1px] ${
                      dark
                        ? 'border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.07]'
                        : 'border-[#e6e6eb] bg-white shadow-[0_4px_14px_-8px_rgba(0,0,0,0.08)] hover:border-[#d0d0d8]'
                    }`}
                  >
                    <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] ${
                      dark ? 'bg-white/[0.1] text-[#f4f4f6]' : 'bg-[#f4f4f6] text-[#111114]'
                    }`}>
                      <Sparkles size={15} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className={`text-[10.5px] font-medium ${dark ? 'text-[#c8c8d0]' : 'text-[#52525b]'}`}>
                          {daysOld === 0 ? '今日新加入 · 推荐开读' : '新加入 · 推荐优先读'}
                        </span>
                      </div>
                      <div className={`mt-0.5 truncate text-[13.5px] font-semibold ${headingText}`}>
                        {set.name}
                      </div>
                      <div className={`mt-0.5 truncate text-[11.5px] ${mutedText}`}>
                        {set.docs.length} 份资料{doc ? ` · ${doc.title}` : ''}
                      </div>
                    </div>
                    <ArrowRight size={15} className={`mt-1 shrink-0 transition-transform group-hover:translate-x-0.5 ${mutedText}`} />
                  </button>
                ))}
              </section>
            )}

            {/* Continue Reading Shelf */}
            <section className={`rounded-[20px] border p-5 backdrop-blur-md ${cardCls}`}>
              <div className="mb-3.5 flex items-center justify-between gap-2">
                <h2 className={`text-[14.5px] font-semibold tracking-[-0.01em] ${headingText}`}>
                  继续阅读
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate('pdfs')}
                  className={`inline-flex items-center gap-1 text-[11.5px] font-medium transition-colors hover:text-[#6d5dfc] ${mutedText}`}
                >
                  <span>全部 PDF</span>
                  <ArrowRight size={12.5} />
                </button>
              </div>

              {recentDocs.length === 0 ? (
                <div className={`rounded-[14px] px-4 py-8 text-center text-[12.5px] ${subtleSurface} ${mutedText}`}>
                  还没有导入书籍，点右上角「导入 PDF」或去「云盘」同步你的书库。
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {recentDocs.map(({ setId, setName, isSystem, doc }) => (
                    <button
                      key={`${setId}:${doc.id}`}
                      type="button"
                      onClick={() => onOpenDoc(setId, doc.id)}
                      className="group flex flex-col text-left"
                    >
                      <div className={`relative mb-2 aspect-[3/4] w-full overflow-hidden rounded-[12px] border transition-all group-hover:-translate-y-[2px] ${
                        dark
                          ? 'border-white/[0.08] bg-[#24242a] shadow-[0_6px_18px_rgba(0,0,0,0.28)]'
                          : 'border-black/[0.06] bg-[#f2f2f6] shadow-[0_6px_18px_rgba(15,23,42,0.06)]'
                      }`}>
                        <PdfCoverThumb
                          studySetId={setId}
                          docId={doc.id}
                          docSize={doc.size}
                          title={doc.title}
                          format={doc.format}
                          hasCover={doc.hasCover}
                          theme={theme}
                          className="h-full w-full"
                        />
                        {doc.lastPage && doc.lastPage > 1 && (
                          <span className="absolute bottom-1.5 right-1.5 rounded-full bg-black/60 px-1.5 py-0.5 text-[9.5px] font-medium tabular-nums text-white backdrop-blur-sm">
                            P.{doc.lastPage}
                          </span>
                        )}
                      </div>
                      <div className={`line-clamp-2 text-[12px] font-medium leading-snug ${headingText}`}>
                        {doc.title}
                      </div>
                      <div className={`mt-0.5 truncate text-[10.5px] tabular-nums ${mutedText}`}>
                        {formatReadingTime(doc.readSeconds)
                          ? `已读 ${formatReadingTime(doc.readSeconds)} · ${formatRelative(doc.lastReadAt)}`
                          : isSystem
                            ? formatRelative(doc.lastReadAt)
                            : `${setName} · ${formatRelative(doc.lastReadAt)}`}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Study Sets Overview */}
            <section className={`rounded-[20px] border p-5 backdrop-blur-md ${cardCls}`}>
              <div className="mb-3.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className={`text-[14.5px] font-semibold tracking-[-0.01em] ${headingText}`}>
                    学习集
                  </h2>
                  <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium tabular-nums ${
                    dark ? 'bg-white/[0.06] text-[#b4b4be]' : 'bg-black/[0.05] text-[#5e5e68]'
                  }`}>
                    {userStudySets.length}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {onOpenCreateStudySetFromLibrary && (
                    <button
                      type="button"
                      onClick={onOpenCreateStudySetFromLibrary}
                      className="updf-ai-btn inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-opacity"
                    >
                      <FolderPlus size={12} />
                      <span>从 PDF 建集</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setCreatingSet((v) => !v)}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${subtleSurface} ${headingText}`}
                  >
                    <Plus size={12} />
                    <span>空学习集</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('studysets')}
                    className={`inline-flex items-center gap-1 text-[11.5px] font-medium transition-colors hover:opacity-100 ${mutedText}`}
                  >
                    <span>管理全部</span>
                    <ArrowRight size={12.5} />
                  </button>
                </div>
              </div>

              {creatingSet && (
                <div className="mb-3 flex items-center gap-2">
                  <input
                    type="text"
                    autoFocus
                    value={newSetName}
                    onChange={(e) => setNewSetName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) void handleCreateSetSubmit();
                      if (e.key === 'Escape') setCreatingSet(false);
                    }}
                    placeholder="输入学习集名称，例如：现象学导论"
                    className={`min-w-0 flex-1 rounded-[10px] border px-3 py-1.5 text-[12.5px] outline-none ${
                      dark
                        ? 'border-white/[0.10] bg-white/[0.04] text-[#f0f0f5]'
                        : 'border-black/[0.08] bg-[#f8f8fc] text-[#1c1c22]'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => void handleCreateSetSubmit()}
                    className="updf-ai-btn rounded-[10px] px-3 py-1.5 text-[12px] font-medium"
                  >
                    创建
                  </button>
                </div>
              )}

              {userStudySets.length === 0 ? (
                <div className={`rounded-[14px] px-4 py-8 text-center text-[12.5px] ${subtleSurface} ${mutedText}`}>
                  暂无学习集，点击「新建」或在「云盘」导入你的文件夹即可创建。
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {userStudySets.map((set) => {
                    const lastRead = getSetLastReadAt(set);
                    const created = set.createdAt || 0;
                    const nowTs = Date.now();
                    const isStale =
                      (lastRead > 0 && nowTs - lastRead >= STALE_DAYS_MS) ||
                      (lastRead === 0 && created > 0 && nowTs - created > 2 * 86_400_000 && set.docs.length > 0);
                    const isFresh = created > 0 && nowTs - created <= NEW_SET_DAYS_MS && !isStale;
                    const previewDocs = set.docs.slice(0, 4);
                    const extraCount = Math.max(0, set.docs.length - 4);

                    return (
                      <button
                        key={set.id}
                        type="button"
                        onClick={() => onEnterStudySet(set.id)}
                        className={`group flex items-center gap-3.5 rounded-[14px] border p-3 text-left transition-all hover:-translate-y-[1px] ${
                          dark
                            ? 'border-white/[0.08] bg-[#161619] hover:border-white/[0.16] hover:bg-[#1c1c21]'
                            : 'border-[#e6e6eb] bg-white shadow-[0_4px_14px_-8px_rgba(0,0,0,0.08)] hover:border-[#d0d0d8] hover:shadow-[0_10px_22px_-10px_rgba(0,0,0,0.12)]'
                        }`}
                      >
                        {/* 2x2 Real Cover Collage (consistent with StudySetsPage) */}
                        <div className={`relative h-[74px] w-[62px] shrink-0 overflow-hidden rounded-[9px] border p-1 ${
                          dark ? 'border-white/10 bg-[#202026]' : 'border-[#e6e6eb] bg-[#f4f4f6]'
                        }`}>
                          {previewDocs.length === 0 ? (
                            <div className="flex h-full w-full items-center justify-center opacity-40">
                              <FolderOpen size={18} />
                            </div>
                          ) : previewDocs.length === 1 ? (
                            <PdfCoverThumb
                              studySetId={set.id}
                              docId={previewDocs[0].id}
                              docSize={previewDocs[0].size}
                              title={previewDocs[0].title}
                              format={previewDocs[0].format}
                              hasCover={previewDocs[0].hasCover}
                              theme={theme}
                              className="h-full w-full rounded-[5px]"
                            />
                          ) : (
                            <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-[2.5px]">
                              {previewDocs.map((d, ci) => (
                                <div key={d.id} className="relative h-full w-full overflow-hidden rounded-[3px]">
                                  <PdfCoverThumb
                                    studySetId={set.id}
                                    docId={d.id}
                                    docSize={d.size}
                                    title={d.title}
                                    format={d.format}
                                    hasCover={d.hasCover}
                                    theme={theme}
                                    className="h-full w-full"
                                  />
                                  {ci === 3 && extraCount > 0 && (
                                    <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-[9px] font-semibold text-white">
                                      +{extraCount}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className={`truncate text-[13.5px] font-semibold ${headingText}`}>
                              {set.name}
                            </span>
                            {isFresh && (
                              <span className={`shrink-0 rounded-full px-1.5 py-[1px] text-[9.5px] font-medium ${
                                dark ? 'bg-white/[0.12] text-white' : 'bg-[#111114]/[0.08] text-[#111114]'
                              }`}>
                                新
                              </span>
                            )}
                            {isStale && (
                              <span className={`shrink-0 rounded-full px-1.5 py-[1px] text-[9.5px] font-medium ${
                                dark ? 'bg-amber-400/18 text-amber-300' : 'bg-amber-500/14 text-amber-700'
                              }`}>
                                久未读
                              </span>
                            )}
                          </div>
                          <div className={`mt-1 flex flex-wrap items-center gap-1.5 text-[11px] ${mutedText}`}>
                            <span className="tabular-nums">{set.docs.length} 本</span>
                            {formatReadingTime(getStudySetReadSeconds(set)) && (
                              <>
                                <span>·</span>
                                <span className="inline-flex items-center gap-0.5 font-medium tabular-nums text-[var(--sr-accent)]">
                                  <Clock size={10.5} />
                                  {formatReadingTime(getStudySetReadSeconds(set))}
                                </span>
                              </>
                            )}
                            <span>·</span>
                            <span>{formatRelative(lastRead)}</span>
                          </div>
                        </div>

                        <ArrowRight size={14} className={`shrink-0 opacity-0 transition-all group-hover:translate-x-0.5 group-hover:opacity-70 ${headingText}`} />
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
