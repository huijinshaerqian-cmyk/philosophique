import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleX,
  ClipboardList,
  Copy,
  CopyCheck,
  HelpCircle,
  Layers,
  ListChecks,
  Loader2,
  RefreshCw,
  Send,
  Settings,
  Sparkles,
  Target,
  XCircle,
} from 'lucide-react';
import type {
  AiOutlineNode,
  AiQuizQuestion,
  AiSettings,
  BacklinkAnchor,
  Excerpt,
  Flashcard,
  UiTheme,
} from '../../shared/types';
import { api } from '../api/client';
import { createInitialSm2 } from '../utils/sm2';
import AiAgentConsole from './AiAgentConsole';

export interface AiStudyPanelProps {
  studySetId: string;
  activeDocId?: string | null;
  theme: UiTheme;
  excerpts: Excerpt[];
  checkedExcerptIds: string[];
  initialPromptSignal?: { prompt: string; nonce: number } | null;
  onClearPromptSignal?: () => void;
  onWorkspaceMutated?: () => Promise<void> | void;
  onStartPomodoro?: (minutes: number, label: string) => void;
  onJumpToAnchor: (anchor: BacklinkAnchor, excerptId?: string) => void;
  onCardsGenerated: (newCards: Flashcard[]) => void;
  onCreateWrongCard: (payload: Omit<Flashcard, 'id' | 'studySetId' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  onOpenAiSettings: () => void;
}

type AiMode = 'agent' | 'outline' | 'quiz' | 'cards';

/* ---------------------------------- theme --------------------------------- */

interface ThemeTokens {
  shell: string;
  header: string;
  card: string;
  cardHover: string;
  border: string;
  divider: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  chip: string;
  chipHover: string;
  chipActive: string;
  primary: string;
  primaryDisabled: string;
  ghostHover: string;
  badge: string;
  dangerText: string;
  dangerHover: string;
  input: string;
  inputFocus: string;
}

function buildTokens(theme: UiTheme): ThemeTokens {
  if (theme === 'dark') {
    return {
      shell: 'bg-transparent',
      header: 'bg-transparent',
      card: 'updf-tile-dark text-[#f2f2f7]',
      cardHover: 'hover:border-white/15',
      border: 'border-white/[0.08]',
      divider: 'border-white/[0.07]',
      text: 'text-[#f2f2f7]',
      textSecondary: 'text-[#c7c7cc]',
      textMuted: 'text-[#8e8e93]',
      chip: 'bg-white/[0.07] border-white/[0.09] text-[#d1d1d6]',
      chipHover: 'hover:bg-white/[0.12]',
      chipActive: 'bg-[#3b82f6]/20 border-[#3b82f6]/50 text-[#93c5fd]',
      primary: 'bg-[#3b82f6] text-white hover:bg-[#2563eb]',
      primaryDisabled: 'disabled:cursor-not-allowed disabled:opacity-45',
      ghostHover: 'hover:bg-white/[0.08]',
      badge: 'bg-white/[0.07] border-white/[0.08] text-[#c7c7cc]',
      dangerText: 'text-rose-400',
      dangerHover: 'hover:bg-rose-500/15',
      input: 'bg-[#242428] border-white/[0.1] text-[#f2f2f7] placeholder:text-[#6e6e73]',
      inputFocus: 'focus:border-[#3b82f6]',
    };
  }
  return {
    shell: 'bg-transparent',
    header: 'bg-transparent',
    card: 'updf-tile-light text-[#1c1c1e]',
    cardHover: 'hover:shadow-[0_4px_14px_rgba(0,0,0,0.07)]',
    border: 'border-black/[0.06]',
    divider: 'border-black/[0.05]',
    text: 'text-[#1c1c1e]',
    textSecondary: 'text-[#48484a]',
    textMuted: 'text-[#8e8e93]',
    chip: 'bg-white border-black/[0.06] text-[#48484a]',
    chipHover: 'hover:bg-white/80',
    chipActive: 'bg-[#1c1c1e] border-[#1c1c1e] text-white',
    primary: 'bg-[#1c1c1e] text-white hover:bg-[#333336]',
    primaryDisabled: 'disabled:cursor-not-allowed disabled:opacity-45',
    ghostHover: 'hover:bg-black/[0.05]',
    badge: 'bg-black/[0.04] border-transparent text-[#636366]',
    dangerText: 'text-rose-600',
    dangerHover: 'hover:bg-rose-50',
    input: 'bg-white border-black/[0.08] text-[#1c1c1e] placeholder:text-[#98989d]',
    inputFocus: 'focus:border-[#3b82f6]',
  };
}

/* -------------------------------- utilities ------------------------------- */

function isAiConfigured(settings: AiSettings | null): boolean {
  if (!settings) return false;
  return Boolean(settings.baseUrl?.trim() && settings.apiKey?.trim() && settings.model?.trim());
}

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : '请求失败，请稍后重试';
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to legacy path
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

/* ------------------------------ backlink badge ---------------------------- */

function BacklinkChip({
  label,
  page,
  theme,
  onClick,
}: {
  label: string;
  page: number;
  theme: UiTheme;
  onClick: () => void;
}) {
  const t = buildTokens(theme);
  return (
    <button
      type="button"
      onClick={onClick}
      title={`回链到《${label}》第 ${page} 页`}
      className={`inline-flex max-w-full items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium leading-none transition-colors ${t.badge} ${t.ghostHover}`}
    >
      <BookOpen className="h-2.5 w-2.5 shrink-0 opacity-70" />
      <span className="max-w-[10rem] truncate">{label}</span>
      <span className="tabular-nums opacity-80">P.{page}</span>
    </button>
  );
}

/* --------------------------------- outline -------------------------------- */

function OutlineNodeView({
  node,
  depth,
  theme,
  excerptById,
  collapsedIds,
  onToggleCollapse,
  onJumpToAnchor,
}: {
  node: AiOutlineNode;
  depth: number;
  theme: UiTheme;
  excerptById: Map<string, Excerpt>;
  collapsedIds: Set<string>;
  onToggleCollapse: (key: string) => void;
  onJumpToAnchor: (anchor: BacklinkAnchor, excerptId?: string) => void;
}) {
  const t = buildTokens(theme);
  const dark = theme === 'dark';
  const nodeKey = `${depth}:${node.title}:${node.excerptIds.join(',')}`;
  const hasChildren = Boolean(node.children && node.children.length > 0);
  const collapsed = collapsedIds.has(nodeKey);
  const sources = node.excerptIds
    .map((id) => excerptById.get(id))
    .filter((e): e is Excerpt => Boolean(e));

  return (
    <li className="relative">
      {depth > 0 && (
        <span
          className={`absolute -left-3 top-0 h-full w-px ${dark ? 'bg-slate-700' : 'bg-[#e7e2d8]'}`}
          aria-hidden="true"
        />
      )}
      <div
        className={`rounded-lg border px-2.5 py-2 transition-colors ${t.card} ${t.cardHover}`}
        style={{ marginLeft: depth > 0 ? 6 : 0 }}
      >
        <div className="flex items-start gap-1.5">
          {hasChildren ? (
            <button
              type="button"
              onClick={() => onToggleCollapse(nodeKey)}
              className={`mt-0.5 shrink-0 rounded p-0.5 ${t.textMuted} ${t.ghostHover}`}
              aria-label={collapsed ? '展开子节点' : '折叠子节点'}
            >
              {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          ) : (
            <span
              className={`mt-1.5 ml-0.5 h-1.5 w-1.5 shrink-0 rounded-full ${dark ? 'bg-amber-400/70' : 'bg-amber-500'}`}
              aria-hidden="true"
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h4 className={`text-[13px] font-semibold leading-snug ${t.text}`}>{node.title}</h4>
              {hasChildren && (
                <span className={`rounded-full px-1.5 py-0.5 text-[9px] ${t.badge}`}>
                  {node.children?.length} 个子节点
                </span>
              )}
            </div>
            {node.summary && (
              <p className={`mt-1 whitespace-pre-wrap break-words text-[11px] leading-relaxed ${t.textSecondary}`}>
                {node.summary}
              </p>
            )}
            {sources.length > 0 && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1">
                {sources.map((ex) => (
                  <BacklinkChip
                    key={`${nodeKey}-${ex.id}`}
                    label={ex.anchor.docTitle || '未命名文档'}
                    page={ex.anchor.page}
                    theme={theme}
                    onClick={() => onJumpToAnchor(ex.anchor, ex.id)}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {hasChildren && !collapsed && (
        <ul className="mt-1.5 space-y-1.5 border-l-2 pl-3" style={{ borderLeftColor: dark ? '#334155' : '#e7e2d8' }}>
          {node.children?.map((child, i) => (
            <OutlineNodeView
              key={`${nodeKey}-child-${i}-${child.title}`}
              node={child}
              depth={depth + 1}
              theme={theme}
              excerptById={excerptById}
              collapsedIds={collapsedIds}
              onToggleCollapse={onToggleCollapse}
              onJumpToAnchor={onJumpToAnchor}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/* ----------------------------------- quiz --------------------------------- */

function optionLetter(index: number): string {
  return String.fromCharCode(65 + index);
}

interface QuizAnswer {
  selected: number | null;
  revealed: boolean;
  answerText: string;
}

function QuizQuestionCard({
  question,
  index,
  theme,
  excerptById,
  onJumpToAnchor,
  onConvertToCard,
  answer,
  onAnswerChange,
  converted,
  converting,
}: {
  question: AiQuizQuestion;
  index: number;
  theme: UiTheme;
  excerptById: Map<string, Excerpt>;
  onJumpToAnchor: (anchor: BacklinkAnchor, excerptId?: string) => void;
  onConvertToCard: (question: AiQuizQuestion) => void;
  answer: QuizAnswer;
  onAnswerChange: (patch: Partial<QuizAnswer>) => void;
  converted: boolean;
  converting: boolean;
}) {
  const t = buildTokens(theme);
  const dark = theme === 'dark';
  const { selected, revealed, answerText } = answer;
  const isChoice = question.kind === 'choice' && Array.isArray(question.options) && question.options.length > 0;
  const correct = isChoice && question.correctIndex !== undefined && selected === question.correctIndex;
  const answered = isChoice ? selected !== null : revealed;

  const sources = question.excerptIds
    .map((id) => excerptById.get(id))
    .filter((e): e is Excerpt => Boolean(e));

  return (
    <div className={`rounded-xl border p-3 ${t.card}`}>
      <div className="flex items-start gap-2">
        <span
          className={`mt-0.5 inline-flex h-5 min-w-[1.25rem] shrink-0 items-center justify-center rounded-full px-1 text-[10px] font-bold ${
            dark ? 'bg-amber-400/20 text-amber-300' : 'bg-amber-100 text-amber-800'
          }`}
        >
          {index + 1}
        </span>
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium leading-none ${
                isChoice
                  ? dark
                    ? 'border-sky-400/30 bg-sky-500/15 text-sky-200'
                    : 'border-sky-200 bg-sky-50 text-sky-700'
                  : dark
                    ? 'border-violet-400/30 bg-violet-500/15 text-violet-200'
                    : 'border-violet-200 bg-violet-50 text-violet-700'
              }`}
            >
              {isChoice ? <ListChecks className="h-2.5 w-2.5" /> : <ClipboardList className="h-2.5 w-2.5" />}
              {isChoice ? '选择题' : '简答题'}
            </span>
            {answered && isChoice && (
              <span
                className={`inline-flex items-center gap-1 text-[10px] font-semibold ${
                  correct ? (dark ? 'text-emerald-300' : 'text-emerald-600') : dark ? 'text-rose-300' : 'text-rose-600'
                }`}
              >
                {correct ? <CheckCircle2 className="h-3 w-3" /> : <CircleX className="h-3 w-3" />}
                {correct ? '回答正确' : `答错了 · 正确答案 ${optionLetter(question.correctIndex ?? 0)}`}
              </span>
            )}
          </div>
          <p className={`whitespace-pre-wrap break-words text-[13px] font-medium leading-relaxed ${t.text}`}>
            {question.question}
          </p>

          {isChoice && (
            <div className="mt-2 space-y-1.5">
              {(question.options ?? []).map((opt, oi) => {
                const isSelected = selected === oi;
                const isCorrectOpt = question.correctIndex === oi;
                let cls = dark
                  ? 'border-slate-700 bg-slate-900/50 hover:border-slate-500'
                  : 'border-[#e7e2d8] bg-white hover:border-[#c9c0ad]';
                if (answered && isCorrectOpt) {
                  cls = dark
                    ? 'border-emerald-500/60 bg-emerald-500/10'
                    : 'border-emerald-300 bg-emerald-50';
                } else if (answered && isSelected && !isCorrectOpt) {
                  cls = dark ? 'border-rose-500/60 bg-rose-500/10' : 'border-rose-300 bg-rose-50';
                } else if (isSelected) {
                  cls = dark ? 'border-amber-400/70 bg-amber-400/10' : 'border-amber-400 bg-amber-50';
                }
                return (
                  <button
                    key={oi}
                    type="button"
                    disabled={answered && selected !== null}
                    onClick={() => onAnswerChange({ selected: oi, revealed: true })}
                    className={`flex w-full items-start gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${cls} ${
                      answered && selected !== null ? 'cursor-default' : ''
                    }`}
                  >
                    <span
                      className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold ${
                        answered && isCorrectOpt
                          ? 'border-emerald-500 bg-emerald-500 text-white'
                          : answered && isSelected
                            ? 'border-rose-500 bg-rose-500 text-white'
                            : dark
                              ? 'border-slate-600 text-slate-300'
                              : 'border-[#cfc8b8] text-slate-600'
                      }`}
                    >
                      {answered && isCorrectOpt ? (
                        <Check className="h-2.5 w-2.5" strokeWidth={3} />
                      ) : answered && isSelected ? (
                        <XCircle className="h-2.5 w-2.5" strokeWidth={3} />
                      ) : (
                        optionLetter(oi)
                      )}
                    </span>
                    <span className={`whitespace-pre-wrap break-words leading-relaxed ${t.text}`}>{opt}</span>
                  </button>
                );
              })}
            </div>
          )}

          {!isChoice && (
            <div className="mt-2">
              <textarea
                value={answerText}
                onChange={(e) => onAnswerChange({ answerText: e.target.value })}
                rows={3}
                placeholder="先在这里回忆并写下你的答案，再点击「对照参考答案」…"
                className={`w-full resize-y rounded-lg border px-2.5 py-2 text-xs leading-relaxed outline-none ${t.input} ${t.inputFocus}`}
              />
            </div>
          )}

          {answered && (
            <div
              className={`mt-2 rounded-lg border px-2.5 py-2 ${
                dark ? 'border-slate-700 bg-slate-900/60' : 'border-[#efe4c6] bg-[#fbf7ec]'
              }`}
            >
              <div className="flex items-center gap-1.5">
                <HelpCircle className={`h-3 w-3 ${dark ? 'text-amber-300' : 'text-amber-600'}`} />
                <span
                  className={`text-[10px] font-semibold uppercase tracking-wide ${
                    dark ? 'text-amber-300' : 'text-amber-700'
                  }`}
                >
                  参考答案与解析
                </span>
              </div>
              <p className={`mt-1 whitespace-pre-wrap break-words text-xs font-medium leading-relaxed ${t.text}`}>
                {question.answer}
              </p>
              {question.explanation && (
                <p className={`mt-1 whitespace-pre-wrap break-words text-[11px] leading-relaxed ${t.textSecondary}`}>
                  {question.explanation}
                </p>
              )}
            </div>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {!isChoice && !revealed && (
              <button
                type="button"
                onClick={() => onAnswerChange({ revealed: true })}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${t.chip} ${t.chipHover}`}
              >
                <Target className="h-3 w-3" />
                对照参考答案
              </button>
            )}
            <button
              type="button"
              onClick={() => onConvertToCard(question)}
              disabled={converting || converted}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-60 ${
                converted
                  ? dark
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : dark
                    ? 'border-amber-400/50 bg-amber-400/10 text-amber-200 hover:bg-amber-400/20'
                    : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
              }`}
              title="将这道题转成带双向回链的复习闪卡"
            >
              {converting ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : converted ? (
                <CheckCircle2 className="h-3 w-3" />
              ) : (
                <Layers className="h-3 w-3" />
              )}
              {converted ? '已转为闪卡' : '一键转成复习闪卡'}
            </button>
            <span className="ml-auto" />
            {sources.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                {sources.map((ex) => (
                  <BacklinkChip
                    key={`${question.id}-${ex.id}`}
                    label={ex.anchor.docTitle || '未命名文档'}
                    page={ex.anchor.page}
                    theme={theme}
                    onClick={() => onJumpToAnchor(ex.anchor, ex.id)}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ main component ----------------------------- */

export default function AiStudyPanel({
  studySetId,
  activeDocId = null,
  theme,
  excerpts,
  checkedExcerptIds,
  initialPromptSignal = null,
  onClearPromptSignal,
  onWorkspaceMutated,
  onStartPomodoro,
  onJumpToAnchor,
  onCardsGenerated,
  onCreateWrongCard,
  onOpenAiSettings,
}: AiStudyPanelProps) {
  const t = buildTokens(theme);
  const dark = theme === 'dark';

  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [mode, setMode] = useState<AiMode>('agent');

  useEffect(() => {
    if (initialPromptSignal) setMode('agent');
  }, [initialPromptSignal]);

  const [outlineNodes, setOutlineNodes] = useState<AiOutlineNode[]>([]);
  const [outlineMarkdown, setOutlineMarkdown] = useState('');
  const [collapsedIds, setCollapsedIds] = useState<string[]>([]);

  const [quiz, setQuiz] = useState<AiQuizQuestion[]>([]);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, QuizAnswer>>({});
  const [quizCardedIds, setQuizCardedIds] = useState<string[]>([]);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [count, setCount] = useState(5);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  const excerptById = useMemo(() => {
    const map = new Map<string, Excerpt>();
    for (const ex of excerpts) map.set(ex.id, ex);
    return map;
  }, [excerpts]);

  const checkedExcerpts = useMemo(
    () => excerpts.filter((ex) => checkedExcerptIds.includes(ex.id)),
    [excerpts, checkedExcerptIds]
  );

  const scopeLabel =
    checkedExcerptIds.length > 0
      ? `已勾选 ${checkedExcerptIds.length} 条摘录`
      : `全部摘录（${excerpts.length} 条）`;

  const hasScope = excerpts.length > 0;

  useEffect(() => {
    let cancelled = false;
    api
      .getAiSettings()
      .then((s) => {
        if (!cancelled) setSettings(s);
      })
      .catch(() => {
        if (!cancelled) setSettings(null);
      })
      .finally(() => {
        if (!cancelled) setSettingsLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [studySetId]);

  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(id);
  }, [copied]);

  const configured = isAiConfigured(settings);

  const collapsedSet = useMemo(() => new Set(collapsedIds), [collapsedIds]);
  const toggleCollapse = (key: string) => {
    setCollapsedIds((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const runGenerate = async () => {
    if (loading) return;
    setErrorMsg(null);
    if (excerpts.length === 0) {
      setErrorMsg('当前学习集还没有摘录，请先在左侧 PDF 中捕获一些摘录。');
      return;
    }
    if (!configured) {
      setErrorMsg('尚未配置 AI 接口，请先前往 AI 设置完成配置。');
      return;
    }
    const ids = checkedExcerptIds.length > 0 ? checkedExcerptIds : [];
    setLoading(true);
    try {
      if (mode === 'outline') {
        const res = await api.aiGenerateOutline(studySetId, ids);
        setOutlineNodes(res.nodes ?? []);
        setOutlineMarkdown(res.markdown ?? '');
        setCollapsedIds([]);
      } else if (mode === 'quiz') {
        const res = await api.aiGenerateQuiz(studySetId, ids, count);
        setQuiz(res.questions ?? []);
        setQuizAnswers({});
        setQuizCardedIds([]);
      } else {
        const res = await api.aiGenerateFlashcards(studySetId, ids, count);
        const cards = res.cards ?? [];
        onCardsGenerated(cards);
      }
    } catch (err) {
      setErrorMsg(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleCopyMarkdown = async () => {
    if (!outlineMarkdown.trim()) return;
    const ok = await copyToClipboard(outlineMarkdown);
    if (ok) setCopied(true);
    else setErrorMsg('复制失败，请手动选择文本复制。');
  };

  const createCardFromQuestion = async (question: AiQuizQuestion) => {
    if (actionBusyId === question.id) return;
    setActionBusyId(question.id);
    setErrorMsg(null);
    try {
      const anchors: BacklinkAnchor[] = question.excerptIds
        .map((id) => excerptById.get(id))
        .filter((e): e is Excerpt => Boolean(e))
        .map((e) => e.anchor);
      await onCreateWrongCard({
        type: 'qa',
        front: question.question,
        back: question.explanation ? `${question.answer}\n\n${question.explanation}` : question.answer,
        excerptId: question.excerptIds[0],
        anchors,
        tags: ['AI测验'],
        sm2: createInitialSm2(),
      });
      setQuizCardedIds((prev) => (prev.includes(question.id) ? prev : [...prev, question.id]));
    } catch (err) {
      setErrorMsg(errorMessage(err));
    } finally {
      setActionBusyId(null);
    }
  };

  const EMPTY_ANSWER: QuizAnswer = { selected: null, revealed: false, answerText: '' };

  const updateAnswer = (id: string, patch: Partial<QuizAnswer>) => {
    setQuizAnswers((prev) => {
      const base = prev[id] ?? EMPTY_ANSWER;
      return { ...prev, [id]: { ...base, ...patch } };
    });
  };

  const modeButtons: Array<{ id: AiMode; label: string; icon: typeof Sparkles }> = useMemo(
    () => [
      { id: 'agent', label: '全权限管家', icon: Sparkles },
      { id: 'outline', label: '概念大纲', icon: ListChecks },
      { id: 'quiz', label: '主动测验', icon: Target },
      { id: 'cards', label: '批量制卡', icon: Layers },
    ],
    []
  );

  const outputCount =
    mode === 'outline' ? outlineNodes.length : mode === 'quiz' ? quiz.length : undefined;

  return (
    <section className={`relative flex h-full min-h-0 flex-col px-5 py-5 sm:px-7 ${t.shell} ${t.text}`}>
      {/* Clean Minimalist Top Switch Bar */}
      <header className="mb-4 flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-[20px] font-bold tracking-tight">AI 助手</h1>
          <div
            className={`inline-flex h-[32px] items-center rounded-full p-1 ${
              dark ? 'bg-white/[0.06]' : 'bg-black/[0.05]'
            }`}
          >
            {modeButtons.map((b) => {
              const Icon = b.icon;
              const active = mode === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => {
                    setMode(b.id);
                    setErrorMsg(null);
                  }}
                  className={`inline-flex h-[24px] items-center gap-1 rounded-full px-3 text-[12px] font-medium transition-all ${
                    active
                      ? dark
                        ? 'bg-[#2c2c32] text-white shadow-xs'
                        : 'bg-white text-[#1c1c1e] shadow-xs'
                      : t.textMuted
                  }`}
                >
                  <Icon size={12.5} />
                  <span>{b.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenAiSettings}
          className={`inline-flex h-[30px] items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium transition-colors ${t.chip} ${t.chipHover}`}
        >
          <Settings className="h-3.5 w-3.5" />
          模型设置
        </button>
      </header>

      {mode === 'agent' ? (
        <div className="min-h-0 flex-1 overflow-y-auto pb-6">
          <AiAgentConsole
            studySetId={studySetId}
            activeDocId={activeDocId}
            theme={theme}
            initialPromptSignal={initialPromptSignal}
            onClearPromptSignal={onClearPromptSignal}
            onWorkspaceMutated={onWorkspaceMutated ?? (() => {})}
            onStartPomodoro={onStartPomodoro}
            onOpenAiSettings={onOpenAiSettings}
          />
        </div>
      ) : (
        <>
          <div className={`mb-3 shrink-0 rounded-[14px] border p-3 ${t.card}`}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <div className="flex items-center gap-1.5">
                <BookOpen className={`h-3.5 w-3.5 ${t.textMuted}`} />
                <span className={t.textSecondary}>素材范围：</span>
                <span className={`font-semibold ${t.text}`}>{scopeLabel}</span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {mode === 'outline' ? (
                  <button
                    type="button"
                    onClick={runGenerate}
                    disabled={loading || !configured || !hasScope}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${t.primary} ${t.primaryDisabled}`}
                  >
                    {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    {loading ? '正在提炼大纲…' : outlineNodes.length > 0 ? '重新生成大纲' : '生成概念大纲'}
                  </button>
                ) : (
                  <>
                    <div className={`inline-flex items-center rounded-full border px-1 ${t.border}`}>
                      <span className={`px-2 text-[11px] ${t.textMuted}`}>{mode === 'quiz' ? '题量' : '卡数'}</span>
                      {[3, 5, 8, 10].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setCount(n)}
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums ${
                            count === n ? 'updf-ai-btn' : t.textSecondary
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={runGenerate}
                      disabled={loading || !configured || !hasScope}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${t.primary} ${t.primaryDisabled}`}
                    >
                      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                      {loading
                        ? mode === 'quiz'
                          ? '正在出题…'
                          : '正在批量制卡…'
                        : mode === 'quiz'
                          ? quiz.length > 0
                            ? '重新生成测验'
                            : '生成主动测验'
                          : 'AI 生成闪卡'}
                    </button>
                  </>
                )}

                {mode === 'outline' && outlineMarkdown.trim() && (
            <button
              type="button"
              onClick={handleCopyMarkdown}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${t.chip} ${t.chipHover}`}
              title="复制为 Markdown 大纲"
            >
              {copied ? (
                <>
                  <CopyCheck className="h-3.5 w-3.5 text-emerald-500" />
                  已复制
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  复制 Markdown
                </>
              )}
            </button>
          )}

              {outputCount !== undefined && outputCount > 0 && (
                <span className={`ml-auto text-[10px] tabular-nums ${t.textMuted}`}>
                  {mode === 'outline' ? `${outputCount} 个一级概念` : `${outputCount} 道题`}
                </span>
              )}
            </div>
          </div>
          </div>

          {/* Body */}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2.5 py-2.5">
        {!configured ? (
          <div
            className={`flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-5 py-10 text-center ${t.border}`}
          >
            <div
              className={`flex h-12 w-12 items-center justify-center rounded-full ${
                dark ? 'bg-amber-400/15 text-amber-300' : 'bg-amber-100 text-amber-600'
              }`}
            >
              <Sparkles className="h-6 w-6" />
            </div>
            <div>
              <p className="text-sm font-semibold">尚未配置 AI 接口</p>
              <p className={`mx-auto mt-1 max-w-[18rem] text-xs leading-relaxed ${t.textMuted}`}>
                配置兼容 OpenAI / DeepSeek 的 <code className="font-mono">baseUrl</code>、<code className="font-mono">apiKey</code>{' '}
                与 <code className="font-mono">model</code> 后，即可从摘录一键生成概念大纲、主动测验与批量闪卡。
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenAiSettings}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold ${t.primary}`}
            >
              <Settings className="h-3.5 w-3.5" />
              前往配置 AI 接口
            </button>
            {settingsLoaded && settings && (
              <p className={`text-[10px] ${t.textMuted}`}>
                当前设置：{settings.baseUrl || '未填写地址'} · {settings.model || '未填写模型'}
              </p>
            )}
          </div>
        ) : !hasScope ? (
          <div
            className={`flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-5 py-10 text-center ${t.border}`}
          >
            <Layers className={`h-6 w-6 ${t.textMuted}`} />
            <p className={`text-xs font-medium ${t.textSecondary}`}>还没有可用的摘录素材</p>
            <p className={`max-w-[16rem] text-[11px] leading-relaxed ${t.textMuted}`}>
              请先在左侧 PDF 中框选或高亮文字捕获摘录，AI 才能基于你的阅读内容生成大纲与测验。
            </p>
          </div>
        ) : (
          <>
            {errorMsg && (
              <div
                className={`flex items-start gap-1.5 rounded-lg border px-2.5 py-2 text-[11px] ${
                  dark ? 'border-rose-500/40 bg-rose-500/10 text-rose-200' : 'border-rose-200 bg-rose-50 text-rose-700'
                }`}
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 flex-1 break-words">{errorMsg}</span>
                <button
                  type="button"
                  onClick={() => setErrorMsg(null)}
                  className="shrink-0 opacity-70 hover:opacity-100"
                  aria-label="关闭提示"
                >
                  <XCircle className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {loading && (
              <div
                className={`flex items-center gap-2 rounded-xl border px-3 py-3 text-xs ${t.card}`}
              >
                <Loader2 className={`h-4 w-4 animate-spin ${dark ? 'text-amber-300' : 'text-amber-600'}`} />
                <span className={t.textSecondary}>
                  {mode === 'outline'
                    ? 'AI 正在阅读摘录并组织层级大纲…'
                    : mode === 'quiz'
                      ? 'AI 正在依据摘录出题…'
                      : 'AI 正在从摘录提炼问答闪卡…'}
                </span>
              </div>
            )}

            {/* Outline output */}
            {!loading && mode === 'outline' && (
              <>
                {outlineNodes.length === 0 ? (
                  <div
                    className={`flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-5 py-10 text-center ${t.border}`}
                  >
                    <ListChecks className={`h-6 w-6 ${t.textMuted}`} />
                    <p className={`text-xs font-medium ${t.textSecondary}`}>还没有生成概念大纲</p>
                    <p className={`max-w-[17rem] text-[11px] leading-relaxed ${t.textMuted}`}>
                      点击上方「生成概念大纲」，AI 会把分散的摘录整理成可折叠的学术层级结构，并标注每一条的来源书目与页码。
                    </p>
                  </div>
                ) : (
                  <ul className="space-y-1.5">
                    {outlineNodes.map((node, i) => (
                      <OutlineNodeView
                        key={`${i}-${node.title}`}
                        node={node}
                        depth={0}
                        theme={theme}
                        excerptById={excerptById}
                        collapsedIds={collapsedSet}
                        onToggleCollapse={toggleCollapse}
                        onJumpToAnchor={onJumpToAnchor}
                      />
                    ))}
                  </ul>
                )}
              </>
            )}

            {/* Quiz output */}
            {!loading && mode === 'quiz' && (
              <>
                {quiz.length === 0 ? (
                  <div
                    className={`flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-5 py-10 text-center ${t.border}`}
                  >
                    <Target className={`h-6 w-6 ${t.textMuted}`} />
                    <p className={`text-xs font-medium ${t.textSecondary}`}>还没有生成主动测验</p>
                    <p className={`max-w-[17rem] text-[11px] leading-relaxed ${t.textMuted}`}>
                      点击上方「生成主动测验」，即可获得选择题与简答题；作答即时判分，并可把错题一键转成复习闪卡。
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className={t.textSecondary}>共 {quiz.length} 道题</span>
                      {quizCardedIds.length > 0 && (
                        <span className={dark ? 'text-emerald-300' : 'text-emerald-600'}>
                          已转为闪卡 {quizCardedIds.length} 道
                        </span>
                      )}
                      <span className="ml-auto" />
                      <button
                        type="button"
                        onClick={() => setQuizAnswers({})}
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 ${t.chip} ${t.chipHover}`}
                        title="清空作答记录，重新开始"
                      >
                        <RefreshCw className="h-3 w-3" />
                        重做
                      </button>
                    </div>
                    {quiz.map((q, i) => (
                      <QuizQuestionCard
                        key={q.id || i}
                        question={q}
                        index={i}
                        theme={theme}
                        excerptById={excerptById}
                        onJumpToAnchor={onJumpToAnchor}
                        onConvertToCard={(question) => void createCardFromQuestion(question)}
                        answer={quizAnswers[q.id] ?? EMPTY_ANSWER}
                        onAnswerChange={(patch) => updateAnswer(q.id, patch)}
                        converted={quizCardedIds.includes(q.id)}
                        converting={actionBusyId === q.id}
                      />
                    ))}
                  </>
                )}
              </>
            )}

            {/* Batch flashcards output */}
            {!loading && mode === 'cards' && (
              <div
                className={`flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-5 py-10 text-center ${t.border}`}
              >
                <Layers className={`h-6 w-6 ${t.textMuted}`} />
                <p className={`text-xs font-medium ${t.textSecondary}`}>AI 批量制卡</p>
                <p className={`max-w-[17rem] text-[11px] leading-relaxed ${t.textMuted}`}>
                  选择卡数后点击上方「AI 生成闪卡」，AI 会从{checkedExcerptIds.length > 0 ? '已勾选的摘录' : '全部摘录'}中提炼带双向回链的问答闪卡，并直接加入「闪卡工坊」。
                </p>
                <p className={`text-[10px] ${t.textMuted}`}>
                  提示：生成后可在「闪卡工坊」中按类型 / 到期筛选并开始 FSRS 复习。
                </p>
              </div>
            )}
          </>
        )}
      </div>

      {/* Footer hint */}
      <footer className={`shrink-0 border-t px-3 py-1.5 text-[10px] ${t.divider} ${t.textMuted}`}>
        <div className="flex items-center gap-1.5">
          <Send className="h-3 w-3" />
          <span>
            {configured
              ? `当前模型：${settings?.model || '未设置'} · 数据仅经本地代理转发`
              : 'AI 功能未启用 · 配置接口后即可使用'}
          </span>
        </div>
      </footer>
        </>
      )}
    </section>
  );
}
