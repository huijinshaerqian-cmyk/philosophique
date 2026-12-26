import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Coffee,
  Flame,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Timer,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { PomodoroData, PomodoroSession, PomodoroSettings, UiTheme } from '../../shared/types';
import { api } from '../api/client';

export type PomodoroMode = 'focus' | 'shortBreak' | 'longBreak';

export interface PomodoroContextTarget {
  studySetId?: string;
  studySetName?: string;
  docId?: string;
  docTitle?: string;
  excerptsCount: number;
}

export interface CompletedFocusBanner {
  durationMinutes: number;
  label: string;
  docTitle?: string;
  studySetName?: string;
  excerptsDelta: number;
}

function playGentleChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99]; // C5 - E5 - G5 soft triad
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = ctx.currentTime + i * 0.16;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.12, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.65);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.7);
    });
  } catch {
    // ignore audio context errors
  }
}

export function formatMmSs(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export interface UsePomodoroReturn {
  mode: PomodoroMode;
  running: boolean;
  remainingSec: number;
  totalSec: number;
  label: string;
  setLabel: (val: string) => void;
  settings: PomodoroSettings;
  sessions: PomodoroSession[];
  todayCount: number;
  todayMinutes: number;
  finishedBanner: CompletedFocusBanner | null;
  dismissFinishedBanner: () => void;
  startOrToggle: () => void;
  reset: () => void;
  switchMode: (nextMode: PomodoroMode, autoStart?: boolean) => void;
  startCustomFocus: (minutes: number, customLabel?: string) => void;
  updateFocusMinutes: (minutes: number) => void;
  toggleSound: () => void;
  completeEarly: () => void;
}

export function usePomodoroTimer(target: PomodoroContextTarget): UsePomodoroReturn {
  const [settings, setSettings] = useState<PomodoroSettings>({
    focusMinutes: 25,
    shortBreakMinutes: 5,
    longBreakMinutes: 15,
    soundEnabled: true,
    autoStartBreak: false,
  });
  const [sessions, setSessions] = useState<PomodoroSession[]>([]);
  const [mode, setMode] = useState<PomodoroMode>('focus');
  const [running, setRunning] = useState(false);
  const [totalSec, setTotalSec] = useState(25 * 60);
  const [remainingSec, setRemainingSec] = useState(25 * 60);
  const [label, setLabel] = useState('');
  const [finishedBanner, setFinishedBanner] = useState<CompletedFocusBanner | null>(null);

  const startExcerptsCountRef = useRef<number>(target.excerptsCount);
  const targetRef = useRef(target);
  targetRef.current = target;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const labelRef = useRef(label);
  labelRef.current = label;

  useEffect(() => {
    api
      .getPomodoro()
      .then((data: PomodoroData) => {
        if (data?.settings) {
          setSettings(data.settings);
          setTotalSec(data.settings.focusMinutes * 60);
          setRemainingSec(data.settings.focusMinutes * 60);
        }
        if (Array.isArray(data?.sessions)) setSessions(data.sessions);
      })
      .catch(() => {});
  }, []);

  const recordCompletion = useCallback((finishedMode: PomodoroMode, durationMin: number) => {
    const curTarget = targetRef.current;
    const excerptsDelta = Math.max(0, curTarget.excerptsCount - startExcerptsCountRef.current);
    const activeLabel = labelRef.current.trim() || curTarget.docTitle || curTarget.studySetName || '专注阅读';

    if (settingsRef.current.soundEnabled) {
      playGentleChime();
    }

    const payload = {
      mode: finishedMode === 'focus' ? ('focus' as const) : ('break' as const),
      durationMinutes: Math.max(1, Math.round(durationMin)),
      studySetId: curTarget.studySetId,
      studySetName: curTarget.studySetName,
      docId: curTarget.docId,
      docTitle: curTarget.docTitle,
      label: activeLabel,
      excerptsDelta,
    };

    api
      .recordPomodoroSession(payload)
      .then((saved) => setSessions((prev) => [saved, ...prev]))
      .catch(() => {});

    if (finishedMode === 'focus') {
      setFinishedBanner({
        durationMinutes: Math.max(1, Math.round(durationMin)),
        label: activeLabel,
        docTitle: curTarget.docTitle,
        studySetName: curTarget.studySetName,
        excerptsDelta,
      });
    }
  }, []);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      setRemainingSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          setRunning(false);
          recordCompletion(mode, totalSec / 60);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running, mode, totalSec, recordCompletion]);

  const modeDurationSec = useCallback(
    (m: PomodoroMode, s: PomodoroSettings) => {
      if (m === 'shortBreak') return s.shortBreakMinutes * 60;
      if (m === 'longBreak') return s.longBreakMinutes * 60;
      return s.focusMinutes * 60;
    },
    []
  );

  const switchMode = useCallback(
    (nextMode: PomodoroMode, autoStart = false) => {
      const sec = modeDurationSec(nextMode, settingsRef.current);
      setMode(nextMode);
      setTotalSec(sec);
      setRemainingSec(sec);
      if (nextMode === 'focus') {
        startExcerptsCountRef.current = targetRef.current.excerptsCount;
      }
      setRunning(autoStart);
    },
    [modeDurationSec]
  );

  const startOrToggle = useCallback(() => {
    setFinishedBanner(null);
    setRunning((prev) => {
      if (!prev) {
        if (remainingSec <= 0) {
          const sec = modeDurationSec(mode, settingsRef.current);
          setTotalSec(sec);
          setRemainingSec(sec);
        }
        if (remainingSec === totalSec) {
          startExcerptsCountRef.current = targetRef.current.excerptsCount;
        }
        return true;
      }
      return false;
    });
  }, [mode, remainingSec, totalSec, modeDurationSec]);

  const reset = useCallback(() => {
    setRunning(false);
    const sec = modeDurationSec(mode, settingsRef.current);
    setTotalSec(sec);
    setRemainingSec(sec);
  }, [mode, modeDurationSec]);

  const startCustomFocus = useCallback((minutes: number, customLabel?: string) => {
    const cleanMin = Math.max(1, Math.min(180, Math.round(minutes)));
    setFinishedBanner(null);
    setMode('focus');
    setTotalSec(cleanMin * 60);
    setRemainingSec(cleanMin * 60);
    if (customLabel !== undefined) setLabel(customLabel);
    startExcerptsCountRef.current = targetRef.current.excerptsCount;
    setRunning(true);
  }, []);

  const updateFocusMinutes = useCallback((minutes: number) => {
    const cleanMin = Math.max(1, Math.min(180, Math.round(minutes)));
    setSettings((prev) => ({ ...prev, focusMinutes: cleanMin }));
    setMode('focus');
    setRunning(false);
    setTotalSec(cleanMin * 60);
    setRemainingSec(cleanMin * 60);
    void api.updatePomodoroSettings({ focusMinutes: cleanMin }).catch(() => {});
  }, []);

  const toggleSound = useCallback(() => {
    setSettings((prev) => {
      const next = !prev.soundEnabled;
      void api.updatePomodoroSettings({ soundEnabled: next }).catch(() => {});
      return { ...prev, soundEnabled: next };
    });
  }, []);

  const completeEarly = useCallback(() => {
    const elapsedMin = Math.max(1, Math.round((totalSec - remainingSec) / 60));
    setRunning(false);
    recordCompletion(mode, elapsedMin);
    const sec = modeDurationSec(mode, settingsRef.current);
    setTotalSec(sec);
    setRemainingSec(sec);
  }, [mode, totalSec, remainingSec, recordCompletion, modeDurationSec]);

  const { todayCount, todayMinutes } = useMemo(() => {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const ts = startOfDay.getTime();
    let count = 0;
    let mins = 0;
    for (const s of sessions) {
      if (s.mode === 'focus' && s.completedAt >= ts) {
        count += 1;
        mins += s.durationMinutes;
      }
    }
    return { todayCount: count, todayMinutes: mins };
  }, [sessions]);

  return {
    mode,
    running,
    remainingSec,
    totalSec,
    label,
    setLabel,
    settings,
    sessions,
    todayCount,
    todayMinutes,
    finishedBanner,
    dismissFinishedBanner: () => setFinishedBanner(null),
    startOrToggle,
    reset,
    switchMode,
    startCustomFocus,
    updateFocusMinutes,
    toggleSound,
    completeEarly,
  };
}

