export type StylusShortcutAction =
  | 'none'
  | 'toggle-select-pen'
  | 'toggle-pen-eraser'
  | 'toggle-prev-tool'
  | 'tool-select'
  | 'tool-pen'
  | 'tool-highlighter'
  | 'tool-eraser'
  | 'tool-crop'
  | 'undo-stroke'
  | 'toggle-clean-read'
  | 'toggle-toc'
  | 'prev-page'
  | 'next-page';

export interface StylusButtonEventDetail {
  kind: 'key' | 'button';
  code: number;
  label?: string;
}

export const STYLUS_ACTION_OPTIONS: Array<{
  id: StylusShortcutAction;
  label: string;
  desc: string;
}> = [
  { id: 'toggle-select-pen', label: '切换「选择 ↔ 画笔」', desc: '阅读划选与批注书写一键互换' },
  { id: 'toggle-pen-eraser', label: '切换「画笔 ↔ 橡皮」', desc: '书写时快速擦除错笔' },
  { id: 'toggle-prev-tool', label: '切换「当前 ↔ 上一工具」', desc: '在最近使用的两个工具间跳转' },
  { id: 'tool-select', label: '切换到「选择文字」', desc: '长按/拖选摘录' },
  { id: 'tool-pen', label: '切换到「画笔」', desc: '压感手写批注' },
  { id: 'tool-highlighter', label: '切换到「荧光笔」', desc: '半透明重点涂抹' },
  { id: 'tool-eraser', label: '切换到「橡皮」', desc: '擦除笔迹' },
  { id: 'tool-crop', label: '切换到「框选截图」', desc: 'OCR 与公式摘录' },
  { id: 'undo-stroke', label: '撤销上一笔', desc: '回退当前页最后一笔手写' },
  { id: 'toggle-clean-read', label: '切换纯净阅读', desc: '隐藏或恢复界面栏位' },
  { id: 'toggle-toc', label: '打开 / 收起目录', desc: '快速跳转章节' },
  { id: 'prev-page', label: '上一页', desc: '向前翻页' },
  { id: 'next-page', label: '下一页', desc: '向后翻页' },
  { id: 'none', label: '无动作', desc: '停用该快捷键' },
];

export const DEFAULT_STYLUS_BTN1_TRIGGER = 'auto-primary';
export const DEFAULT_STYLUS_BTN2_TRIGGER = 'auto-secondary';

export function formatStylusTrigger(trigger: string): string {
  if (!trigger || trigger === 'auto-primary') {
    return '默认主侧键（310 / PRIMARY）';
  }
  if (trigger === 'auto-secondary') {
    return '默认副侧键（311 / 312 / SECONDARY）';
  }
  const [kind, rawCode, ...rest] = trigger.split(':');
  const label = rest.join(':');
  if (kind === 'key') {
    return label ? `${label} (${rawCode})` : `按键 ${rawCode}`;
  }
  if (kind === 'button') {
    return label ? `${label} (${rawCode})` : `笔键位 ${rawCode}`;
  }
  return trigger;
}

export function encodeStylusTrigger(detail: StylusButtonEventDetail): string {
  return `${detail.kind}:${detail.code}:${detail.label ?? ''}`;
}

export function matchesStylusTrigger(trigger: string, detail: StylusButtonEventDetail): boolean {
  if (!trigger || trigger === 'auto-primary') {
    return (
      (detail.kind === 'key' && detail.code === 310) ||
      (detail.kind === 'button' && (detail.code === 32 || detail.code === 2))
    );
  }
  if (trigger === 'auto-secondary') {
    return (
      (detail.kind === 'key' && (detail.code === 311 || detail.code === 312 || detail.code === 313)) ||
      (detail.kind === 'button' && (detail.code === 64 || detail.code === 4))
    );
  }
  const [kind, rawCode] = trigger.split(':');
  return kind === detail.kind && Number(rawCode) === detail.code;
}

export function extractBoundKeyCodesCsv(triggers: string[]): string {
  const codes = new Set<number>();
  for (const t of triggers) {
    if (!t || t === 'auto-primary') {
      codes.add(310);
      continue;
    }
    if (t === 'auto-secondary') {
      codes.add(311);
      codes.add(312);
      codes.add(313);
      continue;
    }
    const [kind, rawCode] = t.split(':');
    const n = Number(rawCode);
    if (kind === 'key' && Number.isFinite(n) && n > 0) {
      codes.add(n);
    }
  }
  return Array.from(codes).join(',');
}

export function syncStylusBoundKeysToNative(triggers: string[]): void {
  try {
    const win = window as unknown as {
      SrNativeUI?: {
        setStylusBoundKeys?: (csv: string) => void;
      };
    };
    win.SrNativeUI?.setStylusBoundKeys?.(extractBoundKeyCodesCsv(triggers));
  } catch {
    // Web / desktop environments ignore native bridge calls
  }
}

export function setNativeStylusLearnMode(enabled: boolean): void {
  try {
    const win = window as unknown as {
      SrNativeUI?: {
        setStylusLearnMode?: (enabled: boolean) => void;
      };
    };
    win.SrNativeUI?.setStylusLearnMode?.(enabled);
  } catch {
    // Web / desktop environments ignore native bridge calls
  }
}
