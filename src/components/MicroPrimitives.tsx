import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import type { AiThinkingEffort, UiTheme } from '../../shared/types';
import { THINKING_EFFORT_OPTIONS } from '../utils/readingMethods';
import { formatMmSs, type UsePomodoroReturn } from './PomodoroWidget';

/**
 * 3x3 monochrome dot-matrix LatticeLoader + optional ThoughtLine shimmer label
 */
export function LatticeLoader({
  label,
  dark = false,
  size = 'sm',
}: {
  label?: string;
  dark?: boolean;
  size?: 'xs' | 'sm';
}) {
  const cellCls = size === 'xs' ? 'h-[3.5px] w-[3.5px] rounded-[0.8px]' : 'h-[4.5px] w-[4.5px] rounded-[1px]';
  const delays = [0, 110, 220, 110, 220, 330, 220, 330, 440];
  return (
    <span className="inline-flex items-center gap-2">
      <span className="grid shrink-0 grid-cols-3 gap-[2px]" aria-hidden="true">
        {delays.map((d, idx) => (
          <span
            key={idx}
            className={`micro-lattice-cell block ${cellCls} ${dark ? 'bg-[#f4f4f6]' : 'bg-[#111114]'}`}
            style={{ animationDelay: `${d}ms` }}
          />
        ))}
      </span>
      {label && (
        <span
          className={`text-[12px] font-medium ${
            dark ? 'micro-shimmer-dark' : 'micro-shimmer-light'
          }`}
        >
          {label}
        </span>
      )}
    </span>
  );
}

/**
 * SpringCheck — clean tactile monochrome checkbox with SVG stroke draw
 */
export function SpringCheckbox({
  checked,
  onChange,
  dark = false,
  ariaLabel,
}: {
  checked: boolean;
  onChange: () => void;
  dark?: boolean;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={onChange}
      className={`group relative flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-all active:scale-90 ${
        checked
          ? dark
            ? 'border-[#f4f4f6] bg-[#f4f4f6] text-[#0c0c0e] shadow-[0_2px_6px_rgba(0,0,0,0.4)]'
            : 'border-[#111114] bg-[#111114] text-white shadow-[0_2px_6px_rgba(17,17,20,0.22)]'
          : dark
            ? 'border-white/25 bg-transparent hover:border-white/50'
            : 'border-[#c8c8d0] bg-white hover:border-[#111114]'
      }`}
    >
      <svg
        viewBox="0 0 12 10"
        className="h-[10px] w-[10px] fill-none stroke-current"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <polyline
          points="1.5 5.5 4.5 8.5 10.5 1.5"
          style={{
            strokeDasharray: 16,
            strokeDashoffset: checked ? 0 : 16,
            transition: 'stroke-dashoffset 220ms cubic-bezier(0.23, 1, 0.32, 1)',
          }}
        />
      </svg>
    </button>
  );
}

/**
 * EffortPopoverTrigger — tucked compact corner pill ("✦ 高") that pops up a sleek
 * subtle-3D floating 4-stop slider card ONLY when clicked, keeping the right sidebar uncluttered.
 */
