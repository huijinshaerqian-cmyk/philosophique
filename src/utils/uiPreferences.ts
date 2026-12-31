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
  accent: 'ink',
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
    name: '瑞士纯白',
    desc: '纯白画廊 · 曜石暗室',
    lightBg: '#ffffff',
    lightCard: '#ffffff',
    darkBg: '#0c0c0e',
    darkCard: '#161619',
  },
  {
    id: 'sepia',
    name: '美术馆暖白',
    desc: '石灰暖白 · 暖炭护眼',
    lightBg: '#f7f6f2',
    lightCard: '#fcfbf8',
    darkBg: '#161412',
    darkCard: '#221f1b',
  },
  {
    id: 'sage',
    name: '雾松冷青',
    desc: '淡雅雾绿 · 墨松深炭',
    lightBg: '#f2f5f3',
    lightCard: '#f9fbfa',
    darkBg: '#111714',
    darkCard: '#1b241f',
  },
  {
    id: 'midnight',
    name: '静谧午夜',
    desc: '冰蓝清灰 · 深海曜石',
    lightBg: '#f4f6fa',
    lightCard: '#fafcff',
    darkBg: '#0d111a',
    darkCard: '#171d2b',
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
  { id: 'ink', name: '极简曜石（默认）', primary: '#111114', secondary: '#26262c', shadow: 'rgba(17,17,20,0.26)' },
  { id: 'blue', name: '静谧蓝', primary: '#3b82f6', secondary: '#2563eb', shadow: 'rgba(59,130,246,0.34)' },
  { id: 'emerald', name: '青苔绿', primary: '#2d7a56', secondary: '#236345', shadow: 'rgba(45,122,86,0.32)' },
  { id: 'amber', name: '暖琥珀', primary: '#c77c22', secondary: '#a86416', shadow: 'rgba(199,124,34,0.32)' },
  { id: 'rose', name: '印泥朱红', primary: '#b84a39', secondary: '#963829', shadow: 'rgba(184,74,57,0.32)' },
  { id: 'indigo', name: '靛青紫', primary: '#6355e6', secondary: '#4d46d6', shadow: 'rgba(99,85,230,0.32)' },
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
    // One-time migration from legacy v1.0.x purple indigo default to crisp obsidian ink
    if (!window.localStorage.getItem('studyreader.uiMicroDefault.v1')) {
      if (merged.accent === 'indigo') {
        merged.accent = 'ink';
      }
      window.localStorage.setItem('studyreader.uiMicroDefault.v1', '1');
      window.localStorage.setItem(UI_PREFS_STORAGE_KEY, JSON.stringify(merged));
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

  const isInkDark = accent.id === 'ink' && resolvedTheme === 'dark';
  root.style.setProperty('--sr-accent', isInkDark ? '#f4f4f6' : accent.primary);
  root.style.setProperty('--sr-accent-2', isInkDark ? '#e4e4e8' : accent.secondary);
  root.style.setProperty('--sr-accent-fg', isInkDark ? '#0c0c0e' : '#ffffff');
  root.style.setProperty('--sr-accent-shadow', isInkDark ? 'rgba(0,0,0,0.45)' : accent.shadow);
  root.style.setProperty('--sr-ui-font', uiFont.stack);
  root.style.setProperty('--sr-read-font', readFont.stack);
  root.style.setProperty('--sr-ui-size', `${scale.px}px`);
  root.style.setProperty('--sr-read-size', `${prefs.readFontSize}px`);
  root.style.setProperty('--sr-read-line-height', String(prefs.readLineHeight));
  // Scale root font-size proportionally so Tailwind rem classes also adapt smoothly
  root.style.fontSize = `${scale.rootPct}%`;
  syncStylusBoundKeysToNative([prefs.stylusBtn1Trigger, prefs.stylusBtn2Trigger]);
}
