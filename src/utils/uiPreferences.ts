// Centralized UI Appearance, Typography, Theme Palette & Reading Preferences
// Persisted in localStorage and applied live via CSS custom properties & data attributes.

import type { UiTheme } from '../../shared/types';
import { loadAutoTranslatePref, saveAutoTranslatePref } from './speechTts';
import {
  DEFAULT_STYLUS_BTN1_TRIGGER,
  DEFAULT_STYLUS_BTN2_TRIGGER,
  syncStylusBoundKeysToNative,
  type StylusShortcutAction,
} from './stylusShortcuts';

export type ThemePref = 'system' | 'zotero-light' | 'dark';
export type ThemePaletteId = 'default' | 'sepia' | 'sage' | 'midnight';
export type AccentColorId = 'indigo' | 'blue' | 'emerald' | 'amber' | 'rose' | 'ink';
export type UiFontId = 'system' | 'serif' | 'kaiti' | 'mono';
export type ReadFontId = 'serif' | 'sans' | 'kaiti' | 'fangsong';
export type UiScaleId = 'compact' | 'normal' | 'large' | 'xlarge';

export interface UiPreferences {
  themePref: ThemePref;
  palette: ThemePaletteId;
  accent: AccentColorId;
  uiFont: UiFontId;
  uiScale: UiScaleId;
  readFont: ReadFontId;
  readFontSize: number; // 14..24 px
  readLineHeight: number; // 1.5..2.2
  pdfDarkInvert: boolean;
  /** 'crisp-mono' = grayscale-first zero-red-fringe invert; 'soft-dim' = dimmed color-preserving dark paper */
  pdfDarkStyle: 'crisp-mono' | 'soft-dim';
  /** MarginNote-style floating study toolbar dock position */
  readerToolbarPosition: 'bottom' | 'top';
  defaultAnnotationStyle: 'highlight' | 'underline';
  autoTranslateForeign: boolean;
  defaultTranslateTarget: 'zh-CN' | 'en' | 'de' | 'fr' | 'ja';
  defaultTtsRate: number; // 0.75 | 1 | 1.25 | 1.5
  ttsContinuous: boolean;
  stylusOnly: boolean;
  stylusBtn1Action: StylusShortcutAction;
  stylusBtn1Trigger: string;
  stylusBtn2Action: StylusShortcutAction;
  stylusBtn2Trigger: string;
}

export const UI_PREFS_STORAGE_KEY = 'studyreader.uiPrefs.v1';

export const DEFAULT_UI_PREFS: UiPreferences = {
  themePref: 'system',
  palette: 'default',
  accent: 'indigo',
  uiFont: 'system',
  uiScale: 'normal',
  readFont: 'serif',
  readFontSize: 17,
  readLineHeight: 1.85,
  pdfDarkInvert: true,
  pdfDarkStyle: 'crisp-mono',
  readerToolbarPosition: 'bottom',
  defaultAnnotationStyle: 'highlight',
  autoTranslateForeign: true,
  defaultTranslateTarget: 'zh-CN',
  defaultTtsRate: 1,
  ttsContinuous: true,
  stylusOnly: true,
  stylusBtn1Action: 'toggle-select-pen',
  stylusBtn1Trigger: DEFAULT_STYLUS_BTN1_TRIGGER,
  stylusBtn2Action: 'toggle-pen-eraser',
  stylusBtn2Trigger: DEFAULT_STYLUS_BTN2_TRIGGER,
};

export interface PalettePreset {
  id: ThemePaletteId;
  name: string;
  desc: string;
  lightBg: string;
  lightCard: string;
  darkBg: string;
  darkCard: string;
}

export const THEME_PALETTES: PalettePreset[] = [
  {
    id: 'default',
    name: '极简雅灰',
    desc: '经典冷灰白 · 哑光炭黑',
    lightBg: '#ededef',
    lightCard: '#ffffff',
    darkBg: '#161618',
    darkCard: '#222226',
  },
  {
    id: 'sepia',
    name: '宣纸暖卷',
    desc: '温润米白 · 暖褐护眼',
    lightBg: '#f4eee2',
    lightCard: '#fbf8f1',
    darkBg: '#1c1815',
    darkCard: '#28231e',
  },
  {
    id: 'sage',
    name: '墨竹护眼',
    desc: '淡雅豆绿 · 墨松深炭',
    lightBg: '#eaf1eb',
    lightCard: '#f6faf6',
    darkBg: '#131a16',
    darkCard: '#1e2822',
  },
  {
    id: 'midnight',
    name: '静谧午夜',
    desc: '冰蓝清灰 · 深海靛蓝',
    lightBg: '#ecf0f7',
    lightCard: '#f8faff',
    darkBg: '#111622',
    darkCard: '#1b2232',
  },
];

export interface AccentPreset {
  id: AccentColorId;
  name: string;
  primary: string;
  secondary: string;
  shadow: string;
}

export const ACCENT_PRESETS: AccentPreset[] = [
  { id: 'indigo', name: '靛青紫', primary: '#7463ff', secondary: '#526dff', shadow: 'rgba(102,95,255,0.44)' },
  { id: 'blue', name: '静谧蓝', primary: '#3b82f6', secondary: '#2563eb', shadow: 'rgba(59,130,246,0.42)' },
  { id: 'emerald', name: '青苔绿', primary: '#3f9c68', secondary: '#2d8659', shadow: 'rgba(63,156,104,0.40)' },
  { id: 'amber', name: '暖琥珀', primary: '#d98a2b', secondary: '#c9741f', shadow: 'rgba(217,138,43,0.40)' },
  { id: 'rose', name: '绯烟红', primary: '#d45b68', secondary: '#be4656', shadow: 'rgba(212,91,104,0.40)' },
  { id: 'ink', name: '极简墨', primary: '#3a3a42', secondary: '#232329', shadow: 'rgba(30,30,36,0.38)' },
];

