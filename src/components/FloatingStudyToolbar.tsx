import { useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpToLine,
  ChevronLeft,
  ChevronRight,
  Eraser,
  Eye,
  FilePenLine,
  Globe,
  Highlighter,
  Layers,
  Maximize2,
  Network,
  NotebookPen,
  PenLine,
  PenTool,
  RotateCcw,
  ScanLine,
  SlidersHorizontal,
  SquareDashedMousePointer,
  Trash2,
  Underline,
  Volume2,
} from 'lucide-react';
import {
  ZOTERO_COLORS,
  type ReaderFilterMode,
  type ReaderToolMode,
  type RecallConfig,
  type UiTheme,
} from '../../shared/types';
import type { RightStudioTab } from './ReaderRightStudio';
import RecallSettingsPopover from './RecallSettingsPopover';

export type FloatingStudyMode = 'excerpt' | 'handwrite' | 'organize' | 'recall';

export interface FloatingStudyToolbarProps {
  position: 'bottom' | 'top';
  onTogglePosition: () => void;
  theme: UiTheme;
  // Tool & Ink state
  tool: ReaderToolMode;
  onSelectTool: (t: ReaderToolMode) => void;
  annotationStyle: 'highlight' | 'underline';
  onToggleAnnotationStyle: () => void;
  color: string;
  onChangeColor: (hex: string) => void;
  inkColorChoices: Array<{ hex: string; meaning: string }>;
  widthLevel: number;
  onChangeWidthLevel: (idx: number) => void;
  stylusOnly: boolean;
  onToggleStylusOnly: () => void;
  pageHasStrokes: boolean;
  onUndoStroke: () => void;
  onClearPageInk: () => void;
  // Paper filter & TTS & Clean mode
  filter: ReaderFilterMode;
  onSelectFilter: (mode: ReaderFilterMode) => void;
  ttsOpen: boolean;
  ttsPlaying: boolean;
  onToggleTts: () => void;
  onEnterCleanMode: () => void;
  // Right studio tabs (Organize mode)
  rightStudioTab: RightStudioTab | null;
  onToggleRightTab: (tab: RightStudioTab) => void;
  // Recall Mode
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
}

const FILTER_OPTIONS: Array<{ id: ReaderFilterMode; label: string }> = [
  { id: 'normal', label: '原版' },
  { id: 'enhance', label: '增强' },
  { id: 'warm', label: '暖纸' },
  { id: 'dark', label: '夜间' },
];