export function EffortPopoverTrigger({
  value,
  onChange,
  dark,
}: {
  value: AiThinkingEffort;
  onChange: (next: AiThinkingEffort) => void;
  dark: boolean;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const idx = Math.max(
    0,
    THINKING_EFFORT_OPTIONS.findIndex((o) => o.id === value)
  );
  const current = THINKING_EFFORT_OPTIONS[idx] ?? THINKING_EFFORT_OPTIONS[2];
  const activeBars = current.id === 'none' ? 0 : current.id === 'low' ? 1 : current.id === 'high' ? 2 : 3;
  const pct = (idx / Math.max(1, THINKING_EFFORT_OPTIONS.length - 1)) * 100;

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        data-tip={`思考深度：${current.label}`}
        data-tip-pos="top"
        aria-label={`思考深度：${current.label}`}
        className={`inline-flex h-[26px] items-center gap-1 rounded-[7px] px-2 transition-all ${
          open
            ? dark
              ? 'bg-[#f4f4f6] text-[#0c0c0e]'
              : 'bg-[#111114] text-white'
            : dark
              ? 'bg-white/[0.06] text-[#c8c8d0] hover:bg-white/[0.11] hover:text-white'
              : 'bg-[#f4f4f6] text-[#3f3f46] hover:bg-[#eaeaef] hover:text-[#111114]'
        }`}
      >
        <span className="text-[10.5px] leading-none opacity-85">✦</span>
        <span className="inline-flex items-end gap-[2px]" aria-hidden="true">
          {[5, 8, 11].map((h, i) => (
            <span
              key={i}
              className={`w-[2px] rounded-full transition-opacity ${
                i < activeBars ? 'bg-current opacity-95' : 'bg-current opacity-20'
              }`}
              style={{ height: `${h}px` }}
            />
          ))}
        </span>
      </button>

      {open && (
        <div
          className={`micro-pop-up absolute bottom-[calc(100%+10px)] left-0 z-50 w-[236px] rounded-[14px] border p-3 ${
            dark
              ? 'border-white/[0.12] bg-[#161619] text-[#f4f4f6] shadow-[0_16px_40px_rgba(0,0,0,0.65)]'
              : 'border-[#e6e6eb] bg-white text-[#111114] shadow-[0_16px_40px_-8px_rgba(0,0,0,0.14),0_2px_6px_rgba(0,0,0,0.05)]'
          }`}
        >
          <div className="mb-2.5 flex items-center justify-between text-[11.5px]">
            <span className="font-semibold">思考深度</span>
            <span className={dark ? 'text-[#8e8e98]' : 'text-[#71717a]'}>{current.label}</span>
          </div>

          <div className="relative flex h-[22px] items-center">
            <div
              className={`relative flex h-[11px] w-full items-center justify-between rounded-full px-2 ${
                dark
                  ? 'bg-[#26262c] shadow-[inset_0_1px_2px_rgba(0,0,0,0.5)]'
                  : 'bg-[#f0f0f4] shadow-[inset_0_1px_2px_rgba(0,0,0,0.08)]'
              }`}
            >
              {THINKING_EFFORT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-label={opt.label}
                  onClick={() => onChange(opt.id)}
                  className="relative z-10 flex h-5 w-5 items-center justify-center"
                >
                  <span
                    className={`h-[4px] w-[4px] rounded-full ${
                      dark ? 'bg-white/30' : 'bg-black/25'
                    }`}
                  />
                </button>
              ))}
              <span
                className={`pointer-events-none absolute top-1/2 h-[20px] w-[12px] -translate-x-1/2 -translate-y-1/2 rounded-full transition-all duration-200 ${
                  dark
                    ? 'bg-[#f4f4f6] shadow-[0_3px_10px_rgba(0,0,0,0.5)]'
                    : 'bg-[#111114] shadow-[0_3px_10px_rgba(0,0,0,0.28)]'
                }`}
                style={{ left: `calc(10px + (100% - 20px) * ${pct / 100})` }}
              />
            </div>
          </div>

          <div className={`mt-1.5 flex items-center justify-between text-[10px] ${dark ? 'text-[#71717a]' : 'text-[#8e8e96]'}`}>
            <span>极速</span>
            <span>深度论证</span>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * BraunPomodoroStrip — compact matte-charcoal rotary tick Pomodoro widget
 * inspired by Dieter Rams / React Bits Micro dial, for the Home sidebar bottom.
 */
export function BraunPomodoroStrip({
  pomodoro,
  theme,
  onOpenPopover,
}: {
  pomodoro: UsePomodoroReturn;
  theme: UiTheme;
  onOpenPopover: () => void;
}) {
  const dark = theme === 'dark';
  const progress =
    pomodoro.totalSec > 0
      ? 1 - Math.max(0, Math.min(1, pomodoro.remainingSec / pomodoro.totalSec))
      : 0;
  const shiftPx = -Math.round(progress * 64);

  return (
    <div
      onClick={onOpenPopover}
      className={`cursor-pointer select-none rounded-[13px] p-2.5 transition-all ${
        dark
          ? 'border border-white/[0.08] bg-[#1a1a1e] text-[#f4f4f6] shadow-[0_8px_20px_rgba(0,0,0,0.45)] hover:border-white/[0.15]'
          : 'bg-[#141416] text-[#fafafa] shadow-[0_10px_22px_-10px_rgba(0,0,0,0.36),inset_0_1px_0_rgba(255,255,255,0.1)] hover:bg-[#1a1a1e]'
      }`}
    >
      <div className="mb-1.5 flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              pomodoro.running
                ? pomodoro.mode === 'focus'
                  ? 'bg-[#ef4444] shadow-[0_0_6px_rgba(239,68,68,0.8)]'
                  : 'bg-[#52a675]'
                : 'bg-white/30'
            }`}
          />
          <span className="text-[10.5px] text-[#9e9ea8]">
            {pomodoro.mode === 'focus' ? '专注番茄' : '休息中'}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[13.5px] font-semibold tabular-nums tracking-wide">
            {formatMmSs(pomodoro.remainingSec)}
          </span>
          <button
            type="button"
            aria-label={pomodoro.running ? '暂停番茄钟' : '开始番茄钟'}
            onClick={(e) => {
              e.stopPropagation();
              pomodoro.startOrToggle();
            }}
            className="flex h-[20px] w-[20px] items-center justify-center rounded-full bg-white/[0.12] text-white transition-colors hover:bg-white/[0.22]"
          >
            {pomodoro.running ? (
              <Pause size={10} />
            ) : (
              <Play size={10} className="translate-x-[0.5px]" />
            )}
          </button>
        </div>
      </div>

      {/* Rotary tick strip with signal-red center needle */}
      <div className="relative h-[18px] overflow-hidden rounded-[6px] border border-white/[0.07] bg-gradient-to-r from-[#0b0b0d] via-[#24242a] to-[#0b0b0d]">
        <div
          className="absolute inset-y-0 left-0 flex items-center gap-[7px] pl-1 transition-transform duration-500"
          style={{ transform: `translateX(${shiftPx}px)` }}
        >
          {Array.from({ length: 34 }).map((_, i) => (
            <span
              key={i}
              className={`block w-[1.2px] shrink-0 rounded-full ${
                i % 5 === 0 ? 'h-[11px] bg-white/55' : 'h-[6px] bg-white/22'
              }`}
            />
          ))}
        </div>
        <span className="pointer-events-none absolute bottom-[2px] left-1/2 top-[2px] w-[2px] -translate-x-1/2 rounded-full bg-[#ef4444] shadow-[0_0_6px_rgba(239,68,68,0.85)]" />
      </div>
    </div>
  );
}
