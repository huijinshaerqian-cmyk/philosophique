import { useEffect, useState } from 'react';
import { Lightbulb, Loader2, PenTool, Sparkles, X } from 'lucide-react';
import type { Excerpt } from '../../shared/types';
import { api } from '../api/client';

export interface RecallHintTarget {
  excerpt: Excerpt;
  children?: Excerpt[];
  kind: 'card' | 'branch' | 'excerpt';
}

export interface RecallHintPopoverProps {
  target: RecallHintTarget | null;
  isDark: boolean;
  onClose: () => void;
  onRevealTarget?: () => void;
  onLaunchFeynman?: () => void;
}

const LEVEL_LABELS: Record<1 | 2 | 3, string> = {
  1: '第 1 级 · 方向启发',
  2: '第 2 级 · 骨架线索',
  3: '第 3 级 · 深度点拨',
};

export default function RecallHintPopover({
  target,
  isDark,
  onClose,
  onRevealTarget,
  onLaunchFeynman,
}: RecallHintPopoverProps) {
  const [hints, setHints] = useState<Array<{ level: 1 | 2 | 3; text: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestHint = async (level: 1 | 2 | 3, prevHints: string[]) => {
    if (!target) return;
    setLoading(true);
    setError(null);
    const { excerpt, children = [], kind } = target;
    const childrenSummary =
      children.length > 0
        ? children
            .slice(0, 10)
            .map((c, idx) => `${idx + 1}. ${c.title || c.text}`)
            .join('\n')
        : undefined;
    try {
      const res = await api.aiRecallHint({
        title: excerpt.title || (excerpt.isTitleOnly ? excerpt.text : undefined),
        text: excerpt.isTitleOnly ? '' : excerpt.text,
        comment: excerpt.comment,
        childrenSummary,
        kind,
        level,
        previousHints: prevHints,
      });
      setHints((cur) => [...cur.filter((h) => h.level !== level), { level, text: res.hint }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : '获取 AI 提示失败，请确认已配置模型或启动本地 Qwen');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!target) {
      setHints([]);
      setError(null);
      return;
    }
    setHints([]);
    setError(null);
    void requestHint(1, []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.excerpt.id, target?.kind]);

  if (!target) return null;

  const nextLevel: 2 | 3 | null =
    hints.length === 0 ? null : hints.length === 1 ? 2 : hints.length === 2 ? 3 : null;

  return (
    <div
      onMouseDown={(e) => e.stopPropagation()}
      className={`fixed bottom-16 right-6 z-50 w-[348px] max-w-[92vw] overflow-hidden rounded-[16px] border shadow-2xl ${
        isDark
          ? 'updf-glass-sheet-dark border-white/12 text-[#ececf0]'
          : 'updf-glass-sheet-light border-black/10 text-[#1c1c1e]'
      }`}
    >
      <div
        className={`flex items-center justify-between border-b px-3.5 py-2.5 ${
          isDark ? 'border-white/[0.08]' : 'border-black/[0.07]'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] bg-amber-500/15 text-amber-500">
            <Lightbulb size={13.5} />
          </span>
          <div className="min-w-0">
            <div className="truncate text-[12.5px] font-semibold">
              AI 渐进提示 · {target.kind === 'branch' ? '下层分支' : target.kind === 'card' ? '卡片答案' : '文档摘录'}
            </div>
            {target.excerpt.title && (
              <div className="truncate text-[10.5px] opacity-60">{target.excerpt.title}</div>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex h-6 w-6 items-center justify-center rounded-full opacity-60 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
        >
          <X size={13} />
        </button>
      </div>

      <div className="max-h-[280px] space-y-2.5 overflow-y-auto px-3.5 py-3">
        {hints.map((h) => (
          <div
            key={h.level}
            className={`rounded-[10px] border px-3 py-2 text-[12.5px] leading-relaxed ${
              isDark
                ? 'border-white/[0.08] bg-white/[0.04]'
                : 'border-black/[0.06] bg-white/85'
            }`}
          >
            <div className="mb-1 text-[10.5px] font-medium text-[#7463ff]">
              {LEVEL_LABELS[h.level]}
            </div>
            <div>{h.text}</div>
          </div>
        ))}

        {loading && (
          <div className="flex items-center gap-2 py-2 text-[12px] opacity-70">
            <Loader2 size={13.5} className="animate-spin text-[#7463ff]" />
            <span>正在生成不剧透的启发线索…</span>
          </div>
        )}

        {error && (
          <div className="rounded-[10px] border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-[11.5px] text-rose-400">
            {error}
          </div>
        )}
      </div>

      <div
        className={`flex flex-wrap items-center justify-between gap-1.5 border-t px-3.5 py-2.5 ${
          isDark ? 'border-white/[0.08]' : 'border-black/[0.07]'
        }`}
      >
        <div className="flex items-center gap-1.5">
          {nextLevel && (
            <button
              type="button"
              disabled={loading}
              onClick={() => void requestHint(nextLevel, hints.map((h) => h.text))}
              className="updf-ai-btn inline-flex h-[28px] items-center gap-1 rounded-[8px] px-2.5 text-[11.5px] font-medium disabled:opacity-40"
            >
              <Sparkles size={12} />
              <span>再给一点提示 (L{nextLevel})</span>
            </button>
          )}
          {onLaunchFeynman && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onLaunchFeynman();
              }}
              className={`inline-flex h-[28px] items-center gap-1 rounded-[8px] px-2.5 text-[11.5px] font-medium ${
                isDark
                  ? 'bg-white/[0.08] text-white hover:bg-white/[0.15]'
                  : 'bg-black/[0.06] text-[#1c1c1e] hover:bg-black/[0.11]'
              }`}
            >
              <PenTool size={11.5} />
              <span>试着默写</span>
            </button>
          )}
        </div>
        {onRevealTarget && (
          <button
            type="button"
            onClick={() => {
              onRevealTarget();
              onClose();
            }}
            className="text-[11.5px] font-medium opacity-70 hover:opacity-100 hover:underline"
          >
            直接揭开
          </button>
        )}
      </div>
    </div>
  );
}