const FOCUS_PRESETS = [15, 25, 45, 50];

export function PomodoroPopover({
  pomodoro,
  theme,
  boundTitle,
  onClose,
}: {
  pomodoro: UsePomodoroReturn;
  theme: UiTheme;
  boundTitle: string;
  onClose: () => void;
}) {
  const isDark = theme === 'dark';
  const progress = pomodoro.totalSec > 0 ? 1 - pomodoro.remainingSec / pomodoro.totalSec : 0;
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - Math.max(0, Math.min(1, progress)));

  const ringColor = pomodoro.mode === 'focus' ? '#7463ff' : '#52a675';
  const mutedText = isDark ? 'text-[#8e8e93]' : 'text-[#6e6e73]';

  return (
    <div
      className={`w-[276px] rounded-[16px] border p-3.5 shadow-2xl ${
        isDark
          ? 'updf-glass-sheet-dark border-white/12 text-[#ececf0]'
          : 'updf-glass-sheet-light border-black/10 text-[#1c1c1e]'
      }`}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Top Mode Tabs + Sound + Close */}
      <div className="flex items-center justify-between gap-2">
        <div
          className={`inline-flex h-[26px] items-center rounded-[8px] p-0.5 text-[11px] font-medium ${
            isDark ? 'bg-white/[0.06]' : 'bg-black/[0.05]'
          }`}
        >
          {(
            [
              { id: 'focus', label: '专注' },
              { id: 'shortBreak', label: '短休' },
              { id: 'longBreak', label: '长休' },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => pomodoro.switchMode(m.id, false)}
              className={`h-[22px] rounded-[6px] px-2 transition-colors ${
                pomodoro.mode === m.id
                  ? m.id === 'focus'
                    ? 'updf-ai-btn'
                    : 'bg-emerald-500 text-white'
                  : mutedText
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={pomodoro.toggleSound}
            data-tip={pomodoro.settings.soundEnabled ? '关闭提示音' : '开启提示音'}
            data-tip-pos="top"
            className={`flex h-6 w-6 items-center justify-center rounded-[7px] ${mutedText} hover:bg-black/10 dark:hover:bg-white/10`}
          >
            {pomodoro.settings.soundEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
          </button>
          <button
            type="button"
            onClick={onClose}
            className={`flex h-6 w-6 items-center justify-center rounded-[7px] ${mutedText} hover:bg-black/10 dark:hover:bg-white/10`}
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Circular Countdown */}
      <div className="my-3.5 flex flex-col items-center">
        <div className="relative flex h-[126px] w-[126px] items-center justify-center">
          <svg className="-rotate-90" width="126" height="126" viewBox="0 0 126 126">
            <circle
              cx="63"
              cy="63"
              r={radius}
              fill="none"
              stroke={isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.07)'}
              strokeWidth="5"
            />
            <circle
              cx="63"
              cy="63"
              r={radius}
              fill="none"
              stroke={ringColor}
              strokeWidth="5"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              style={{ transition: 'stroke-dashoffset 0.35s linear' }}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="font-mono text-[26px] font-semibold tracking-tight tabular-nums">
              {formatMmSs(pomodoro.remainingSec)}
            </span>
            <span className={`mt-0.5 text-[10.5px] ${mutedText}`}>
              {pomodoro.mode === 'focus' ? (pomodoro.running ? '深度专注中' : '准备专注') : '轻松休息'}
            </span>
          </div>
        </div>

        {/* Bound document / goal input */}
        <input
          type="text"
          value={pomodoro.label}
          onChange={(e) => pomodoro.setLabel(e.target.value)}
          placeholder={`绑定：${boundTitle}`}
          className={`mt-1 h-[28px] w-full rounded-[8px] border px-2.5 text-center text-[11.5px] outline-none ${
            isDark
              ? 'border-white/[0.08] bg-white/[0.04] text-white placeholder:text-[#7c7c85]'
              : 'border-black/[0.08] bg-white/80 text-[#1c1c1e] placeholder:text-[#8e8e93]'
          }`}
        />
      </div>

      {/* Quick Focus Duration Presets */}
      {pomodoro.mode === 'focus' && (
        <div className="mb-3 flex items-center justify-center gap-1.5">
          {FOCUS_PRESETS.map((m) => {
            const active = Math.round(pomodoro.totalSec / 60) === m;
            return (
              <button
                key={m}
                type="button"
                onClick={() => pomodoro.updateFocusMinutes(m)}
                className={`h-[24px] rounded-full px-2.5 text-[11px] font-medium tabular-nums transition-colors ${
                  active
                    ? isDark
                      ? 'bg-[#7463ff]/25 text-[#d0caff]'
                      : 'bg-[#6d5dfc]/14 text-[#5b4ce8]'
                    : isDark
                      ? 'bg-white/[0.05] text-[#98989f] hover:bg-white/[0.1]'
                      : 'bg-black/[0.05] text-[#555558] hover:bg-black/[0.09]'
                }`}
              >
                {m}m
              </button>
            );
          })}
        </div>
      )}

      {/* Primary Play/Pause + Reset + Finish Early */}
      <div className="flex items-center justify-center gap-2">
        <button
          type="button"
          onClick={pomodoro.reset}
          data-tip="重置"
          data-tip-pos="top"
          className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
            isDark ? 'bg-white/[0.07] hover:bg-white/[0.14]' : 'bg-black/[0.06] hover:bg-black/[0.11]'
          }`}
        >
          <RotateCcw size={14} />
        </button>

        <button
          type="button"
          onClick={pomodoro.startOrToggle}
          className={`inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full text-[13px] font-medium transition-all ${
            pomodoro.mode === 'focus' ? 'updf-ai-btn' : 'bg-emerald-500 text-white hover:bg-emerald-600'
          }`}
        >
          {pomodoro.running ? <Pause size={14} /> : <Play size={14} />}
          <span>{pomodoro.running ? '暂停' : '开始专注'}</span>
        </button>

        {pomodoro.remainingSec < pomodoro.totalSec && (
          <button
            type="button"
            onClick={pomodoro.completeEarly}
            data-tip="提前完成并记录"
            data-tip-pos="top"
            className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
              isDark ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30' : 'bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25'
            }`}
          >
            <Check size={14} />
          </button>
        )}
      </div>

      {/* Today's Stats Footer */}
      <div
        className={`mt-3 flex items-center justify-between border-t pt-2.5 text-[11px] ${
          isDark ? 'border-white/[0.07] text-[#98989f]' : 'border-black/[0.06] text-[#6e6e73]'
        }`}
      >
        <span className="inline-flex items-center gap-1">
          <Flame size={12} className="text-amber-500" />
          今日 {pomodoro.todayCount} 轮 · {pomodoro.todayMinutes} 分钟
        </span>
        <span className="inline-flex items-center gap-1 opacity-75">
          <Timer size={11.5} />
          全端同步
        </span>
      </div>
    </div>
  );
}

export function PomodoroFinishToast({
  banner,
  theme,
  onStartBreak,
  onAskAiRecap,
  onDismiss,
}: {
  banner: CompletedFocusBanner;
  theme: UiTheme;
  onStartBreak: () => void;
  onAskAiRecap: () => void;
  onDismiss: () => void;
}) {
  const isDark = theme === 'dark';
  return (
    <div
      className={`fixed bottom-5 right-5 z-[95] w-[320px] rounded-[16px] border p-4 shadow-2xl ${
        isDark
          ? 'updf-glass-sheet-dark border-white/14 text-[#f2f2f7]'
          : 'updf-glass-sheet-light border-black/10 text-[#1c1c1e]'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-500">
            <Check size={15} />
          </span>
          <div>
            <div className="text-[13px] font-semibold">
              完成一轮专注 · {banner.durationMinutes} 分钟
            </div>
            <div className={`text-[11px] ${isDark ? 'text-[#8e8e93]' : 'text-[#6e6e73]'}`}>
              {banner.label}
              {banner.excerptsDelta > 0 ? ` · 新增 ${banner.excerptsDelta} 条批注` : ''}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="rounded-full p-1 opacity-55 hover:opacity-100"
        >
          <X size={13} />
        </button>
      </div>

      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={onAskAiRecap}
          className="updf-ai-btn inline-flex h-[30px] flex-1 items-center justify-center gap-1.5 rounded-[9px] text-[11.5px] font-medium"
        >
          <Sparkles size={12.5} />
          <span>AI 总结并制卡</span>
        </button>
        <button
          type="button"
          onClick={onStartBreak}
          className={`inline-flex h-[30px] items-center gap-1 rounded-[9px] px-3 text-[11.5px] font-medium transition-colors ${
            isDark ? 'bg-white/[0.09] hover:bg-white/[0.15]' : 'bg-black/[0.06] hover:bg-black/[0.11]'
          }`}
        >
          <Coffee size={12} />
          <span>休息 5m</span>
        </button>
      </div>
    </div>
  );
}