export const UI_FONT_STACKS: Record<UiFontId, { name: string; stack: string }> = {
  system: {
    name: '现代无衬线（默认）',
    stack:
      '"Segoe UI Variable Text", "Inter", "SF Pro Text", "PingFang SC", "HarmonyOS Sans SC", "Noto Sans SC", sans-serif',
  },
  serif: {
    name: '书卷典藏宋体',
    stack:
      '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "SimSun", Georgia, serif',
  },
  kaiti: {
    name: '清雅楷体',
    stack:
      '"LXGW WenKai", "Kaiti SC", "KaiTi", "STKaiti", "Noto Serif SC", serif',
  },
  mono: {
    name: '等宽极客',
    stack:
      '"JetBrains Mono", "Cascadia Code", "Consolas", "Noto Sans SC", monospace',
  },
};

export const READ_FONT_STACKS: Record<ReadFontId, { name: string; stack: string }> = {
  serif: {
    name: '典藏宋体（推荐精读）',
    stack:
      '"Noto Serif SC", "Source Han Serif SC", "Songti SC", Georgia, "Times New Roman", serif',
  },
  sans: {
    name: '现代无衬线',
    stack:
      '"Segoe UI Variable Text", "PingFang SC", "Noto Sans SC", "Helvetica Neue", sans-serif',
  },
  kaiti: {
    name: '清雅楷体',
    stack:
      '"LXGW WenKai", "Kaiti SC", "KaiTi", "STKaiti", "Noto Serif SC", serif',
  },
  fangsong: {
    name: '传统仿宋',
    stack:
      '"FangSong", "STFangsong", "Noto Serif SC", Georgia, serif',
  },
};

export const UI_SCALE_PX: Record<UiScaleId, { label: string; px: number; rootPct: number }> = {
  compact: { label: '紧凑', px: 12.5, rootPct: 94 },
  normal: { label: '标准', px: 13.5, rootPct: 100 },
  large: { label: '大号', px: 15, rootPct: 108 },
  xlarge: { label: '特大', px: 16.5, rootPct: 116 },
};

export function loadUiPreferences(): UiPreferences {
  let merged: UiPreferences = {
    ...DEFAULT_UI_PREFS,
    autoTranslateForeign: loadAutoTranslatePref(),
  };
  try {
    // Migrate legacy themePref if present
    const legacyTheme = window.localStorage.getItem('studyreader.themePref.v2');
    if (legacyTheme === 'system' || legacyTheme === 'dark' || legacyTheme === 'zotero-light') {
      merged.themePref = legacyTheme;
    }
    const raw = window.localStorage.getItem(UI_PREFS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UiPreferences>;
      merged = {
        ...merged,
        ...parsed,
        readFontSize:
          typeof parsed.readFontSize === 'number'
            ? Math.min(24, Math.max(14, Math.round(parsed.readFontSize)))
            : merged.readFontSize,
        readLineHeight:
          typeof parsed.readLineHeight === 'number'
            ? Math.min(2.2, Math.max(1.5, Math.round(parsed.readLineHeight * 20) / 20))
            : merged.readLineHeight,
      };
    }
  } catch {
    // ignore
  }
  return merged;
}

export function saveUiPreferences(prefs: UiPreferences): void {
  try {
    window.localStorage.setItem(UI_PREFS_STORAGE_KEY, JSON.stringify(prefs));
    window.localStorage.setItem('studyreader.themePref.v2', prefs.themePref);
  } catch {
    // ignore
  }
  saveAutoTranslatePref(prefs.autoTranslateForeign);
}

export function applyUiPreferencesToDom(prefs: UiPreferences, resolvedTheme: UiTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = resolvedTheme;
  root.dataset.palette = prefs.palette;
  root.dataset.accent = prefs.accent;

  const accent = ACCENT_PRESETS.find((a) => a.id === prefs.accent) ?? ACCENT_PRESETS[0];
  const uiFont = UI_FONT_STACKS[prefs.uiFont] ?? UI_FONT_STACKS.system;
  const readFont = READ_FONT_STACKS[prefs.readFont] ?? READ_FONT_STACKS.serif;
  const scale = UI_SCALE_PX[prefs.uiScale] ?? UI_SCALE_PX.normal;

  root.style.setProperty('--sr-accent', accent.primary);
  root.style.setProperty('--sr-accent-2', accent.secondary);
  root.style.setProperty('--sr-accent-shadow', accent.shadow);
  root.style.setProperty('--sr-ui-font', uiFont.stack);
  root.style.setProperty('--sr-read-font', readFont.stack);
  root.style.setProperty('--sr-ui-size', `${scale.px}px`);
  root.style.setProperty('--sr-read-size', `${prefs.readFontSize}px`);
  root.style.setProperty('--sr-read-line-height', String(prefs.readLineHeight));
  // Scale root font-size proportionally so Tailwind rem classes also adapt smoothly
  root.style.fontSize = `${scale.rootPct}%`;
  syncStylusBoundKeysToNative([prefs.stylusBtn1Trigger, prefs.stylusBtn2Trigger]);
}
