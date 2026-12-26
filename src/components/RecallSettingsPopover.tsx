import { useEffect, useRef } from 'react';
import { Check, RotateCcw, Sparkles, X } from 'lucide-react';
import { ZOTERO_COLORS, type RecallConfig } from '../../shared/types';

export interface RecallSettingsPopoverProps {
  open: boolean;
  config: RecallConfig;
  isDark: boolean;
  onChange: (patch: Partial<RecallConfig>) => void;
  onResetAllCovers?: () => void;
  onClose: () => void;
  /** Optional positioning classes (defaults to anchored below trigger button) */
  alignClass?: string;
}

/** Tiny crisp schematic icons mirroring MarginNote 4's clean self-test sheet */
function MiniIcon({
  kind,
  isDark,
}: {
  kind:
    | 'cardAnswer'
    | 'childBranches'
    | 'highlights'
    | 'underlineImage'
    | 'docExcerpts'
    | 'tapParagraph'
    | 'inPlace'
    | 'collapseTitle'
    | 'keepRevealed'
    | 'autoRehide';
  isDark: boolean;
}) {
  const box = isDark ? 'border-white/20 bg-white/[0.06]' : 'border-black/15 bg-black/[0.04]';
  const bar = isDark ? 'bg-white/55' : 'bg-black/55';
  const dim = isDark ? 'bg-white/22' : 'bg-black/20';

  switch (kind) {
    case 'cardAnswer':
      return (
        <span className={`relative flex h-7 w-10 shrink-0 flex-col justify-center gap-1 rounded-[6px] border px-1.5 ${box}`}>
          <span className={`h-[2.5px] w-5 rounded-full ${bar}`} />
          <span className={`h-[7px] w-full rounded-[3px] border border-dashed ${isDark ? 'border-white/30 bg-white/[0.08]' : 'border-black/25 bg-black/[0.07]'}`} />
        </span>
      );
    case 'childBranches':
      return (
        <span className={`relative flex h-7 w-10 shrink-0 items-center justify-between rounded-[6px] border px-1.5 ${box}`}>
          <span className={`h-[3px] w-3 rounded-full ${bar}`} />
          <span className="flex flex-col gap-1">
            <span className={`h-[6px] w-3.5 rounded-[2px] border border-dashed ${isDark ? 'border-white/35 bg-white/[0.08]' : 'border-black/30 bg-black/[0.07]'}`} />
            <span className={`h-[6px] w-3.5 rounded-[2px] border border-dashed ${isDark ? 'border-white/35 bg-white/[0.08]' : 'border-black/30 bg-black/[0.07]'}`} />
          </span>
        </span>
      );
    case 'highlights':
      return (
        <span className={`relative flex h-7 w-10 shrink-0 flex-col justify-center gap-1 rounded-[6px] border px-1.5 ${box}`}>
          <span className="h-[3px] w-5 rounded-full bg-[#e6b84c]" />
          <span className={`h-[2px] w-full rounded-full ${dim}`} />
          <span className="h-[3px] w-4 rounded-full bg-[#e6b84c]" />
        </span>
      );
    case 'underlineImage':
      return (
        <span className={`relative flex h-7 w-10 shrink-0 items-center justify-between gap-1 rounded-[6px] border px-1.5 ${box}`}>
          <span className="flex flex-1 flex-col gap-1">
            <span className={`h-[2px] w-full rounded-full ${dim}`} />
            <span className="h-[2px] w-full border-b border-dashed border-[#4a90d9]" />
          </span>
          <span className={`h-3.5 w-3.5 shrink-0 rounded-[3px] ${isDark ? 'bg-[#7463ff]/45' : 'bg-[#6d5dfc]/35'}`} />
        </span>
      );
    case 'docExcerpts':
      return (
        <span className={`relative flex h-7 w-10 shrink-0 flex-col justify-center gap-1 rounded-[6px] border px-1.5 ${box}`}>
          <span className={`h-[2px] w-4 rounded-full ${dim}`} />
          <span className={`h-[9px] w-full rounded-[3px] ${isDark ? 'bg-white/25' : 'bg-black/22'}`} />
        </span>
      );
    case 'tapParagraph':
      return (
        <span className={`relative flex h-7 w-10 shrink-0 flex-col justify-center gap-[3px] rounded-[6px] border px-1.5 ${box}`}>
          <span className={`h-[2px] w-full rounded-full ${dim}`} />
          <span className={`h-[2px] w-full rounded-full ${dim}`} />
          <span className={`h-[2px] w-5 rounded-full ${dim}`} />
        </span>
      );
    case 'inPlace':
      return (
        <span className={`relative flex h-7 w-10 shrink-0 flex-col justify-center gap-1 rounded-[6px] border px-1.5 ${box}`}>
          <span className={`h-[2.5px] w-4 rounded-full ${bar}`} />
          <span className={`h-[9px] w-full rounded-[3px] border border-dashed ${isDark ? 'border-white/30' : 'border-black/25'}`} />
        </span>
      );
    case 'collapseTitle':
      return (
        <span className={`relative flex h-7 w-10 shrink-0 items-center rounded-[6px] border px-1.5 ${box}`}>
          <span className={`h-[4px] w-6 rounded-full ${bar}`} />
        </span>
      );
    case 'keepRevealed':
      return (
        <span className={`relative flex h-7 w-10 shrink-0 items-center justify-center gap-1 rounded-[6px] border px-1 ${box}`}>
          <span className={`h-3.5 w-2.5 rounded-[2px] ${isDark ? 'bg-white/30' : 'bg-black/22'}`} />
          <span className={`h-3.5 w-2.5 rounded-[2px] ${isDark ? 'bg-white/30' : 'bg-black/22'}`} />
          <RotateCcw size={9} className="text-[#7463ff]" />
        </span>
      );
    case 'autoRehide':
      return (
        <span className={`relative flex h-7 w-10 shrink-0 items-center justify-center gap-1 rounded-[6px] border px-1 ${box}`}>
          <span className={`h-3.5 w-2.5 rounded-[2px] border border-dashed ${isDark ? 'border-white/35' : 'border-black/30'}`} />
          <span className="h-3.5 w-2.5 rounded-[2px] bg-[#7463ff]/70" />
        </span>
      );
  }
}

