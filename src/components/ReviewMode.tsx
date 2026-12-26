import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Clock,
  Eye,
  Layers,
  Play,
  RotateCcw,
  Sparkles,
  SquareArrowOutUpRight,
  Trophy,
} from 'lucide-react';
import type { BacklinkAnchor, Flashcard, FlashcardType, UiTheme } from '../../shared/types';
import {
  ensureFsrsReady,
  formatIntervalPreview,
  getCardRetrievability,
  parseClozeText,
} from '../utils/sm2';
import type { ReviewRating } from '../utils/sm2';

export interface ReviewModeProps {
  theme: UiTheme;
  flashcards: Flashcard[];
  onRateCard: (card: Flashcard, rating: ReviewRating) => Promise<void>;
  onJumpToAnchor: (anchor: BacklinkAnchor, excerptId?: string) => void;
}

/* ---------------------------------- theme --------------------------------- */

interface ThemeTokens {
  shell: string;
  card: string;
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
  stage: string;
}

function buildTokens(theme: UiTheme): ThemeTokens {
  if (theme === 'dark') {
    return {
      shell: 'bg-transparent',
      card: 'updf-tile-dark text-[#f2f2f7]',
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
      stage: 'bg-white/[0.04]',
    };
  }
  return {
    shell: 'bg-transparent',
    card: 'updf-tile-light text-[#1c1c1e]',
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
    stage: 'bg-[#f6f6f8]',
  };
}

interface TypeMeta {
  label: string;
  cls: string;
  dot: string;
}

const TYPE_META: Record<FlashcardType, TypeMeta> = {
  qa: {
    label: '问答',
    cls: 'bg-black/[0.04] text-[#424245] border-black/10',
    dot: 'bg-[#2ea8e5]',
  },
  cloze: {
    label: '填空',
    cls: 'bg-black/[0.04] text-[#424245] border-black/10',
    dot: 'bg-[#5fb236]',
  },
  occlusion: {
    label: '遮挡',
    cls: 'bg-black/[0.04] text-[#424245] border-black/10',
    dot: 'bg-[#d97706]',
  },
};

const RATINGS: Array<{
  rating: ReviewRating;
  label: string;
  key: string;
  cls: string;
  activeCls: string;
}> = [
  {
    rating: 1,
    label: '重来',
    key: '1',
    cls: 'border-rose-200 text-rose-700 hover:bg-rose-50 dark:border-rose-500/40 dark:text-rose-300 dark:hover:bg-rose-500/10',
    activeCls: 'bg-rose-500 text-white border-rose-500 hover:bg-rose-500',
  },
  {
    rating: 2,
    label: '困难',
    key: '2',
    cls: 'border-orange-200 text-orange-700 hover:bg-orange-50 dark:border-orange-500/40 dark:text-orange-300 dark:hover:bg-orange-500/10',
    activeCls: 'bg-orange-500 text-white border-orange-500 hover:bg-orange-500',
  },
  {
    rating: 3,
    label: '良好',
    key: '3',
    cls: 'border-sky-200 text-sky-700 hover:bg-sky-50 dark:border-sky-500/40 dark:text-sky-300 dark:hover:bg-sky-500/10',
    activeCls: 'bg-sky-600 text-white border-sky-600 hover:bg-sky-600',
  },
  {
    rating: 4,
    label: '简单',
    key: '4',
    cls: 'border-emerald-200 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-500/40 dark:text-emerald-300 dark:hover:bg-emerald-500/10',
    activeCls: 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-600',
  },
];

/* -------------------------------- helpers --------------------------------- */

function isDue(card: Flashcard, now: number): boolean {
  return card.sm2.dueAt <= now;
}

function formatDueLabel(dueAt: number, now: number): string {
  if (dueAt <= now) return '今日到期';
  const days = Math.round((dueAt - now) / (24 * 60 * 60 * 1000));
  if (days <= 1) return '明天到期';
  if (days < 30) return `${days} 天后`;
  if (days < 365) return `${(days / 30).toFixed(1)} 个月后`;
  return `${(days / 365).toFixed(1)} 年后`;
}

/* -------------------------------- component ------------------------------- */

