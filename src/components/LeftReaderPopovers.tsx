import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Eraser,
  Eye,
  Hand,
  Highlighter,
  Moon,
  MousePointerClick,
  PenLine,
  RotateCcw,
  ScanLine,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  Type,
  Underline,
} from 'lucide-react';
import type {
  Excerpt,
  ReaderFilterMode,
  ReaderToolMode,
  RecallConfig,
  UiTheme,
} from '../../shared/types';
import RecallSettingsPopover from './RecallSettingsPopover';

export type LeftPopoverKind = 'pen' | 'excerpt' | null;

export interface LeftReaderPopoversProps {
  openKind: LeftPopoverKind;
  onClose: () => void;
  theme: UiTheme;
  tool: ReaderToolMode;
  onSelectTool: (t: ReaderToolMode) => void;
  annotationStyle: 'highlight' | 'underline';
  onToggleAnnotationStyle: () => void;
  color: string;
  onChangeColor: (hex: string) => void;
  inkColorChoices: Array<{ hex: string; name?: string; meaning: string }>;
  widthLevel: number;
  onChangeWidthLevel: (idx: number) => void;
  stylusOnly: boolean;
  onToggleStylusOnly: () => void;
  pageHasStrokes: boolean;
  onUndoStroke: () => void;
  onClearPageInk: () => void;
  filter: ReaderFilterMode;
  onSelectFilter: (mode: ReaderFilterMode) => void;
  recallMode: boolean;
  onSetRecallMode: (enabled: boolean) => void;
  recallConfig: RecallConfig;
  onChangeRecallConfig: (patch: Partial<RecallConfig>) => void;
  revealedCount: number;
  totalRecallCount: number;
  onRevealAll: () => void;
  onResetAllRecall: () => void;
  onLaunchRandomFeynman: () => void;
  hasExcerpts: boolean;
  pageExcerpts: Excerpt[];
  onSelectExcerpt?: (id: string) => void;
}

const WIDTH_BAR_HEIGHTS = [2, 3.5, 5.5];