export default function RecallSettingsPopover({
  open,
  config,
  isDark,
  onChange,
  onResetAllCovers,
  onClose,
  alignClass = 'left-0 top-[calc(100%+8px)]',
}: RecallSettingsPopoverProps) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const sectionLabel = isDark ? 'text-[#8e8e93]' : 'text-[#7a7a80]';
  const rowHover = isDark ? 'hover:bg-white/[0.06]' : 'hover:bg-black/[0.04]';
  const divider = isDark ? 'border-white/[0.08]' : 'border-black/[0.07]';

  const occludeRows: Array<{
    key: keyof Pick<
      RecallConfig,
      | 'hideCardAnswer'
      | 'hideChildBranches'
      | 'hideHighlights'
      | 'hideUnderlinesAndImages'
      | 'hideDocExcerpts'
      | 'tapParagraphToCover'
    >;
    label: string;
    hint: string;
    icon: Parameters<typeof MiniIcon>[0]['kind'];
  }> = [
    { key: 'hideCardAnswer', label: '卡片答案', hint: '脑图只留标题', icon: 'cardAnswer' },
    { key: 'hideChildBranches', label: '下一层分支', hint: '检验知识结构', icon: 'childBranches' },
    { key: 'hideHighlights', label: '荧光笔', hint: '关键词完形', icon: 'highlights' },
    { key: 'hideUnderlinesAndImages', label: '划重点与图片', hint: '下划线与截图', icon: 'underlineImage' },
    { key: 'hideDocExcerpts', label: '文档摘录', hint: '整段正文摘录', icon: 'docExcerpts' },
    { key: 'tapParagraphToCover', label: '没摘录的段落（点一下盖住）', hint: '防上下文剧透', icon: 'tapParagraph' },
  ];

  return (
    <div
      ref={ref}
      onMouseDown={(e) => e.stopPropagation()}
      className={`absolute z-50 w-[312px] max-w-[92vw] overflow-hidden rounded-[18px] border shadow-2xl ${alignClass} ${
        isDark
          ? 'updf-glass-sheet-dark border-white/12 text-[#ececf0]'
          : 'updf-glass-sheet-light border-black/10 text-[#1c1c1e]'
      }`}
    >
      {/* Header */}
      <div className={`flex items-center justify-between border-b px-4 py-2.5 ${divider}`}>
        <span className="text-[12.5px] font-semibold">多维回忆自测设置</span>
        <div className="flex items-center gap-1">
          {onResetAllCovers && (
            <button
              type="button"
              onClick={onResetAllCovers}
              className={`inline-flex h-6 items-center gap-1 rounded-full px-2 text-[11px] font-medium ${
                isDark ? 'bg-white/[0.08] hover:bg-white/[0.15]' : 'bg-black/[0.06] hover:bg-black/[0.1]'
              }`}
            >
              <RotateCcw size={10.5} />
              <span>全部盖回</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置"
            className="flex h-6 w-6 items-center justify-center rounded-full opacity-60 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      <div className="max-h-[72vh] space-y-3 overflow-y-auto px-3 py-3">
        {/* Section 1: 回忆时挡住 */}
        <div>
          <div className={`mb-1.5 px-1.5 text-[11px] font-medium ${sectionLabel}`}>回忆时挡住</div>
          <div className="space-y-0.5">
            {occludeRows.map((row) => {
              const checked = config[row.key];
              return (
                <button
                  key={row.key}
                  type="button"
                  onClick={() => onChange({ [row.key]: !checked })}
                  className={`flex w-full items-center gap-2.5 rounded-[10px] px-2 py-1.5 text-left transition-colors ${rowHover}`}
                >
                  <MiniIcon kind={row.icon} isDark={isDark} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-medium leading-tight">{row.label}</div>
                    <div className={`text-[10.5px] ${sectionLabel}`}>{row.hint}</div>
                  </div>
                  <span
                    className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-colors ${
                      checked
                        ? 'border-[#7463ff] bg-[#7463ff] text-white'
                        : isDark
                          ? 'border-white/25 bg-transparent'
                          : 'border-black/25 bg-white'
                    }`}
                  >
                    {checked && <Check size={12} strokeWidth={2.6} />}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Section 2: 盖住的卡片 */}
        <div className={`border-t pt-2.5 ${divider}`}>
          <div className={`mb-1.5 px-1.5 text-[11px] font-medium ${sectionLabel}`}>盖住的卡片</div>
          <div className="space-y-0.5">
            {(
              [
                { value: 'in-place', label: '大小不变，原地盖住', icon: 'inPlace' },
                { value: 'collapse-title', label: '收成只剩标题', icon: 'collapseTitle' },
              ] as const
            ).map((opt) => {
              const active = config.cardCoverMode === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChange({ cardCoverMode: opt.value })}
                  className={`flex w-full items-center gap-2.5 rounded-[10px] px-2 py-1.5 text-left transition-colors ${rowHover}`}
                >
                  <MiniIcon kind={opt.icon} isDark={isDark} />
                  <span className="flex-1 text-[12.5px] font-medium">{opt.label}</span>
                  <span
                    className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border ${
                      active
                        ? 'border-[#7463ff]'
                        : isDark
                          ? 'border-white/25'
                          : 'border-black/25'
                    }`}
                  >
                    {active && <span className="h-2.5 w-2.5 rounded-full bg-[#7463ff]" />}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Section 3: 揭开以后 */}
        <div className={`border-t pt-2.5 ${divider}`}>
          <div className={`mb-1.5 px-1.5 text-[11px] font-medium ${sectionLabel}`}>揭开以后</div>
          <div className="space-y-0.5">
            {(
              [
                { value: 'keep-until-reset', label: '都留着，按 ↻ 一起盖回', icon: 'keepRevealed' },
                { value: 'auto-rehide-prev', label: '揭开下一处，上一处自动盖回', icon: 'autoRehide' },
              ] as const
            ).map((opt) => {
              const active = config.afterRevealMode === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChange({ afterRevealMode: opt.value })}
                  className={`flex w-full items-center gap-2.5 rounded-[10px] px-2 py-1.5 text-left transition-colors ${rowHover}`}
                >
                  <MiniIcon kind={opt.icon} isDark={isDark} />
                  <span className="flex-1 text-[12px] font-medium leading-snug">{opt.label}</span>
                  <span
                    className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border ${
                      active
                        ? 'border-[#7463ff]'
                        : isDark
                          ? 'border-white/25'
                          : 'border-black/25'
                    }`}
                  >
                    {active && <span className="h-2.5 w-2.5 rounded-full bg-[#7463ff]" />}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Section 4: AI 提示与五色定向考 */}
        <div className={`border-t pt-2.5 ${divider}`}>
          <button
            type="button"
            onClick={() => onChange({ aiHintEnabled: !config.aiHintEnabled })}
            className={`flex w-full items-center justify-between gap-2 rounded-[10px] px-2 py-1.5 text-left transition-colors ${rowHover}`}
          >
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-[8px] bg-[#7463ff]/15 text-[#7463ff]">
                <Sparkles size={14} />
              </span>
              <div>
                <div className="text-[12.5px] font-medium leading-tight">AI 渐进提示</div>
                <div className={`text-[10.5px] ${sectionLabel}`}>
                  {config.aiHintEnabled ? '卡壳时给线索/反问，不剧透答案' : 'AI 提示已关闭'}
                </div>
              </div>
            </div>
            <span
              className={`relative inline-flex h-[20px] w-[36px] shrink-0 items-center rounded-full transition-colors ${
                config.aiHintEnabled
                  ? 'bg-[#7463ff]'
                  : isDark
                    ? 'bg-white/15'
                    : 'bg-black/15'
              }`}
            >
              <span
                className={`h-[16px] w-[16px] rounded-full bg-white shadow transition-transform ${
                  config.aiHintEnabled ? 'translate-x-[18px]' : 'translate-x-[2px]'
                }`}
              />
            </span>
          </button>

          {/* 5-Color Semantic Role Filter */}
          <div className="mt-2 px-1.5">
            <div className={`mb-1.5 text-[11px] font-medium ${sectionLabel}`}>五色角色定向考</div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => onChange({ colorFilter: null })}
                className={`h-[24px] rounded-full px-2.5 text-[11px] font-medium transition-colors ${
                  config.colorFilter === null
                    ? 'updf-ai-btn'
                    : isDark
                      ? 'bg-white/[0.06] text-[#a1a1a6] hover:text-white'
                      : 'bg-black/[0.05] text-[#555] hover:text-black'
                }`}
              >
                全部颜色
              </button>
              {ZOTERO_COLORS.map((c) => {
                const active = config.colorFilter?.toLowerCase() === c.hex.toLowerCase();
                return (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() =>
                      onChange({
                        colorFilter: active ? null : c.hex,
                      })
                    }
                    className={`inline-flex h-[24px] items-center gap-1 rounded-full px-2 text-[11px] font-medium transition-colors ${
                      active
                        ? isDark
                          ? 'bg-white/[0.18] text-white ring-1 ring-white/25'
                          : 'bg-white text-[#1c1c1e] shadow-xs ring-1 ring-black/15'
                        : isDark
                          ? 'bg-white/[0.05] text-[#a1a1a6] hover:bg-white/[0.1]'
                          : 'bg-black/[0.04] text-[#555] hover:bg-black/[0.08]'
                    }`}
                  >
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: c.hex }} />
                    <span>{c.meaning}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