export default function FloatingStudyToolbar({
  position,
  onTogglePosition,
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
  ttsOpen,
  ttsPlaying,
  onToggleTts,
  onEnterCleanMode,
  rightStudioTab,
  onToggleRightTab,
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
}: FloatingStudyToolbarProps) {
  const isDark = theme === 'dark';
  const [collapsed, setCollapsed] = useState(false);
  const [mode, setMode] = useState<FloatingStudyMode>('excerpt');
  const [filterOpen, setFilterOpen] = useState(false);
  const [recallSettingsOpen, setRecallSettingsOpen] = useState(false);

  const activeMode: FloatingStudyMode = recallMode ? 'recall' : mode;
  const isBottom = position === 'bottom';
  const tipPos = isBottom ? 'top' : 'bottom';
  const popoverAlign = isBottom
    ? 'left-0 bottom-[calc(100%+10px)]'
    : 'left-0 top-[calc(100%+10px)]';

  const switchMode = (next: FloatingStudyMode) => {
    setMode(next);
    setFilterOpen(false);
    if (next === 'recall') {
      onSetRecallMode(true);
      return;
    }
    if (recallMode) onSetRecallMode(false);
    setRecallSettingsOpen(false);
    if (next === 'excerpt') {
      if (tool !== 'select' && tool !== 'crop') onSelectTool('select');
    } else if (next === 'handwrite') {
      if (tool !== 'pen' && tool !== 'highlighter' && tool !== 'eraser') onSelectTool('pen');
    }
  };

  const dockPosClass = isBottom ? 'bottom-3.5' : 'top-3';
  const barSurface = isDark
    ? 'mn-floating-bar-dark text-[#ececf0]'
    : 'mn-floating-bar-light text-[#1c1c1e]';
  const sepCls = `mx-1 h-4 w-px shrink-0 ${isDark ? 'bg-white/12' : 'bg-black/10'}`;
  const toolBtn = `flex h-[30px] min-w-[30px] shrink-0 items-center justify-center gap-1 rounded-full px-2 text-[11.5px] font-medium transition-all ${
    isDark
      ? 'text-[#c7c7cc] hover:bg-white/[0.1] hover:text-white'
      : 'text-[#3a3a3c] hover:bg-black/[0.06] hover:text-[#111]'
  }`;
  const toolBtnActive = isDark
    ? 'bg-white/[0.16] text-white shadow-xs'
    : 'bg-black/[0.09] text-[#111] shadow-xs';

  const modeLabels: Array<{ id: FloatingStudyMode; label: string }> = [
    { id: 'excerpt', label: '摘录' },
    { id: 'handwrite', label: '手写' },
    { id: 'organize', label: '整理' },
    { id: 'recall', label: '回忆' },
  ];

  // Compact collapsed trigger pill
  if (collapsed) {
    return (
      <div className={`pointer-events-none absolute inset-x-0 z-30 flex justify-center px-4 ${dockPosClass}`}>
        <div
          className={`pointer-events-auto flex h-[38px] items-center gap-1 rounded-full px-2 ${barSurface}`}
        >
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            className="inline-flex h-[28px] items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
          >
            <ChevronLeft size={13} className={isBottom ? 'rotate-90' : '-rotate-90'} />
            <span>{modeLabels.find((m) => m.id === activeMode)?.label ?? '工具栏'}</span>
          </button>
          <button
            type="button"
            data-tip={isBottom ? '切换至顶部弹出' : '切换至底部弹出'}
            data-tip-pos={tipPos}
            onClick={onTogglePosition}
            className="flex h-[26px] w-[26px] items-center justify-center rounded-full opacity-65 hover:bg-black/[0.06] hover:opacity-100 dark:hover:bg-white/[0.1]"
          >
            {isBottom ? <ArrowUpToLine size={12.5} /> : <ArrowDownToLine size={12.5} />}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`pointer-events-none absolute inset-x-0 z-30 flex justify-center px-3 ${dockPosClass}`}>
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className={`pointer-events-auto relative flex max-w-[96%] items-center gap-1 rounded-full px-2 py-1.5 ${barSurface}`}
      >
        {/* 4-Mode MarginNote Segmented Switch: 摘录 | 手写 | 整理 | 回忆 */}
        <div
          className={`flex shrink-0 items-center rounded-full p-0.5 text-[12px] font-medium ${
            isDark ? 'bg-white/[0.07]' : 'bg-black/[0.055]'
          }`}
        >
          {modeLabels.map((m) => {
            const active = activeMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => switchMode(m.id)}
                className={`h-[28px] rounded-full px-2.5 transition-all ${
                  active
                    ? m.id === 'recall'
                      ? 'updf-ai-btn'
                      : isDark
                        ? 'bg-[#363640] text-white shadow-xs'
                        : 'bg-white text-[#1c1c1e] shadow-xs'
                    : isDark
                      ? 'text-[#9e9ea6] hover:text-white'
                      : 'text-[#636368] hover:text-[#1c1c1e]'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>

        <span className={sepCls} />

        {/* ============ MODE 1: 摘录 (Select / Crop / Underline / 5 Colors / TTS / Paper) ============ */}
        {activeMode === 'excerpt' && (
          <div className="no-scrollbar flex items-center gap-1 overflow-x-auto">
            <button
              type="button"
              data-tip="标注文本"
              data-tip-pos={tipPos}
              onClick={() => onSelectTool('select')}
              className={`${toolBtn} ${tool === 'select' ? toolBtnActive : ''}`}
            >
              <SquareDashedMousePointer size={15} strokeWidth={1.8} />
            </button>
            <button
              type="button"
              data-tip="框选截图"
              data-tip-pos={tipPos}
              onClick={() => onSelectTool('crop')}
              className={`${toolBtn} ${tool === 'crop' ? toolBtnActive : ''}`}
            >
              <ScanLine size={15} strokeWidth={1.8} />
            </button>
            <button
              type="button"
              data-tip={annotationStyle === 'underline' ? '切换为柔和色块高亮' : '切换为彩色下划线'}
              data-tip-pos={tipPos}
              onClick={onToggleAnnotationStyle}
              className={`${toolBtn} ${annotationStyle === 'underline' ? 'updf-ai-btn' : ''}`}
            >
              <Underline size={14.5} strokeWidth={1.9} />
            </button>

            <span className={sepCls} />

            {/* 5 Morandi Semantic Color Dots */}
            <div className="flex shrink-0 items-center gap-1 px-0.5">
              {ZOTERO_COLORS.map((c) => {
                const active = color.toLowerCase() === c.hex.toLowerCase();
                return (
                  <button
                    key={c.hex}
                    type="button"
                    data-tip={c.meaning}
                    data-tip-pos={tipPos}
                    onClick={() => onChangeColor(c.hex)}
                    className={`flex h-6 w-6 items-center justify-center rounded-full transition-transform hover:scale-110 ${
                      active ? (isDark ? 'ring-1 ring-white/85' : 'ring-1 ring-black/70') : ''
                    }`}
                  >
                    <span
                      className="h-3.5 w-3.5 rounded-full border border-black/20"
                      style={{ backgroundColor: c.hex }}
                    />
                  </button>
                );
              })}
            </div>

            <span className={sepCls} />

            <button
              type="button"
              data-tip={ttsOpen ? '停止朗读' : '朗读当前页'}
              data-tip-pos={tipPos}
              onClick={onToggleTts}
              className={`${toolBtn} ${ttsOpen ? 'updf-ai-btn' : ''}`}
            >
              <Volume2 size={14.5} strokeWidth={1.85} />
              {ttsPlaying && <span className="hidden sm:inline">朗读中</span>}
            </button>

            <div className="relative">
              <button
                type="button"
                data-tip="纸张滤镜"
                data-tip-pos={tipPos}
                onClick={() => setFilterOpen((v) => !v)}
                className={`${toolBtn} ${filterOpen ? toolBtnActive : ''}`}
              >
                <SlidersHorizontal size={14} strokeWidth={1.8} />
                <span className="hidden md:inline">
                  {FILTER_OPTIONS.find((f) => f.id === filter)?.label ?? '原版'}
                </span>
              </button>
              {filterOpen && (
                <div
                  className={`absolute z-50 flex items-center gap-1 rounded-full border p-1 shadow-xl ${popoverAlign} ${
                    isDark
                      ? 'updf-glass-sheet-dark border-white/12'
                      : 'updf-glass-sheet-light border-black/10'
                  }`}
                >
                  {FILTER_OPTIONS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        onSelectFilter(f.id);
                        setFilterOpen(false);
                      }}
                      className={`h-7 whitespace-nowrap rounded-full px-2.5 text-[11.5px] font-medium ${
                        filter === f.id
                          ? 'updf-ai-btn'
                          : isDark
                            ? 'text-[#d1d1d6] hover:bg-white/10'
                            : 'text-[#3a3a3c] hover:bg-black/[0.06]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ============ MODE 2: 手写 (Pen / Highlighter / Eraser / Width / Palm-Reject / Undo) ============ */}
        {activeMode === 'handwrite' && (
          <div className="no-scrollbar flex items-center gap-1 overflow-x-auto">
            <button
              type="button"
              data-tip="手写笔"
              data-tip-pos={tipPos}
              onClick={() => onSelectTool('pen')}
              className={`${toolBtn} ${tool === 'pen' ? toolBtnActive : ''}`}
            >
              <PenLine size={15} strokeWidth={1.8} />
            </button>
            <button
              type="button"
              data-tip="荧光笔"
              data-tip-pos={tipPos}
              onClick={() => onSelectTool('highlighter')}
              className={`${toolBtn} ${tool === 'highlighter' ? toolBtnActive : ''}`}
            >
              <Highlighter size={15} strokeWidth={1.8} />
            </button>
            <button
              type="button"
              data-tip="橡皮擦"
              data-tip-pos={tipPos}
              onClick={() => onSelectTool('eraser')}
              className={`${toolBtn} ${tool === 'eraser' ? toolBtnActive : ''}`}
            >
              <Eraser size={15} strokeWidth={1.8} />
            </button>

            <span className={sepCls} />

            {/* Stroke Width Dots */}
            {[0, 1, 2].map((idx) => (
              <button
                key={idx}
                type="button"
                data-tip={idx === 0 ? '细笔触' : idx === 1 ? '中笔触' : '粗笔触'}
                data-tip-pos={tipPos}
                onClick={() => onChangeWidthLevel(idx)}
                className={`${toolBtn} px-1.5 ${widthLevel === idx ? toolBtnActive : ''}`}
              >
                <span
                  className="rounded-full bg-current"
                  style={{ width: 3.5 + idx * 2.5, height: 3.5 + idx * 2.5 }}
                />
              </button>
            ))}

            <span className={sepCls} />

            {/* Ink Colors */}
            <div className="flex shrink-0 items-center gap-1 px-0.5">
              {inkColorChoices.map((c) => {
                const active = color.toLowerCase() === c.hex.toLowerCase();
                return (
                  <button
                    key={c.hex}
                    type="button"
                    data-tip={c.meaning}
                    data-tip-pos={tipPos}
                    onClick={() => onChangeColor(c.hex)}
                    className={`flex h-6 w-6 items-center justify-center rounded-full transition-transform hover:scale-110 ${
                      active ? (isDark ? 'ring-1 ring-white/85' : 'ring-1 ring-black/70') : ''
                    }`}
                  >
                    <span
                      className="h-3.5 w-3.5 rounded-full border border-black/20"
                      style={{ backgroundColor: c.hex }}
                    />
                  </button>
                );
              })}
            </div>

            <span className={sepCls} />

            <button
              type="button"
              data-tip={stylusOnly ? '已开仅笔书写（手指滚动）' : '触控与笔均可书写'}
              data-tip-pos={tipPos}
              onClick={onToggleStylusOnly}
              className={`${toolBtn} px-2.5 ${stylusOnly ? toolBtnActive : ''}`}
            >
              仅笔
            </button>
            <button
              type="button"
              disabled={!pageHasStrokes}
              data-tip="撤回上一笔"
              data-tip-pos={tipPos}
              onClick={onUndoStroke}
              className={`${toolBtn} disabled:opacity-30`}
            >
              <RotateCcw size={14} />
            </button>
            <button
              type="button"
              disabled={!pageHasStrokes}
              data-tip="清空本页笔迹"
              data-tip-pos={tipPos}
              onClick={onClearPageInk}
              className={`${toolBtn} disabled:opacity-30`}
            >
              <Trash2 size={14} />
            </button>
          </div>
        )}

        {/* ============ MODE 3: 整理 (Mindmap / Markdown Note / Notes / Cards / Browser / Clean) ============ */}
        {activeMode === 'organize' && (
          <div className="no-scrollbar flex items-center gap-1 overflow-x-auto">
            <button
              type="button"
              data-tip="分屏脑图"
              data-tip-pos={tipPos}
              onClick={() => onToggleRightTab('outline')}
              className={`${toolBtn} ${rightStudioTab === 'outline' ? 'updf-ai-btn' : ''}`}
            >
              <Network size={14.5} />
              <span className="hidden sm:inline">脑图</span>
            </button>
            <button
              type="button"
              data-tip="Markdown 随手笔记"
              data-tip-pos={tipPos}
              onClick={() => onToggleRightTab('mdnote')}
              className={`${toolBtn} ${rightStudioTab === 'mdnote' ? 'updf-ai-btn' : ''}`}
            >
              <FilePenLine size={14.5} />
              <span className="hidden sm:inline">笔记</span>
            </button>
            <button
              type="button"
              data-tip="摘录与批注"
              data-tip-pos={tipPos}
              onClick={() => onToggleRightTab('notes')}
              className={`${toolBtn} ${rightStudioTab === 'notes' ? 'updf-ai-btn' : ''}`}
            >
              <NotebookPen size={14.5} />
              <span className="hidden sm:inline">批注</span>
            </button>
            <button
              type="button"
              data-tip="闪卡制卡"
              data-tip-pos={tipPos}
              onClick={() => onToggleRightTab('cards')}
              className={`${toolBtn} ${rightStudioTab === 'cards' ? 'updf-ai-btn' : ''}`}
            >
              <Layers size={14.5} />
              <span className="hidden sm:inline">闪卡</span>
            </button>
            <button
              type="button"
              data-tip="内嵌 Gemini / NotebookLM"
              data-tip-pos={tipPos}
              onClick={() => onToggleRightTab('browser')}
              className={`${toolBtn} ${rightStudioTab === 'browser' ? 'updf-ai-btn' : ''}`}
            >
              <Globe size={14.5} />
            </button>
            <span className={sepCls} />
            <button
              type="button"
              data-tip="纯净阅读 (F / Esc)"
              data-tip-pos={tipPos}
              onClick={onEnterCleanMode}
              className={toolBtn}
            >
              <Maximize2 size={14} />
              <span className="hidden sm:inline">纯净</span>
            </button>
          </div>
        )}

        {/* ============ MODE 4: 回忆 (Multi-Angle Recall Controls + Popover + Feynman) ============ */}
        {activeMode === 'recall' && (
          <div className="flex items-center gap-1">
            <div className="relative">
              <button
                type="button"
                onClick={() => setRecallSettingsOpen((v) => !v)}
                className={`${toolBtn} ${recallSettingsOpen ? 'updf-ai-btn' : toolBtnActive}`}
              >
                <SlidersHorizontal size={13.5} />
                <span>自测设置</span>
              </button>
              <RecallSettingsPopover
                open={recallSettingsOpen}
                config={recallConfig}
                isDark={isDark}
                onChange={onChangeRecallConfig}
                onResetAllCovers={onResetAllRecall}
                onClose={() => setRecallSettingsOpen(false)}
                alignClass={popoverAlign}
              />
            </div>

            <button
              type="button"
              disabled={!hasExcerpts}
              onClick={onLaunchRandomFeynman}
              className={`${toolBtn} text-[var(--sr-accent)] disabled:opacity-35`}
            >
              <PenTool size={13.5} />
              <span className="hidden sm:inline">费曼抽考</span>
            </button>

            <span className={sepCls} />

            {/* Compact 5-color role filter dots */}
            <div className="hidden items-center gap-1 md:flex">
              <button
                type="button"
                onClick={() => onChangeRecallConfig({ colorFilter: null })}
                className={`h-6 rounded-full px-2 text-[10.5px] font-medium ${
                  recallConfig.colorFilter === null
                    ? 'updf-ai-btn'
                    : isDark
                      ? 'bg-white/[0.06] text-[#a1a1a6]'
                      : 'bg-black/[0.05] text-[#555]'
                }`}
              >
                全部
              </button>
              {ZOTERO_COLORS.map((c) => {
                const active = recallConfig.colorFilter?.toLowerCase() === c.hex.toLowerCase();
                return (
                  <button
                    key={c.hex}
                    type="button"
                    data-tip={c.meaning}
                    data-tip-pos={tipPos}
                    onClick={() =>
                      onChangeRecallConfig({ colorFilter: active ? null : c.hex })
                    }
                    className={`flex h-5 w-5 items-center justify-center rounded-full ${
                      active ? (isDark ? 'ring-1 ring-white/85' : 'ring-1 ring-black/70') : ''
                    }`}
                  >
                    <span
                      className="h-3 w-3 rounded-full border border-black/15"
                      style={{ backgroundColor: c.hex }}
                    />
                  </button>
                );
              })}
            </div>

            <span className="hidden px-1 text-[11px] tabular-nums opacity-65 sm:inline">
              {revealedCount}/{totalRecallCount}
            </span>

            <button
              type="button"
              disabled={totalRecallCount === 0}
              data-tip="全部掀开"
              data-tip-pos={tipPos}
              onClick={onRevealAll}
              className={`${toolBtn} disabled:opacity-30`}
            >
              <Eye size={14} />
            </button>
            <button
              type="button"
              data-tip="全部盖回"
              data-tip-pos={tipPos}
              onClick={onResetAllRecall}
              className={toolBtn}
            >
              <RotateCcw size={13.5} />
            </button>
          </div>
        )}

        <span className={sepCls} />

        {/* Right Controls: Flip Top/Bottom Dock Position + Collapse Chevron */}
        <button
          type="button"
          data-tip={isBottom ? '移至顶部弹出' : '移至底部弹出'}
          data-tip-pos={tipPos}
          onClick={onTogglePosition}
          className="flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-full opacity-65 transition-all hover:bg-black/[0.06] hover:opacity-100 dark:hover:bg-white/[0.1]"
        >
          {isBottom ? <ArrowUpToLine size={13.5} /> : <ArrowDownToLine size={13.5} />}
        </button>
        <button
          type="button"
          data-tip="收起工具栏"
          data-tip-pos={tipPos}
          onClick={() => setCollapsed(true)}
          className="flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-full opacity-65 transition-all hover:bg-black/[0.06] hover:opacity-100 dark:hover:bg-white/[0.1]"
        >
          <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}