export default function LeftReaderPopovers({
  openKind,
  onClose,
  theme,
  tool,
  onSelectTool,
  annotationStyle,
  onToggleAnnotationStyle,
  color,
  onChangeColor,
  inkColorChoices,
  widthLevel,
  onChangeWidthLevel,
  stylusOnly,
  onToggleStylusOnly,
  pageHasStrokes,
  onUndoStroke,
  onClearPageInk,
  filter,
  onSelectFilter,
  recallMode,
  onSetRecallMode,
  recallConfig,
  onChangeRecallConfig,
  revealedCount,
  totalRecallCount,
  onRevealAll,
  onResetAllRecall,
  onLaunchRandomFeynman,
  hasExcerpts,
  pageExcerpts,
  onSelectExcerpt,
}: LeftReaderPopoversProps) {
  const isDark = theme === 'dark';
  const popRef = useRef<HTMLDivElement | null>(null);
  const [recallSettingsOpen, setRecallSettingsOpen] = useState(false);

  useEffect(() => {
    if (!openKind) {
      setRecallSettingsOpen(false);
      return;
    }
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-left-pop-toggle="true"]')) return;
      if (popRef.current && !popRef.current.contains(target)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [openKind, onClose]);

  if (!openKind) return null;

  const panelCls = isDark
    ? 'border-white/[0.11] bg-[#161619] text-[#f2f2f5] shadow-[0_18px_44px_rgba(0,0,0,0.68)]'
    : 'border-[#e6e6eb] bg-white text-[#111114] shadow-[0_18px_44px_-10px_rgba(0,0,0,0.14),0_2px_8px_rgba(0,0,0,0.05)]';

  const chipIdle = isDark
    ? 'border-white/[0.08] bg-[#1f1f24] text-[#b4b4be] hover:bg-[#282830] hover:text-white'
    : 'border-[#e6e6eb] bg-white text-[#3f3f46] hover:bg-[#f4f4f6] hover:text-[#111114] shadow-[0_2px_6px_-3px_rgba(0,0,0,0.06)]';

  const chipActive = isDark
    ? 'border-[#f4f4f6] bg-[#f4f4f6] text-[#0c0c0e] shadow-[0_4px_12px_rgba(0,0,0,0.4)]'
    : 'border-[#111114] bg-[#111114] text-white shadow-[0_6px_14px_-5px_rgba(17,17,20,0.32)]';

  const subText = isDark ? 'text-[#8e8e98]' : 'text-[#8b8b94]';
  const divider = isDark ? 'border-white/[0.08]' : 'border-[#ececf0]';

  // =================== POPOVER 1: COMPACT PEN & INK PALETTE ===================
  if (openKind === 'pen') {
    const activeColorObj = inkColorChoices.find((c) => c.hex.toLowerCase() === color.toLowerCase());
    return (
      <div
        ref={popRef}
        className={`micro-pop-in absolute left-[10px] top-[46px] z-40 w-[232px] rounded-[15px] border p-3 ${panelCls}`}
      >
        {/* Row 1: 5 Flat Icon Tools (选字 / 手写 / 荧光 / 下划线 / 橡皮) */}
        <div className="grid grid-cols-5 gap-1.5">
          <button
            type="button"
            data-tip="选字"
            data-tip-pos="top"
            aria-label="选字阅读"
            onClick={() => onSelectTool('select')}
            className={`flex h-[34px] items-center justify-center rounded-[9px] border transition-all ${
              tool === 'select' ? chipActive : chipIdle
            }`}
          >
            <Type size={14.5} strokeWidth={1.8} />
          </button>
          <button
            type="button"
            data-tip="手写笔"
            data-tip-pos="top"
            aria-label="手写笔"
            onClick={() => onSelectTool('pen')}
            className={`flex h-[34px] items-center justify-center rounded-[9px] border transition-all ${
              tool === 'pen' ? chipActive : chipIdle
            }`}
          >
            <PenLine size={14.5} strokeWidth={1.8} />
          </button>
          <button
            type="button"
            data-tip="荧光笔"
            data-tip-pos="top"
            aria-label="荧光笔"
            onClick={() => onSelectTool('highlighter')}
            className={`flex h-[34px] items-center justify-center rounded-[9px] border transition-all ${
              tool === 'highlighter' ? chipActive : chipIdle
            }`}
          >
            <Highlighter size={14.5} strokeWidth={1.8} />
          </button>
          <button
            type="button"
            data-tip={annotationStyle === 'underline' ? '下划线（已开）' : '切下划线'}
            data-tip-pos="top"
            aria-label="切换高亮或下划线"
            onClick={() => {
              onToggleAnnotationStyle();
              if (tool !== 'select') onSelectTool('select');
            }}
            className={`flex h-[34px] items-center justify-center rounded-[9px] border transition-all ${
              tool === 'select' && annotationStyle === 'underline' ? chipActive : chipIdle
            }`}
          >
            <Underline size={14.5} strokeWidth={1.8} />
          </button>
          <button
            type="button"
            data-tip="橡皮"
            data-tip-pos="top"
            aria-label="橡皮擦"
            onClick={() => onSelectTool('eraser')}
            className={`flex h-[34px] items-center justify-center rounded-[9px] border transition-all ${
              tool === 'eraser' ? chipActive : chipIdle
            }`}
          >
            <Eraser size={14.5} strokeWidth={1.8} />
          </button>
        </div>

        {/* Row 2: Morandi 5-Color (+ ink) Beads */}
        <div className="mt-3">
          {activeColorObj && (
            <div className={`mb-1.5 flex items-center justify-between text-[10.5px] ${subText}`}>
              <span>色板</span>
              <span className={isDark ? 'text-[#e4e4ec]' : 'text-[#111114]'}>
                {activeColorObj.meaning}
              </span>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-1.5 px-0.5 py-1">
            {inkColorChoices.map((c) => {
              const active = c.hex.toLowerCase() === color.toLowerCase();
              return (
                <button
                  key={c.hex}
                  type="button"
                  data-tip={c.meaning}
                  data-tip-pos="top"
                  aria-label={c.meaning}
                  onClick={() => onChangeColor(c.hex)}
                  className={`h-[22px] w-[22px] rounded-full transition-transform ${
                    active ? 'scale-110' : 'hover:scale-105'
                  }`}
                  style={{
                    backgroundColor: c.hex,
                    boxShadow: active
                      ? isDark
                        ? '0 0 0 2px #161619, 0 0 0 4px #f4f4f6, 0 4px 10px rgba(0,0,0,0.4)'
                        : '0 0 0 2px #ffffff, 0 0 0 4px #111114, 0 4px 10px rgba(0,0,0,0.18)'
                      : '0 2px 6px rgba(0,0,0,0.16)',
                  }}
                />
              );
            })}
          </div>
        </div>

        {/* Row 3: 3 Stroke Width Visual Lines */}
        <div className="mt-2.5 grid grid-cols-3 gap-1.5">
          {WIDTH_BAR_HEIGHTS.map((h, idx) => {
            const active = widthLevel === idx;
            return (
              <button
                key={idx}
                type="button"
                aria-label={`粗细 ${idx + 1}`}
                onClick={() => onChangeWidthLevel(idx)}
                className={`flex h-[28px] items-center justify-center rounded-[8px] border transition-all ${
                  active
                    ? isDark
                      ? 'border-[#f4f4f6] bg-white/[0.08]'
                      : 'border-[#111114] bg-white shadow-[0_2px_6px_-3px_rgba(0,0,0,0.14)]'
                    : isDark
                      ? 'border-white/[0.07] bg-white/[0.02] hover:bg-white/[0.06]'
                      : 'border-[#e6e6eb] bg-[#fafafa] hover:bg-white'
                }`}
              >
                <span
                  className={`w-[22px] rounded-full ${isDark ? 'bg-[#f4f4f6]' : 'bg-[#111114]'}`}
                  style={{ height: `${h}px` }}
                />
              </button>
            );
          })}
        </div>

        {/* Row 4: Stylus-Only Toggle + Undo / Clear Icon Buttons */}
        <div className={`mt-3 flex items-center justify-between border-t pt-2.5 ${divider}`}>
          <button
            type="button"
            onClick={onToggleStylusOnly}
            data-tip={stylusOnly ? '防误触：已开启（仅手写笔）' : '防误触：关闭'}
            data-tip-pos="top"
            aria-label="防误触开关"
            className="flex items-center gap-2"
          >
            <Hand size={13.5} strokeWidth={1.8} className={stylusOnly ? 'opacity-100' : 'opacity-55'} />
            <span
              className={`relative inline-flex h-[18px] w-[32px] items-center rounded-full transition-colors ${
                stylusOnly
                  ? isDark
                    ? 'bg-[#f4f4f6]'
                    : 'bg-[#111114]'
                  : isDark
                    ? 'bg-white/15'
                    : 'bg-[#d8d8e0]'
              }`}
            >
              <span
                className={`h-[14px] w-[14px] rounded-full transition-transform ${
                  stylusOnly
                    ? isDark
                      ? 'translate-x-[16px] bg-[#0c0c0e]'
                      : 'translate-x-[16px] bg-white'
                    : 'translate-x-[2px] bg-white'
                }`}
              />
            </span>
          </button>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={!pageHasStrokes}
              onClick={onUndoStroke}
              data-tip="撤销一笔"
              data-tip-pos="top"
              aria-label="撤销一笔"
              className={`flex h-[28px] w-[28px] items-center justify-center rounded-[7px] border transition-colors disabled:opacity-35 ${chipIdle}`}
            >
              <RotateCcw size={13} strokeWidth={1.8} />
            </button>
            <button
              type="button"
              disabled={!pageHasStrokes}
              onClick={onClearPageInk}
              data-tip="清空本页笔迹"
              data-tip-pos="top"
              aria-label="清空本页笔迹"
              className={`flex h-[28px] w-[28px] items-center justify-center rounded-[7px] border transition-colors disabled:opacity-35 ${chipIdle}`}
            >
              <Trash2 size={13} strokeWidth={1.8} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // =================== POPOVER 2: COMPACT EXCERPT & RECALL WINDOW ===================
  return (
    <div
      ref={popRef}
      className={`micro-pop-in absolute left-[10px] top-[84px] z-40 w-[242px] rounded-[15px] border p-3 ${panelCls}`}
    >
      {/* Row 1: Icon-Only Select Excerpt / Crop Screenshot */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          data-tip="划词摘录"
          data-tip-pos="top"
          aria-label="划词摘录"
          onClick={() => onSelectTool('select')}
          className={`flex h-[34px] items-center justify-center rounded-[9px] border transition-all ${
            tool === 'select' ? chipActive : chipIdle
          }`}
        >
          <MousePointerClick size={15} strokeWidth={1.85} />
        </button>
        <button
          type="button"
          data-tip="框选截屏"
          data-tip-pos="top"
          aria-label="框选截屏"
          onClick={() => onSelectTool('crop')}
          className={`flex h-[34px] items-center justify-center rounded-[9px] border transition-all ${
            tool === 'crop' ? chipActive : chipIdle
          }`}
        >
          <ScanLine size={15} strokeWidth={1.85} />
        </button>
      </div>

      {/* Row 2: Cloze Recall Mode Toggle */}
      <div
        className={`mt-2.5 flex items-center justify-between rounded-[10px] border px-2.5 py-2 ${
          isDark ? 'border-white/[0.08] bg-white/[0.03]' : 'border-[#ececf0] bg-[#fafafa]'
        }`}
      >
        <div className="flex items-center gap-1.5 text-[12px] font-medium">
          <Eye size={13.5} className="opacity-75" />
          <span>挖空回忆</span>
          {recallMode && totalRecallCount > 0 && (
            <span className={`font-mono text-[10.5px] ${subText}`}>
              {revealedCount}/{totalRecallCount}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {recallMode && (
            <button
              type="button"
              onClick={() => setRecallSettingsOpen((v) => !v)}
              aria-label="挖空设置"
              className={`flex h-[22px] w-[22px] items-center justify-center rounded-[6px] ${
                isDark ? 'hover:bg-white/10' : 'hover:bg-black/5'
              }`}
            >
              <SlidersHorizontal size={12} />
            </button>
          )}
          <button
            type="button"
            aria-label="开关挖空回忆"
            onClick={() => onSetRecallMode(!recallMode)}
            className={`relative inline-flex h-[18px] w-[32px] items-center rounded-full transition-colors ${
              recallMode
                ? isDark
                  ? 'bg-[#f4f4f6]'
                  : 'bg-[#111114]'
                : isDark
                  ? 'bg-white/15'
                  : 'bg-[#d8d8e0]'
            }`}
          >
            <span
              className={`h-[14px] w-[14px] rounded-full transition-transform ${
                recallMode
                  ? isDark
                    ? 'translate-x-[16px] bg-[#0c0c0e]'
                    : 'translate-x-[16px] bg-white'
                  : 'translate-x-[2px] bg-white'
              }`}
            />
          </button>
        </div>
      </div>

      {recallMode && (
        <div className="mt-2 grid grid-cols-3 gap-1">
          <button
            type="button"
            onClick={onRevealAll}
            className={`h-[26px] rounded-[7px] border text-[11px] font-medium ${chipIdle}`}
          >
            全显
          </button>
          <button
            type="button"
            onClick={onResetAllRecall}
            className={`h-[26px] rounded-[7px] border text-[11px] font-medium ${chipIdle}`}
          >
            重置
          </button>
          <button
            type="button"
            disabled={!hasExcerpts}
            onClick={() => {
              onLaunchRandomFeynman();
              onClose();
            }}
            className={`inline-flex h-[26px] items-center justify-center gap-1 rounded-[7px] border text-[11px] font-medium disabled:opacity-40 ${chipIdle}`}
          >
            <Sparkles size={10.5} />
            <span>费曼</span>
          </button>
        </div>
      )}

      {recallMode && recallSettingsOpen && (
        <div className="relative mt-2">
          <RecallSettingsPopover
            open={recallSettingsOpen}
            isDark={isDark}
            config={recallConfig}
            onChange={onChangeRecallConfig}
            onResetAllCovers={onResetAllRecall}
            onClose={() => setRecallSettingsOpen(false)}
            alignClass="left-0 top-0"
          />
        </div>
      )}

      {/* Row 3: Quick Icon-Only Paper Filter */}
      <div className={`mt-2.5 flex items-center justify-between border-t pt-2.5 ${divider}`}>
        <div className="grid w-full grid-cols-3 gap-1.5">
          <button
            type="button"
            data-tip="原色纸面"
            data-tip-pos="top"
            aria-label="原色纸面"
            onClick={() => onSelectFilter('normal')}
            className={`flex h-[28px] items-center justify-center rounded-[8px] border transition-colors ${
              filter === 'normal' ? chipActive : chipIdle
            }`}
          >
            <Sun size={13.5} strokeWidth={1.8} />
          </button>
          <button
            type="button"
            data-tip="暖纸护眼"
            data-tip-pos="top"
            aria-label="暖纸护眼"
            onClick={() => onSelectFilter('warm')}
            className={`flex h-[28px] items-center justify-center rounded-[8px] border transition-colors ${
              filter === 'warm' ? chipActive : chipIdle
            }`}
          >
            <BookOpen size={13.5} strokeWidth={1.8} />
          </button>
          <button
            type="button"
            data-tip="暗夜阅读"
            data-tip-pos="top"
            aria-label="暗夜阅读"
            onClick={() => onSelectFilter('dark')}
            className={`flex h-[28px] items-center justify-center rounded-[8px] border transition-colors ${
              filter === 'dark' ? chipActive : chipIdle
            }`}
          >
            <Moon size={13.5} strokeWidth={1.8} />
          </button>
        </div>
      </div>

      {/* Row 4: Current-Page Excerpts Quick Peek */}
      {pageExcerpts.length > 0 && (
        <div className={`mt-2.5 space-y-1.5 border-t pt-2.5 ${divider}`}>
          <div className={`flex items-center justify-between text-[10.5px] ${subText}`}>
            <span>本页摘录</span>
            <span className="font-mono">{pageExcerpts.length}</span>
          </div>
          {pageExcerpts.slice(0, 2).map((ex) => (
            <button
              key={ex.id}
              type="button"
              onClick={() => {
                onSelectExcerpt?.(ex.id);
                onClose();
              }}
              className={`flex w-full items-start gap-2 rounded-[8px] border px-2 py-1.5 text-left transition-colors ${
                isDark
                  ? 'border-white/[0.06] bg-white/[0.02] hover:bg-white/[0.06]'
                  : 'border-[#ececf0] bg-[#fafafa] hover:bg-[#f2f2f5]'
              }`}
            >
              <span
                className="mt-1 h-[7px] w-[7px] shrink-0 rounded-full"
                style={{ backgroundColor: ex.color || '#e6b84c' }}
              />
              <span className="line-clamp-2 text-[11px] leading-snug opacity-85">
                {ex.text || ex.title || '框选摘录'}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