export default function ReviewMode({ theme, flashcards, onRateCard, onJumpToAnchor }: ReviewModeProps) {
  const t = buildTokens(theme);
  const dark = theme === 'dark';
  const now = Date.now();

  const [fsrsReady, setFsrsReady] = useState(false);
  const [scope, setScope] = useState<'due' | 'all'>('due');
  const [queueIds, setQueueIds] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [ratedCount, setRatedCount] = useState(0);
  const [ratingBusy, setRatingBusy] = useState(false);
  const [revealedOcclusions, setRevealedOcclusions] = useState<string[]>([]);
  const [sessionDone, setSessionDone] = useState(false);
  const [sessionKey, setSessionKey] = useState(0);

  const ratingRef = useRef(onRateCard);
  ratingRef.current = onRateCard;

  const cardById = useMemo(() => {
    const map = new Map<string, Flashcard>();
    for (const c of flashcards) map.set(c.id, c);
    return map;
  }, [flashcards]);

  const dueIds = useMemo(() => flashcards.filter((c) => isDue(c, now)).map((c) => c.id), [flashcards, now]);
  const todayDueCount = dueIds.length;

  useEffect(() => {
    void ensureFsrsReady().then(() => setFsrsReady(true));
  }, []);

  // Build a session queue whenever scope / data / session key changes.
  const buildQueue = useCallback(
    (nextScope: 'due' | 'all') => {
      const current = Date.now();
      const base = nextScope === 'due' ? flashcards.filter((c) => isDue(c, current)) : flashcards;
      setQueueIds(base.map((c) => c.id));
      setIndex(0);
      setFlipped(false);
      setRatedCount(0);
      setRevealedOcclusions([]);
      setSessionDone(base.length === 0);
      setScope(nextScope);
    },
    [flashcards]
  );

  useEffect(() => {
    buildQueue(scope);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionKey]);

  // If the underlying deck changes (e.g. cards deleted), drop ids no longer present, and
  // rebuild the queue when an entirely new deck arrives (e.g. study set switched).
  const prevDeckRef = useRef(flashcards);
  useEffect(() => {
    if (prevDeckRef.current !== flashcards) {
      prevDeckRef.current = flashcards;
      setSessionKey((k) => k + 1);
      return;
    }
    setQueueIds((prev) => {
      const next = prev.filter((id) => cardById.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [cardById, flashcards]);

  const currentCard: Flashcard | null = useMemo(() => {
    if (sessionDone) return null;
    const id = queueIds[index];
    if (!id) return null;
    return cardById.get(id) ?? null;
  }, [queueIds, index, cardById, sessionDone]);

  const total = queueIds.length;
  const remaining = Math.max(0, total - ratedCount);
  const progress = total > 0 ? Math.min(100, (ratedCount / total) * 100) : 100;

  const retrievability = useMemo(
    () => (currentCard ? getCardRetrievability(currentCard.sm2, now) : null),
    [currentCard, now]
  );

  const intervalPreviews = useMemo(() => {
    if (!currentCard) return null;
    const out: Partial<Record<ReviewRating, string>> = {};
    for (const r of RATINGS) {
      try {
        out[r.rating] = formatIntervalPreview(currentCard.sm2, r.rating);
      } catch {
        out[r.rating] = '—';
      }
    }
    return out;
  }, [currentCard]);

  /* ------------------------------ rating flow ------------------------------ */

  const handleRate = useCallback(
    async (rating: ReviewRating) => {
      const card = currentCard;
      if (!card || ratingBusy) return;
      setRatingBusy(true);
      try {
        await ratingRef.current(card, rating);
        setRatedCount((c) => c + 1);
        setFlipped(false);
        setRevealedOcclusions([]);
        if (index + 1 >= queueIds.length) {
          setSessionDone(true);
        } else {
          setIndex((i) => i + 1);
        }
      } finally {
        setRatingBusy(false);
      }
    },
    [currentCard, ratingBusy, index, queueIds.length]
  );

  // Keyboard: Space flips, 1-4 rate. Disabled when focus sits in a form control.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if (e.key === ' ') {
        e.preventDefault();
        if (currentCard && !flipped && !ratingBusy) setFlipped(true);
        return;
      }
      if (e.key === 'Enter' && currentCard && !flipped && !ratingBusy) {
        e.preventDefault();
        setFlipped(true);
        return;
      }
      if (e.key >= '1' && e.key <= '4' && flipped && currentCard && !ratingBusy) {
        const r = Number(e.key) as ReviewRating;
        e.preventDefault();
        void handleRate(r);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentCard, flipped, ratingBusy, handleRate]);

  const toggleOcclusion = (boxId: string) => {
    if (!flipped) {
      setRevealedOcclusions((prev) => (prev.includes(boxId) ? prev.filter((x) => x !== boxId) : [...prev, boxId]));
    }
  };

  /* --------------------------------- render -------------------------------- */

  const meta = currentCard ? TYPE_META[currentCard.type] : null;
  const clozeSegments = useMemo(
    () => (currentCard?.type === 'cloze' ? parseClozeText(currentCard.front) : []),
    [currentCard]
  );

  return (
    <section className={`flex h-full min-h-0 flex-col ${t.shell} ${t.text}`}>
      {/* Top bar */}
      <header className={`shrink-0 border-b px-3 py-2.5 ${t.divider} ${dark ? 'bg-slate-800/95' : 'bg-white/95'}`}>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5">
            <Layers className="h-4 w-4 opacity-70" />
            <h2 className="text-sm font-semibold">FSRS 复习</h2>
          </div>
          <span
            className={`ml-1 inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${
              dark ? 'border-slate-600 bg-slate-900 text-slate-300' : 'border-[#e0dacd] bg-[#faf8f3] text-slate-600'
            }`}
            title="由开源记忆算法 ts-fsrs 驱动的复习调度"
          >
            <Sparkles className="h-3 w-3 text-amber-500" />
            FSRS-7{fsrsReady ? '' : ' · 加载中'}
          </span>
          <span className={`ml-auto text-[11px] tabular-nums ${t.textMuted}`}>
            今日到期 <span className={`font-semibold ${todayDueCount > 0 ? (dark ? 'text-amber-300' : 'text-amber-600') : ''}`}>{todayDueCount}</span> 张
          </span>
        </div>

        {/* Scope toggle */}
        <div className="mt-2 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => buildQueue('due')}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              scope === 'due' ? t.chipActive : `${t.chip} ${t.chipHover}`
            }`}
          >
            <Clock className="h-3 w-3" />
            仅复习到期卡片
            <span className="tabular-nums opacity-70">{dueIds.length}</span>
          </button>
          <button
            type="button"
            onClick={() => buildQueue('all')}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              scope === 'all' ? t.chipActive : `${t.chip} ${t.chipHover}`
            }`}
          >
            <Layers className="h-3 w-3" />
            全部卡片自测
            <span className="tabular-nums opacity-70">{flashcards.length}</span>
          </button>
          <button
            type="button"
            onClick={() => setSessionKey((k) => k + 1)}
            className={`ml-auto inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-medium transition-colors ${t.chip} ${t.chipHover}`}
            title="重新开始本轮复习"
          >
            <RotateCcw className="h-3 w-3" />
            重开
          </button>
        </div>

        {/* Progress bar */}
        <div className="mt-2">
          <div className={`h-1.5 w-full overflow-hidden rounded-full ${dark ? 'bg-slate-700' : 'bg-[#ece7dc]'}`}>
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                dark ? 'bg-amber-400' : 'bg-slate-800'
              }`}
              style={{ width: `${progress}%` }}
            />
          </div>
          <div className={`mt-1 flex items-center justify-between text-[10px] tabular-nums ${t.textMuted}`}>
            <span>
              {sessionDone ? '本轮完成' : `第 ${Math.min(index + 1, total)} / ${total} 张`}
            </span>
            <span>已评 {ratedCount} · 剩余 {remaining}</span>
          </div>
        </div>
      </header>

      {/* Stage */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {sessionDone || !currentCard ? (
          <div className="flex h-full min-h-[16rem] flex-col items-center justify-center gap-3 text-center">
            <div
              className={`flex h-14 w-14 items-center justify-center rounded-full ${
                dark ? 'bg-amber-400/15 text-amber-300' : 'bg-amber-100 text-amber-600'
              }`}
            >
              {flashcards.length === 0 ? <Layers className="h-7 w-7" /> : <Trophy className="h-7 w-7" />}
            </div>
            <p className="text-sm font-semibold">
              {flashcards.length === 0
                ? '还没有可复习的闪卡'
                : scope === 'due' && dueIds.length === 0
                  ? '今日到期卡片已全部复习完 🎉'
                  : '本轮复习完成 🎉'}
            </p>
            <p className={`max-w-xs text-xs leading-relaxed ${t.textMuted}`}>
              {flashcards.length === 0
                ? '先在「闪卡工坊」或 AI 面板中创建闪卡，再回来进行 FSRS-7 间隔复习。'
                : scope === 'due' && dueIds.length === 0
                  ? '所有卡片都还在记忆间隔内。你也可以切换到「全部卡片自测」随时主动回忆。'
                  : `共复习 ${ratedCount} 张卡片，记忆调度已按 FSRS-7 更新。`}
            </p>
            <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setSessionKey((k) => k + 1)}
                disabled={flashcards.length === 0}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${t.chip} ${t.chipHover} ${t.primaryDisabled}`}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                再来一轮
              </button>
              {scope === 'due' && flashcards.length > 0 && (
                <button
                  type="button"
                  onClick={() => buildQueue('all')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${t.primary}`}
                >
                  <Play className="h-3.5 w-3.5" />
                  全部卡片自测
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Card header */}
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              {meta && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold leading-none ${meta.cls}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                  {meta.label}
                </span>
              )}
              {retrievability !== null && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold leading-none ${
                    retrievability >= 80
                      ? dark
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : retrievability >= 60
                        ? dark
                          ? 'border-amber-500/40 bg-amber-400/15 text-amber-200'
                          : 'border-amber-200 bg-amber-50 text-amber-700'
                        : dark
                          ? 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                          : 'border-rose-200 bg-rose-50 text-rose-700'
                  }`}
                  title="FSRS-7 基于当前遗忘曲线估算的记忆留存率"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      retrievability >= 80 ? 'bg-emerald-500' : retrievability >= 60 ? 'bg-amber-500' : 'bg-rose-500'
                    }`}
                  />
                  留存率 {retrievability}%
                </span>
              )}
              <span className={`rounded-full border px-2 py-0.5 text-[10px] leading-none ${t.badge}`}>
                {formatDueLabel(currentCard.sm2.dueAt, now)}
              </span>
              <span className="ml-auto" />
              {currentCard.anchors.length > 0 && (
                <div className="flex items-center gap-1">
                  {currentCard.anchors.slice(0, 2).map((anchor, i) => (
                    <button
                      key={`${anchor.docId}-${anchor.page}-${i}`}
                      type="button"
                      onClick={() => onJumpToAnchor(anchor, currentCard.excerptId)}
                      className={`inline-flex max-w-[11rem] items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors ${t.badge} ${t.ghostHover}`}
                      title={`定位到《${anchor.docTitle}》第 ${anchor.page} 页（复习进度不会丢失）`}
                    >
                      <BookOpen className="h-3 w-3 shrink-0 opacity-70" />
                      <span className="truncate">定位原书 · {anchor.docTitle}</span>
                      <span className="tabular-nums opacity-80">P.{anchor.page}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Card body */}
            <div className={`rounded-xl border p-3.5 ${t.card}`}>
              {/* QA */}
              {currentCard.type === 'qa' && (
                <div>
                  <p className="whitespace-pre-wrap break-words text-[15px] font-semibold leading-relaxed">
                    {currentCard.front}
                  </p>
                  {currentCard.imageUrl && (
                    <img
                      src={currentCard.imageUrl}
                      alt="卡片配图"
                      className={`mt-3 max-h-64 w-full rounded-lg border object-contain ${t.border} ${t.stage}`}
                    />
                  )}
                  {flipped && (
                    <div className={`mt-3 border-t pt-3 ${t.divider}`}>
                      <p
                        className={`mb-1 text-[10px] font-semibold uppercase tracking-wide ${
                          dark ? 'text-amber-300' : 'text-amber-600'
                        }`}
                      >
                        答案
                      </p>
                      {currentCard.back.trim() ? (
                        <p className={`whitespace-pre-wrap break-words text-sm leading-relaxed ${t.textSecondary}`}>
                          {currentCard.back}
                        </p>
                      ) : (
                        <p className={`text-xs italic ${t.textMuted}`}>（该卡片未填写背面答案）</p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Cloze */}
              {currentCard.type === 'cloze' && (
                <div>
                  <p className="text-[15px] leading-loose">
                    {clozeSegments.map((seg, i) =>
                      seg.isCloze ? (
                        <span
                          key={i}
                          className={`mx-1 inline-flex items-baseline rounded-md px-1.5 py-0.5 font-semibold transition-colors ${
                            flipped
                              ? dark
                                ? 'bg-emerald-400/20 text-emerald-200'
                                : 'bg-emerald-100 text-emerald-800'
                              : 'select-none border border-dashed text-transparent'
                          } ${
                            !flipped
                              ? dark
                                ? 'border-amber-400/60 bg-slate-700/80'
                                : 'border-amber-400/70 bg-amber-100/70'
                              : ''
                          }`}
                          title={!flipped && seg.hint ? `提示：${seg.hint}` : undefined}
                        >
                          {flipped ? seg.text : seg.hint || '　　　'}
                          {!flipped && !seg.hint && <span className="invisible">答案</span>}
                        </span>
                      ) : (
                        <span key={i}>{seg.text}</span>
                      )
                    )}
                  </p>
                  {flipped && currentCard.back.trim() && (
                    <div className={`mt-3 border-t pt-3 ${t.divider}`}>
                      <p className={`text-xs leading-relaxed ${t.textSecondary}`}>{currentCard.back}</p>
                    </div>
                  )}
                  {flipped && clozeSegments.some((s) => s.isCloze) && !currentCard.back.trim() && (
                    <div className={`mt-3 border-t pt-3 ${t.divider}`}>
                      <p className={`text-[10px] font-semibold uppercase tracking-wide ${dark ? 'text-amber-300' : 'text-amber-600'}`}>
                        挖空答案
                      </p>
                      <p className="mt-1 text-sm font-semibold">
                        {clozeSegments
                          .filter((s) => s.isCloze)
                          .map((s) => s.text)
                          .join(' / ')}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Occlusion */}
              {currentCard.type === 'occlusion' && (
                <div>
                  {currentCard.front.trim() && (
                    <p className="mb-2 whitespace-pre-wrap break-words text-sm font-medium leading-relaxed">
                      {currentCard.front}
                    </p>
                  )}
                  {currentCard.imageUrl ? (
                    <div className={`relative w-full overflow-hidden rounded-lg border ${t.border} ${t.stage}`}>
                      <img src={currentCard.imageUrl} alt="遮挡卡图片" draggable={false} className="block w-full select-none" />
                      {(currentCard.occlusions ?? []).map((box, i) => {
                        const revealed = flipped || revealedOcclusions.includes(box.id);
                        const amber = dark ? '#fbbf24' : '#d97706';
                        return (
                          <button
                            key={box.id}
                            type="button"
                            onClick={() => toggleOcclusion(box.id)}
                            disabled={flipped}
                            title={flipped ? `遮挡 ${i + 1}` : revealed ? '再次点击重新遮挡' : '点击偷看这一块'}
                            style={{
                              left: `${box.x * 100}%`,
                              top: `${box.y * 100}%`,
                              width: `${box.w * 100}%`,
                              height: `${box.h * 100}%`,
                              backgroundColor: revealed
                                ? 'transparent'
                                : dark
                                  ? 'rgba(251, 191, 36, 0.92)'
                                  : 'rgba(245, 158, 11, 0.92)',
                              borderColor: amber,
                              borderStyle: revealed ? 'dashed' : 'solid',
                              cursor: flipped ? 'default' : 'pointer',
                            }}
                            className="absolute z-10 flex items-center justify-center rounded-sm border-2 transition-colors"
                          >
                            {!revealed && (
                              <span className="pointer-events-none text-[10px] font-bold text-slate-900/70">
                                {i + 1}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className={`text-xs italic ${t.textMuted}`}>（该遮挡卡缺少图片）</p>
                  )}
                  {!flipped && (currentCard.occlusions?.length ?? 0) > 0 && (
                    <p className={`mt-1.5 flex items-center gap-1 text-[10px] ${t.textMuted}`}>
                      <Eye className="h-3 w-3" />
                      单击琥珀色块可单独偷看；按空格揭晓全部。
                    </p>
                  )}
                  {flipped && currentCard.back.trim() && (
                    <div className={`mt-3 border-t pt-3 ${t.divider}`}>
                      <p className={`mb-1 text-[10px] font-semibold uppercase tracking-wide ${dark ? 'text-amber-300' : 'text-amber-600'}`}>
                        答案说明
                      </p>
                      <p className={`whitespace-pre-wrap break-words text-sm leading-relaxed ${t.textSecondary}`}>
                        {currentCard.back}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Action area */}
            <div className="mt-3">
              {!flipped ? (
                <button
                  type="button"
                  onClick={() => setFlipped(true)}
                  disabled={ratingBusy}
                  className={`flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold shadow-sm transition-colors ${t.primary} ${t.primaryDisabled}`}
                >
                  <Eye className="h-4 w-4" />
                  显示答案
                  <kbd
                    className={`ml-1 rounded border px-1.5 py-0.5 text-[10px] font-normal ${
                      dark
                        ? 'border-slate-500/60 bg-slate-900/40 text-slate-300'
                        : 'border-white/40 bg-white/15 text-white'
                    }`}
                  >
                    Space
                  </kbd>
                </button>
              ) : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {RATINGS.map((r) => (
                    <button
                      key={r.rating}
                      type="button"
                      onClick={() => void handleRate(r.rating)}
                      disabled={ratingBusy}
                      className={`flex flex-col items-center gap-0.5 rounded-xl border-2 bg-transparent px-2 py-2.5 text-xs font-semibold transition-colors disabled:opacity-60 ${r.cls}`}
                    >
                      <span className="flex items-center gap-1.5">
                        <kbd
                          className={`inline-flex h-4 w-4 items-center justify-center rounded border text-[10px] font-bold ${
                            dark ? 'border-current/40' : 'border-current/30'
                          }`}
                        >
                          {r.key}
                        </kbd>
                        {r.label}
                      </span>
                      <span className="text-[10px] font-normal opacity-70">
                        {intervalPreviews?.[r.rating] ?? '—'}
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {flipped && (
                <p className={`mt-2 text-center text-[10px] ${t.textMuted}`}>
                  按下数字键 1–4 快速打分 · 预计间隔由 FSRS-7 实时计算
                </p>
              )}
              {!flipped && (
                <p className={`mt-2 text-center text-[10px] ${t.textMuted}`}>
                  先在心里回忆，再按 Space 揭晓答案
                </p>
              )}
            </div>

            {/* Footer hint: deck backlinks */}
            {currentCard.anchors.length > 0 && (
              <div className={`mt-3 flex flex-wrap items-center gap-1 border-t pt-2 ${t.divider}`}>
                <span className={`inline-flex items-center gap-1 text-[10px] ${t.textMuted}`}>
                  <SquareArrowOutUpRight className="h-3 w-3" />
                  跨文档回链：
                </span>
                {currentCard.anchors.map((anchor, i) => (
                  <button
                    key={`${anchor.docId}-${anchor.page}-foot-${i}`}
                    type="button"
                    onClick={() => onJumpToAnchor(anchor, currentCard.excerptId)}
                    className={`inline-flex max-w-full items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] ${t.badge} ${t.ghostHover}`}
                    title="跳到左侧原书页面"
                  >
                    <BookOpen className="h-2.5 w-2.5 shrink-0 opacity-70" />
                    <span className="max-w-[10rem] truncate">{anchor.docTitle}</span>
                    <span className="tabular-nums opacity-80">P.{anchor.page}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
