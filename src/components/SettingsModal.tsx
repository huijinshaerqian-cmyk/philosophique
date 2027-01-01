import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  CheckCheck,
  Cloud,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  FolderOpen,
  Globe,
  Info,
  LoaderCircle,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Sun,
  Type,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  AiSettings,
  GoogleDriveSettings,
  SyncResult,
  UiTheme,
  WebDavSyncSettings,
} from '../../shared/types';
import { api } from '../api/client';
import {
  APP_VERSION,
  GITHUB_RELEASES_PAGE,
  checkForAppUpdate,
  installCachedAndroidApk,
  isAndroidSelfUpdateAvailable,
  startAndroidApkUpdate,
  type AppUpdateProgress,
  type UpdateCheckResult,
} from '../utils/appUpdater';
import { isStandaloneMobileRuntime } from '../platform/mobileApiAdapter';
import {
  getAndroidWidgetPrefs,
  isAndroidNativeApp,
  updateAndroidWidgetStyle,
  type WidgetThemeMode,
} from '../platform/androidWidgets';
import {
  DEFAULT_STYLUS_BTN1_TRIGGER,
  DEFAULT_STYLUS_BTN2_TRIGGER,
  STYLUS_ACTION_OPTIONS,
  encodeStylusTrigger,
  formatStylusTrigger,
  setNativeStylusLearnMode,
  type StylusButtonEventDetail,
  type StylusShortcutAction,
} from '../utils/stylusShortcuts';
import { pickNativeDirectory } from '../utils/folderImport';
import {
  ACCENT_PRESETS,
  DEFAULT_UI_PREFS,
  READ_FONT_STACKS,
  THEME_PALETTES,
  UI_FONT_STACKS,
  UI_SCALE_PX,
  type ReadFontId,
  type ThemePref,
  type UiFontId,
  type UiPreferences,
  type UiScaleId,
} from '../utils/uiPreferences';

export interface ServerInfo {
  port: number;
  lanUrls: string[];
  dataDir: string;
}

export interface SettingsModalProps {
  /** Optional: controlled open state. If omitted, the modal is kept mounted and opening is driven via `initialSection`/`open`. */
  open?: boolean;
  theme: UiTheme;
  initialSection?: SettingsSection;
  uiPrefs?: UiPreferences;
  onUpdateUiPrefs?: (patch: Partial<UiPreferences>) => void;
  onResetUiPrefs?: () => void;
  pomodoroFocusMinutes?: number;
  pomodoroSoundEnabled?: boolean;
  onChangePomodoroFocus?: (minutes: number) => void;
  onTogglePomodoroSound?: () => void;
  onClose: () => void;
  onAiSettingsSaved?: (settings: AiSettings) => void;
  onSyncCompleted?: (result: SyncResult) => void;
  /** Optional: receive the latest server info fetched by the modal (so App does not have to re-fetch) */
  onServerInfo?: (info: ServerInfo) => void;
  onNotify?: (message: string) => void;
}

export type SettingsSection = 'appearance' | 'reading' | 'gdrive' | 'sync' | 'ai' | 'lan' | 'update';

interface AiPreset {
  id: string;
  label: string;
  hint: string;
  apply: () => Partial<AiSettings>;
}

const AI_PRESETS: AiPreset[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek Flash（推荐）',
    hint: 'api.deepseek.com · deepseek-flash（支持思考+识图OCR）',
    apply: () => ({
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-flash',
      visionModel: 'deepseek-flash',
    }),
  },
  {
    id: 'deepseek-pro',
    label: 'DeepSeek V4 Pro（深度推理）',
    hint: 'api.deepseek.com · deepseek-v4-pro（纯文本强推演）',
    apply: () => ({
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-v4-pro',
      visionModel: 'deepseek-flash',
    }),
  },
  {
    id: 'qwen',
    label: '本机 Qwen3.5-9B (:8080)',
    hint: '127.0.0.1:8080/v1 · qwen3.5-9b-uncensored（零费用）',
    apply: () => ({
      baseUrl: 'http://127.0.0.1:8080/v1',
      apiKey: 'local-qwen',
      model: 'qwen3.5-9b-uncensored',
      visionModel: 'qwen3.5-9b-uncensored',
    }),
  },
  {
    id: 'ollama',
    label: '本机 Ollama :11434',
    hint: '127.0.0.1:11434/v1 · qwen2.5vl',
    apply: () => ({
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: 'ollama',
      model: 'qwen2.5:7b',
      visionModel: 'qwen2.5vl:7b',
    }),
  },
];

const EMPTY_SETTINGS: AiSettings = {
  baseUrl: '',
  apiKey: '',
  model: '',
  visionModel: '',
};

export default function SettingsModal({
  open = true,
  theme,
  initialSection = 'appearance',
  uiPrefs = DEFAULT_UI_PREFS,
  onUpdateUiPrefs,
  onResetUiPrefs,
  pomodoroFocusMinutes = 25,
  pomodoroSoundEnabled = true,
  onChangePomodoroFocus,
  onTogglePomodoroSound,
  onClose,
  onAiSettingsSaved,
  onSyncCompleted,
  onServerInfo,
  onNotify,
}: SettingsModalProps) {
  const dark = theme === 'dark';
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [widgetOpacity, setWidgetOpacity] = useState<number>(76);
  const [widgetThemeMode, setWidgetThemeMode] = useState<WidgetThemeMode>('auto');

  useEffect(() => {
    if (!open || !isAndroidNativeApp()) return;
    void getAndroidWidgetPrefs().then((p) => {
      setWidgetOpacity(p.opacity);
      setWidgetThemeMode(p.themeMode);
    });
  }, [open]);

  // Stable refs for parent callbacks so inline props in App.tsx never re-trigger modal-open effects
  const onServerInfoRef = useRef(onServerInfo);
  onServerInfoRef.current = onServerInfo;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  // --- Jianguoyun WebDAV sync settings ---
  const [syncForm, setSyncForm] = useState<WebDavSyncSettings>({
    enabled: false,
    url: 'https://dav.jianguoyun.com/dav/',
    username: '',
    password: '',
    remotePath: '/StudyReader',
    syncPdfs: true,
    autoSync: true,
  });
  const [showSyncPwd, setShowSyncPwd] = useState(false);
  const [syncTesting, setSyncTesting] = useState(false);
  const [syncSaving, setSyncSaving] = useState(false);
  const [syncRunning, setSyncRunning] = useState(false);
  const [syncMsg, setSyncMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // --- Google Drive OAuth2 & sync settings ---
  const [gdForm, setGdForm] = useState<GoogleDriveSettings & { redirectUri?: string }>({
    enabled: false,
    clientId: '',
    clientSecret: '',
    connected: false,
    syncFolderName: 'StudyReader',
    syncPdfs: true,
    autoSync: true,
    redirectUri: 'http://localhost:3456/api/gdrive/callback',
  });
  const [showGdSecret, setShowGdSecret] = useState(false);
  const [gdSaving, setGdSaving] = useState(false);
  const [gdSyncing, setGdSyncing] = useState(false);
  const [gdAuthBusy, setGdAuthBusy] = useState(false);
  const [gdMsg, setGdMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const gdJsonInputRef = useRef<HTMLInputElement | null>(null);

  const loadGdSettings = useCallback(() => {
    api
      .getGoogleDriveSettings()
      .then((s) => setGdForm(s))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!open) return;
    setSection(initialSection);
    api
      .getSyncSettings()
      .then((s) => setSyncForm(s))
      .catch(() => {});
    loadGdSettings();
  }, [open, initialSection, loadGdSettings]);

  // Listen for Google OAuth popup completion postMessage
  useEffect(() => {
    if (!open) return;
    const onMsg = (ev: MessageEvent) => {
      if (ev.data && ev.data.type === 'studyreader-gdrive-connected') {
        loadGdSettings();
        setGdMsg({ kind: 'ok', text: 'Google Drive 授权绑定成功！' });
        onNotifyRef.current?.('Google Drive 已成功绑定');
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [open, loadGdSettings]);

  const handleSaveGd = async () => {
    setGdSaving(true);
    setGdMsg(null);
    try {
      const saved = await api.saveGoogleDriveSettings({
        clientId: gdForm.clientId,
        clientSecret: gdForm.clientSecret,
        localSyncPath: gdForm.localSyncPath ?? '',
        syncFolderName: gdForm.syncFolderName,
        syncPdfs: gdForm.syncPdfs,
        autoSync: gdForm.autoSync,
        enabled: gdForm.enabled,
      });
      setGdForm(saved);
      setGdMsg({ kind: 'ok', text: 'Google Drive 配置已保存' });
      onNotify?.('Google Drive 配置已保存');
    } catch (err) {
      setGdMsg({ kind: 'err', text: err instanceof Error ? err.message : '保存失败' });
    } finally {
      setGdSaving(false);
    }
  };

  const handleImportGdJsonFile = async (file: File) => {
    try {
      const text = await file.text();
      const raw = JSON.parse(text) as Record<string, unknown>;
      const obj = (raw.installed || raw.web || raw) as Record<string, unknown>;
      const clientId = String(obj.client_id || obj.clientId || '').trim();
      const clientSecret = String(obj.client_secret || obj.clientSecret || '').trim();
      const syncFolderName = String(obj.syncFolderName || gdForm.syncFolderName || 'StudyReader').trim();
      if (!clientId || !clientSecret) {
        setGdMsg({ kind: 'err', text: '未在该 JSON 中找到 client_id 和 client_secret，请确认是 Google Cloud 下载的 OAuth 凭据文件。' });
        return;
      }
      const saved = await api.saveGoogleDriveSettings({
        clientId,
        clientSecret,
        syncFolderName,
        syncPdfs: gdForm.syncPdfs,
        autoSync: gdForm.autoSync,
      });
      setGdForm((prev) => ({ ...prev, ...saved }));
      setGdMsg({ kind: 'ok', text: '已自动填入 Client ID 与 Client Secret！现在点击「授权登录 Google Drive」即可完成绑定。' });
      onNotifyRef.current?.('已导入 Google Drive 凭据');
    } catch {
      setGdMsg({ kind: 'err', text: '无法解析该 JSON 文件，请检查文件格式。' });
    }
  };

  const handleCopyGdBundle = async () => {
    if (!gdForm.clientId.trim() || !gdForm.clientSecret.trim()) {
      setGdMsg({ kind: 'err', text: '请先填写 Client ID 与 Client Secret 再复制配置码。' });
      return;
    }
    const bundle = JSON.stringify({
      clientId: gdForm.clientId.trim(),
      clientSecret: gdForm.clientSecret.trim(),
      syncFolderName: gdForm.syncFolderName || 'StudyReader',
    });
    await handleCopy(bundle);
    setGdMsg({ kind: 'ok', text: '已复制配置码，可在另一台设备点「粘贴配置码」一键填入。' });
  };

  const handlePasteGdBundle = async () => {
    try {
      let text = '';
      if (navigator.clipboard?.readText) {
        text = await navigator.clipboard.readText();
      }
      if (!text.trim()) {
        const manual = window.prompt('请粘贴配置码或 Google JSON 内容：') ?? '';
        text = manual;
      }
      if (!text.trim()) return;
      const raw = JSON.parse(text) as Record<string, unknown>;
      const obj = (raw.installed || raw.web || raw) as Record<string, unknown>;
      const clientId = String(obj.client_id || obj.clientId || '').trim();
      const clientSecret = String(obj.client_secret || obj.clientSecret || '').trim();
      if (!clientId || !clientSecret) {
        setGdMsg({ kind: 'err', text: '剪贴板内容中未包含有效的 Client ID 与 Client Secret。' });
        return;
      }
      const saved = await api.saveGoogleDriveSettings({
        clientId,
        clientSecret,
        syncFolderName: String(obj.syncFolderName || gdForm.syncFolderName || 'StudyReader').trim(),
        syncPdfs: gdForm.syncPdfs,
        autoSync: gdForm.autoSync,
      });
      setGdForm((prev) => ({ ...prev, ...saved }));
      setGdMsg({ kind: 'ok', text: '已粘贴并保存凭据！请点击「授权登录 Google Drive」完成绑定。' });
      onNotifyRef.current?.('已导入 Google Drive 配置码');
    } catch {
      setGdMsg({ kind: 'err', text: '粘贴失败：请确认剪贴板里是有效的配置码或 Google JSON。' });
    }
  };

  const handleAuthorizeGd = async () => {
    setGdAuthBusy(true);
    setGdMsg(null);
    try {
      await api.saveGoogleDriveSettings({
        clientId: gdForm.clientId,
        clientSecret: gdForm.clientSecret,
        syncFolderName: gdForm.syncFolderName,
        syncPdfs: gdForm.syncPdfs,
        autoSync: gdForm.autoSync,
      });

      // Android native loopback OAuth flow (opens system Chrome, catches localhost callback automatically)
      if (isStandaloneMobileRuntime()) {
        setGdMsg({
          kind: 'ok',
          text: '正在打开系统浏览器进行 Google 授权，同意后会自动切回 philosophique…',
        });
        const connected = await api.authorizeGoogleDriveNative();
        setGdForm((prev) => ({ ...prev, ...connected }));
        setGdMsg({
          kind: 'ok',
          text: `Google Drive 绑定成功${connected.email ? `（${connected.email}）` : ''}！现在可点击「立即双向同步」或在「云盘」页浏览书籍。`,
        });
        onNotifyRef.current?.('Google Drive 已成功绑定');
        return;
      }

      const { url } = await api.getGoogleDriveAuthUrl();
      window.open(url, '_blank', 'width=560,height=700');
      setGdMsg({
        kind: 'ok',
        text: '已打开 Google 授权页面，登录同意后将自动完成绑定…',
      });
      // Poll briefly so external-browser OAuth (Electron shell.openExternal) updates automatically
      let ticks = 0;
      const poll = window.setInterval(() => {
        ticks += 1;
        if (ticks > 45) {
          window.clearInterval(poll);
          return;
        }
        api
          .getGoogleDriveSettings()
          .then((fresh) => {
            if (fresh.connected) {
              window.clearInterval(poll);
              setGdForm(fresh);
              setGdMsg({
                kind: 'ok',
                text: `Google Drive 绑定成功${fresh.email ? `（${fresh.email}）` : ''}！`,
              });
              onNotifyRef.current?.('Google Drive 已成功绑定');
            }
          })
          .catch(() => {});
      }, 2000);
    } catch (err) {
      setGdMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Google 授权失败' });
    } finally {
      setGdAuthBusy(false);
    }
  };

  const handleDisconnectGd = async () => {
    try {
      const next = await api.disconnectGoogleDrive();
      setGdForm((prev) => ({ ...prev, ...next }));
      setGdMsg({ kind: 'ok', text: '已断开 Google Drive 绑定' });
    } catch (err) {
      setGdMsg({ kind: 'err', text: err instanceof Error ? err.message : '断开失败' });
    }
  };

  const handleSyncGdNow = async () => {
    setGdSyncing(true);
    setGdMsg(null);
    try {
      const res = await api.syncGoogleDriveNow();
      setGdForm((prev) => ({
        ...prev,
        lastSyncedAt: res.syncedAt,
        lastSyncSummary: res.summary,
      }));
      setGdMsg({ kind: 'ok', text: res.summary });
      onSyncCompleted?.(res);
    } catch (err) {
      setGdMsg({ kind: 'err', text: err instanceof Error ? err.message : '同步失败' });
    } finally {
      setGdSyncing(false);
    }
  };

  const handleSaveSync = async () => {
    setSyncSaving(true);
    setSyncMsg(null);
    try {
      const saved = await api.saveSyncSettings({ ...syncForm, enabled: true });
      setSyncForm(saved);
      setSyncMsg({ kind: 'ok', text: '坚果云配置已保存' });
      onNotify?.('坚果云同步配置已保存');
    } catch (err) {
      setSyncMsg({ kind: 'err', text: err instanceof Error ? err.message : '保存失败' });
    } finally {
      setSyncSaving(false);
    }
  };

  const handleTestSync = async () => {
    setSyncTesting(true);
    setSyncMsg(null);
    try {
      const res = await api.testSync(syncForm);
      setSyncMsg({ kind: 'ok', text: res.message });
    } catch (err) {
      setSyncMsg({ kind: 'err', text: err instanceof Error ? err.message : '连接验证失败' });
    } finally {
      setSyncTesting(false);
    }
  };

  const handleSyncNow = async () => {
    setSyncRunning(true);
    setSyncMsg(null);
    try {
      await api.saveSyncSettings({ ...syncForm, enabled: true });
      const res = await api.syncNow();
      setSyncForm((prev) => ({
        ...prev,
        enabled: true,
        lastSyncedAt: res.syncedAt,
        lastSyncSummary: res.summary,
      }));
      setSyncMsg({ kind: 'ok', text: res.summary });
      onSyncCompleted?.(res);
    } catch (err) {
      setSyncMsg({ kind: 'err', text: err instanceof Error ? err.message : '同步失败' });
    } finally {
      setSyncRunning(false);
    }
  };

  // --- AI settings ---
  const [form, setForm] = useState<AiSettings>(EMPTY_SETTINGS);

  // --- GitHub Release In-App Update Check ---
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [winUpdating, setWinUpdating] = useState(false);
  const [winUpdateProgress, setWinUpdateProgress] = useState<AppUpdateProgress | null>(null);
  const [apkNeedsPermission, setApkNeedsPermission] = useState(false);
  const [apkNotice, setApkNotice] = useState<string | null>(null);

  const canSelfUpdateAndroid = isAndroidSelfUpdateAvailable();

  const startAndroidSelfUpdate = async (url: string, version: string) => {
    if (!canSelfUpdateAndroid || winUpdating) return;
    setWinUpdating(true);
    setUpdateError(null);
    setApkNotice(null);
    setApkNeedsPermission(false);
    setWinUpdateProgress({ stage: 'downloading', pct: 0, received: 0, total: 0 });
    try {
      const res = await startAndroidApkUpdate(url, version, (prog) => {
        setWinUpdateProgress(prog);
      });
      if (res.status === 'needs_permission') {
        setApkNeedsPermission(true);
        setApkNotice(res.message || '请在系统设置中允许安装未知应用，返回后再点一次安装。');
      } else {
        setApkNotice('已唤起系统安装器，直接覆盖安装即可保留全部数据。');
      }
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : String(err));
      setWinUpdateProgress(null);
    } finally {
      setWinUpdating(false);
    }
  };

  const retryInstallCachedApk = async () => {
    if (!canSelfUpdateAndroid || winUpdating) return;
    setWinUpdating(true);
    setUpdateError(null);
    try {
      const res = await installCachedAndroidApk((prog) => setWinUpdateProgress(prog));
      if (res.status === 'needs_permission') {
        setApkNeedsPermission(true);
        setApkNotice(res.message || '请先开启「允许安装未知应用」。');
      } else {
        setApkNeedsPermission(false);
        setApkNotice('已唤起系统安装器。');
      }
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : String(err));
    } finally {
      setWinUpdating(false);
    }
  };

  const electronApi =
    typeof window !== 'undefined'
      ? (window as unknown as {
          __STUDYREADER_ELECTRON_API__?: {
            installWindowsUpdate?: (payload: { url: string; version: string }) => Promise<{ ok: boolean }>;
            onUpdateProgress?: (cb: (data: { stage: 'downloading' | 'installing'; pct: number; received: number; total: number }) => void) => () => void;
          };
        }).__STUDYREADER_ELECTRON_API__
      : undefined;
  const canSelfUpdateWindows = Boolean(electronApi?.installWindowsUpdate);

  useEffect(() => {
    if (!electronApi?.onUpdateProgress) return;
    return electronApi.onUpdateProgress((prog) => {
      setWinUpdateProgress(prog);
    });
  }, [electronApi]);

  const startWindowsSelfUpdate = async (url: string, version: string) => {
    if (!electronApi?.installWindowsUpdate || winUpdating) return;
    setWinUpdating(true);
    setUpdateError(null);
    setWinUpdateProgress({ stage: 'downloading', pct: 0, received: 0, total: 0 });
    try {
      await electronApi.installWindowsUpdate({ url, version });
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : String(err));
      setWinUpdating(false);
      setWinUpdateProgress(null);
    }
  };

  const runUpdateCheck = useCallback(async () => {
    setUpdateChecking(true);
    setUpdateError(null);
    try {
      const res = await checkForAppUpdate();
      setUpdateResult(res);
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : '检查更新失败，请检查网络');
    } finally {
      setUpdateChecking(false);
    }
  }, []);
  const [loadingAi, setLoadingAi] = useState(false);
  const [savingAi, setSavingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [showApiKey, setShowApiKey] = useState(false);
  const [activePreset, setActivePreset] = useState<string | null>(null);
  const [learningStylusSlot, setLearningStylusSlot] = useState<1 | 2 | null>(null);
  const [stylusLearnHint, setStylusLearnHint] = useState<string | null>(null);

  // Listen for hardware vivo Pencil button press while learning slot 1 or 2
  useEffect(() => {
    if (!learningStylusSlot) {
      setNativeStylusLearnMode(false);
      return;
    }
    setNativeStylusLearnMode(true);
    setStylusLearnHint(`正在监听快捷键 ${learningStylusSlot}，请按下你的 vivo 笔按键…`);

    const finishBind = (detail: StylusButtonEventDetail) => {
      const encoded = encodeStylusTrigger(detail);
      if (learningStylusSlot === 1) {
        onUpdateUiPrefs?.({ stylusBtn1Trigger: encoded });
      } else {
        onUpdateUiPrefs?.({ stylusBtn2Trigger: encoded });
      }
      setStylusLearnHint(`已绑定快捷键 ${learningStylusSlot}：${formatStylusTrigger(encoded)}`);
      setLearningStylusSlot(null);
      setNativeStylusLearnMode(false);
    };

    const onNative = (ev: Event) => {
      const detail = (ev as CustomEvent<StylusButtonEventDetail>).detail;
      if (detail) finishBind(detail);
    };
    const onPointer = (e: PointerEvent) => {
      if (e.pointerType !== 'pen') return;
      if (e.button === 2 || (e.buttons & 2)) {
        e.preventDefault();
        finishBind({ kind: 'button', code: 2, label: 'BUTTON_SECONDARY' });
      } else if (e.button === 5 || (e.buttons & 32)) {
        e.preventDefault();
        finishBind({ kind: 'button', code: 32, label: 'BUTTON_STYLUS_PRIMARY' });
      } else if (e.buttons & 64) {
        e.preventDefault();
        finishBind({ kind: 'button', code: 64, label: 'BUTTON_STYLUS_SECONDARY' });
      }
    };
    window.addEventListener('sr:stylus-button', onNative);
    window.addEventListener('pointerdown', onPointer, true);
    return () => {
      setNativeStylusLearnMode(false);
      window.removeEventListener('sr:stylus-button', onNative);
      window.removeEventListener('pointerdown', onPointer, true);
    };
  }, [learningStylusSlot, onUpdateUiPrefs]);

  // --- Local Qwen3.5-9B engine ---
  const [localStatus, setLocalStatus] = useState<{
    running: boolean;
    endpoint: string;
    modelAlias: string;
    managedByApp: boolean;
    available: boolean;
    source: string;
  } | null>(null);
  const [localBusy, setLocalBusy] = useState(false);

  // --- LAN / server info ---
  const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  useEffect(() => {
    if (open) setSection(initialSection);
  }, [open, initialSection]);

  // Load AI settings
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoadingAi(true);
    setAiError(null);
    api
      .getAiSettings()
      .then((s) => {
        if (cancelled) return;
        const loaded: AiSettings = {
          baseUrl: s?.baseUrl ?? '',
          apiKey: s?.apiKey ?? '',
          model: s?.model ?? '',
          visionModel: s?.visionModel ?? '',
        };
        setForm(loaded);
        const normUrl = loaded.baseUrl.replace(/\/+$/, '').toLowerCase();
        const matched = AI_PRESETS.find((p) => {
          const applied = p.apply();
          const pUrl = (applied.baseUrl || '').replace(/\/+$/, '').toLowerCase();
          return pUrl === normUrl && (applied.model || '') === loaded.model;
        });
        setActivePreset(matched?.id ?? null);
      })
      .catch((err) => {
        if (!cancelled) {
          setAiError(`读取 AI 配置失败：${err instanceof Error ? err.message : String(err)}`);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingAi(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const loadServerInfo = useCallback(() => {
    setLoadingInfo(true);
    setInfoError(null);
    api
      .getServerInfo()
      .then((info) => {
        setServerInfo(info);
        onServerInfoRef.current?.(info);
      })
      .catch((err) => {
        setInfoError(`读取局域网信息失败：${err instanceof Error ? err.message : String(err)}`);
      })
      .finally(() => setLoadingInfo(false));
  }, []);

  // Load server info & local Qwen3.5 status when modal opens
  const loadLocalStatus = useCallback(() => {
    api
      .getLocalLlmStatus()
      .then((s) => setLocalStatus(s))
      .catch(() => setLocalStatus(null));
  }, []);

  useEffect(() => {
    if (!open) return;
    loadServerInfo();
    loadLocalStatus();
  }, [open, loadServerInfo, loadLocalStatus]);

  // Auto-check GitHub Releases if modal opens directly on the 'update' tab
  useEffect(() => {
    if (!open || section !== 'update') return;
    if (!updateResult && !updateChecking) {
      void runUpdateCheck();
    }
  }, [open, section, updateResult, updateChecking, runUpdateCheck]);

  const handleStartLocalQwen = async () => {
    setLocalBusy(true);
    setAiError(null);
    try {
      const res = await api.startLocalLlm();
      setLocalStatus({
        running: res.running,
        endpoint: res.endpoint,
        modelAlias: res.modelAlias,
        managedByApp: res.managedByApp,
        available: res.available,
        source: res.source,
      });
      setForm({
        baseUrl: res.settings.baseUrl ?? res.endpoint,
        apiKey: res.settings.apiKey ?? 'local-qwen',
        model: res.settings.model ?? res.modelAlias,
        visionModel: res.settings.visionModel ?? res.modelAlias,
      });
      onAiSettingsSaved?.(res.settings);
      notify('本机 Qwen3.5-9B 已就绪并自动绑定');
    } catch (err) {
      setAiError(`启动本机 Qwen3.5 失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLocalBusy(false);
    }
  };

  const handleStopLocalQwen = async () => {
    setLocalBusy(true);
    setAiError(null);
    try {
      const res = await api.stopLocalLlm();
      setLocalStatus(res);
      notify('已停止本机 Qwen3.5 并释放显存');
    } catch (err) {
      setAiError(`停止失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLocalBusy(false);
    }
  };

  // Esc to close
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const notify = (msg: string) => {
    if (onNotify) onNotify(msg);
  };

  const applyPreset = (preset: AiPreset) => {
    setForm((prev) => ({ ...prev, ...preset.apply() }));
    setActivePreset(preset.id);
    setAiError(null);
  };

  const handleSaveAi = async () => {
    const baseUrl = form.baseUrl.trim();
    if (!baseUrl) {
      setAiError('请填写 API Base URL，或点击上方预设按钮快速填充');
      return;
    }
    if (!/^https?:\/\//i.test(baseUrl)) {
      setAiError('Base URL 需以 http:// 或 https:// 开头');
      return;
    }
    setSavingAi(true);
    setAiError(null);
    const payload: AiSettings = {
      baseUrl,
      apiKey: form.apiKey.trim(),
      model: form.model.trim(),
      visionModel: form.visionModel?.trim() || undefined,
    };
    try {
      const saved = await api.saveAiSettings(payload);
      setForm({
        baseUrl: saved.baseUrl ?? '',
        apiKey: saved.apiKey ?? '',
        model: saved.model ?? '',
        visionModel: saved.visionModel ?? '',
      });
      onAiSettingsSaved?.(saved);
      notify('AI 接口配置已保存');
    } catch (err) {
      setAiError(`保存失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSavingAi(false);
    }
  };

  const handleCopy = async (url: string) => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(url);
      } else {
        // Fallback for non-secure LAN origins (http://192.168.x.x)
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedUrl(url);
      notify(`已复制：${url}`);
      window.setTimeout(() => {
        setCopiedUrl((cur) => (cur === url ? null : cur));
      }, 1800);
    } catch {
      setInfoError('复制失败，请手动长按选择并复制地址');
    }
  };

  const surface = dark
    ? 'updf-glass-sheet-dark text-[#f2f2f7]'
    : 'updf-glass-sheet-light text-[#1c1c1e]';
  const muted = 'text-[#8e8e93]';
  const panelBg = dark ? 'bg-white/[0.06] border-white/[0.08]' : 'bg-white/85 border-black/[0.05]';
  const inputCls = `w-full rounded-[10px] border px-3 py-1.5 text-[13px] outline-none transition-colors ${
    dark
      ? 'border-white/[0.12] bg-[#1c1c1f] text-[#f2f2f7] placeholder:text-[#6e6e73] focus:border-[#3b82f6]'
      : 'border-black/[0.08] bg-white text-[#1c1c1e] placeholder:text-[#98989d] focus:border-[#3b82f6]'
  }`;
  const btnOutlineCls = `shrink-0 whitespace-nowrap border outline-none transition-colors ${
    dark
      ? 'border-white/[0.14] bg-[#242429] text-[#f2f2f7] hover:bg-[#2f2f36]'
      : 'border-black/[0.1] bg-white text-[#1c1c1e] hover:bg-black/[0.04]'
  }`;
  const labelCls = `mb-1 block text-[12px] font-medium ${dark ? 'text-[#c7c7cc]' : 'text-[#48484a]'}`;

  const sections: { id: SettingsSection; label: string; icon: typeof Cpu }[] = [
    { id: 'appearance', label: '外观与字体', icon: Palette },
    { id: 'reading', label: '阅读与学习', icon: SlidersHorizontal },
    { id: 'gdrive', label: 'Google Drive', icon: Globe },
    { id: 'sync', label: '坚果云', icon: Cloud },
    { id: 'ai', label: 'AI 模型', icon: Cpu },
    { id: 'lan', label: '局域网', icon: Smartphone },
    { id: 'update', label: '更新', icon: Download },
  ];

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-3 sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="设置"
    >
      <div
        className={`flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-[20px] border ${surface}`}
      >
        {/* Header */}
        <div
          className={`flex h-[42px] items-center justify-between border-b px-4 ${
            dark ? 'border-[#363638] bg-[#2a2a2d]' : 'border-[#dcdcdc] bg-[#f5f5f5]'
          }`}
        >
          <h2 className="text-[13px] font-semibold">偏好设置</h2>
          <button
            type="button"
            onClick={onClose}
            className={`rounded-[4px] p-1 transition-colors ${
              dark ? 'text-[#98989d] hover:bg-white/[0.08]' : 'text-[#6e6e73] hover:bg-black/[0.06]'
            }`}
            aria-label="关闭"
          >
            <X size={15} />
          </button>
        </div>

        {/* Section switcher */}
        <div
          className={`no-scrollbar flex shrink-0 gap-1 overflow-x-auto border-b px-4 ${
            dark ? 'border-[#363638] bg-[#252527]' : 'border-[#dcdcdc] bg-[#fafafa]'
          }`}
        >
          {sections.map((s) => {
            const Icon = s.icon;
            const active = section === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setSection(s.id);
                  if (s.id === 'lan' && !serverInfo && !loadingInfo) loadServerInfo();
                  if (s.id === 'update' && !updateResult && !updateChecking) void runUpdateCheck();
                }}
                className={`relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 py-2 text-[12px] font-medium transition-colors ${
                  active
                    ? dark
                      ? 'text-[#f5f5f7]'
                      : 'text-[#1d1d1f]'
                    : dark
                      ? 'text-[#8e8e93] hover:text-[#d1d1d6]'
                      : 'text-[#6e6e73] hover:text-[#1d1d1f]'
                }`}
              >
                <Icon size={13} />
                {s.label}
                {active && (
                  <span
                    className={`absolute bottom-0 left-0 right-0 h-[2px] ${
                      dark ? 'bg-[#4ea1ff]' : 'bg-[#0060df]'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {section === 'appearance' && (
            <div className="space-y-4">
              {/* 1. Appearance Mode (System / Light / Dark) */}
              <div className={`rounded-[14px] border p-3.5 ${panelBg}`}>
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-[13px] font-semibold">外观模式</span>
                  <span className={`text-[11px] ${muted}`}>支持跟随电脑、手机与平板系统自动切换</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'system', label: '跟随系统', icon: Monitor },
                      { id: 'zotero-light', label: '浅色模式', icon: Sun },
                      { id: 'dark', label: '深色模式', icon: Moon },
                    ] as Array<{ id: ThemePref; label: string; icon: typeof Sun }>
                  ).map((opt) => {
                    const Icon = opt.icon;
                    const active = uiPrefs.themePref === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onUpdateUiPrefs?.({ themePref: opt.id })}
                        className={`flex h-[38px] items-center justify-center gap-1.5 rounded-[10px] border text-[12px] font-medium transition-all ${
                          active
                            ? 'updf-ai-btn border-transparent'
                            : dark
                              ? 'border-white/[0.08] bg-white/[0.04] text-[#d1d1d6] hover:bg-white/[0.09]'
                              : 'border-black/[0.07] bg-white/80 text-[#3a3a3c] hover:bg-white'
                        }`}
                      >
                        <Icon size={14} />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. Theme Palette & Accent Color */}
              <div className={`rounded-[14px] border p-3.5 ${panelBg}`}>
                <div className="mb-2.5 text-[13px] font-semibold">主题风格与强调色</div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {THEME_PALETTES.map((pal) => {
                    const active = uiPrefs.palette === pal.id;
                    const bgPreview = dark ? pal.darkBg : pal.lightBg;
                    const cardPreview = dark ? pal.darkCard : pal.lightCard;
                    return (
                      <button
                        key={pal.id}
                        type="button"
                        onClick={() => onUpdateUiPrefs?.({ palette: pal.id })}
                        className={`flex flex-col items-start rounded-[12px] border p-2.5 text-left transition-all ${
                          active
                            ? 'border-[var(--sr-accent)] ring-1 ring-[var(--sr-accent)]'
                            : dark
                              ? 'border-white/[0.08] hover:border-white/20'
                              : 'border-black/[0.08] hover:border-black/20'
                        }`}
                      >
                        <div
                          className="mb-2 flex h-10 w-full items-end gap-1.5 rounded-[8px] border border-black/10 p-1.5"
                          style={{ backgroundColor: bgPreview }}
                        >
                          <span
                            className="h-6 flex-1 rounded-[4px] shadow-xs"
                            style={{ backgroundColor: cardPreview }}
                          />
                          <span
                            className="h-4 w-4 rounded-full"
                            style={{ backgroundColor: 'var(--sr-accent)' }}
                          />
                        </div>
                        <div className="text-[12px] font-semibold">{pal.name}</div>
                        <div className={`text-[10px] ${muted}`}>{pal.desc}</div>
                      </button>
                    );
                  })}
                </div>

                {/* Accent Swatches */}
                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
                  <span className={`text-[12px] font-medium ${muted}`}>强调色</span>
                  <div className="flex flex-wrap items-center gap-2">
                    {ACCENT_PRESETS.map((ac) => {
                      const active = uiPrefs.accent === ac.id;
                      return (
                        <button
                          key={ac.id}
                          type="button"
                          onClick={() => onUpdateUiPrefs?.({ accent: ac.id })}
                          className={`inline-flex h-[28px] items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-medium transition-all ${
                            active
                              ? dark
                                ? 'border-white/50 bg-white/[0.12] text-white'
                                : 'border-black/30 bg-white text-[#1c1c1e] shadow-xs'
                              : dark
                                ? 'border-white/[0.08] bg-white/[0.03] text-[#a1a1a6] hover:bg-white/[0.08]'
                                : 'border-black/[0.07] bg-white/60 text-[#555] hover:bg-white'
                          }`}
                        >
                          <span
                            className="h-3 w-3 rounded-full"
                            style={{ backgroundColor: ac.primary }}
                          />
                          <span>{ac.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Android Translucent Desktop Widget Style (Only on Android) */}
              {isAndroidNativeApp() && (
                <div className={`rounded-[14px] border p-3.5 ${panelBg}`}>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold">桌面小组件</span>
                    <div className="flex items-center gap-1">
                      {(
                        [
                          { id: 'auto', label: '自动' },
                          { id: 'light', label: '浅色' },
                          { id: 'dark', label: '深色' },
                        ] as Array<{ id: WidgetThemeMode; label: string }>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setWidgetThemeMode(opt.id);
                            void updateAndroidWidgetStyle({ themeMode: opt.id });
                          }}
                          className={`h-[26px] rounded-[7px] px-2.5 text-[11.5px] font-medium transition-colors ${
                            widgetThemeMode === opt.id
                              ? dark
                                ? 'bg-white text-[#111114]'
                                : 'bg-[#111114] text-white'
                              : dark
                                ? 'bg-white/[0.06] text-[#a1a1aa] hover:text-white'
                                : 'bg-black/[0.05] text-[#52525b] hover:text-[#111114]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className={`text-[12px] ${muted}`}>背景不透明度</span>
                    <input
                      type="range"
                      min={35}
                      max={100}
                      step={5}
                      value={widgetOpacity}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setWidgetOpacity(val);
                        void updateAndroidWidgetStyle({ opacity: val });
                      }}
                      className="w-36 accent-[var(--sr-accent)]"
                    />
                    <span className="w-9 text-right text-[12px] font-medium tabular-nums">
                      {widgetOpacity}%
                    </span>
                  </div>
                </div>
              )}

              {/* 3. Interface Font & Scale */}
              <div className={`rounded-[14px] border p-3.5 ${panelBg}`}>
                <div className="mb-2.5 flex items-center gap-1.5 text-[13px] font-semibold">
                  <Type size={14} className="opacity-75" />
                  <span>界面字体与字号</span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className={`mb-1 block text-[11.5px] ${muted}`}>界面字体</label>
                    <select
                      value={uiPrefs.uiFont}
                      onChange={(e) => onUpdateUiPrefs?.({ uiFont: e.target.value as UiFontId })}
                      className={`h-[34px] w-full rounded-[9px] border px-2.5 text-[12px] outline-none ${inputCls}`}
                    >
                      {(Object.keys(UI_FONT_STACKS) as UiFontId[]).map((fid) => (
                        <option key={fid} value={fid} className={dark ? 'bg-[#1c1c1e]' : 'bg-white'}>
                          {UI_FONT_STACKS[fid].name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className={`mb-1 block text-[11.5px] ${muted}`}>界面字号大小</label>
                    <div className="grid grid-cols-4 gap-1">
                      {(Object.keys(UI_SCALE_PX) as UiScaleId[]).map((sid) => {
                        const active = uiPrefs.uiScale === sid;
                        return (
                          <button
                            key={sid}
                            type="button"
                            onClick={() => onUpdateUiPrefs?.({ uiScale: sid })}
                            className={`h-[34px] rounded-[9px] border text-[12px] font-medium transition-colors ${
                              active
                                ? 'updf-ai-btn border-transparent'
                                : dark
                                  ? 'border-white/[0.08] bg-white/[0.04] text-[#c7c7cc] hover:bg-white/[0.08]'
                                  : 'border-black/[0.07] bg-white/80 text-[#3a3a3c] hover:bg-white'
                            }`}
                          >
                            {UI_SCALE_PX[sid].label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* 4. E-Book & Markdown Reading Typography + Live Preview */}
              <div className={`rounded-[14px] border p-3.5 ${panelBg}`}>
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold">
                    <BookOpen size={14} className="opacity-75" />
                    <span>电子书与笔记阅读排版（EPUB / DOCX / MD / TXT）</span>
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className={`mb-1 block text-[11.5px] ${muted}`}>阅读正文字体</label>
                    <select
                      value={uiPrefs.readFont}
                      onChange={(e) => onUpdateUiPrefs?.({ readFont: e.target.value as ReadFontId })}
                      className={`h-[34px] w-full rounded-[9px] border px-2.5 text-[12px] outline-none ${inputCls}`}
                    >
                      {(Object.keys(READ_FONT_STACKS) as ReadFontId[]).map((fid) => (
                        <option key={fid} value={fid} className={dark ? 'bg-[#1c1c1e]' : 'bg-white'}>
                          {READ_FONT_STACKS[fid].name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <div className={`mb-1 flex justify-between text-[11.5px] ${muted}`}>
                      <span>正文字号</span>
                      <span className="tabular-nums font-medium">{uiPrefs.readFontSize} px</span>
                    </div>
                    <input
                      type="range"
                      min={14}
                      max={24}
                      step={1}
                      value={uiPrefs.readFontSize}
                      onChange={(e) =>
                        onUpdateUiPrefs?.({ readFontSize: Number(e.target.value) })
                      }
                      className="mt-1.5 w-full accent-[var(--sr-accent)]"
                    />
                  </div>

                  <div>
                    <div className={`mb-1 flex justify-between text-[11.5px] ${muted}`}>
                      <span>行距</span>
                      <span className="tabular-nums font-medium">{uiPrefs.readLineHeight.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={1.5}
                      max={2.2}
                      step={0.05}
                      value={uiPrefs.readLineHeight}
                      onChange={(e) =>
                        onUpdateUiPrefs?.({ readLineHeight: Number(e.target.value) })
                      }
                      className="mt-1.5 w-full accent-[var(--sr-accent)]"
                    />
                  </div>
                </div>

                {/* Live Typography Preview */}
                <div
                  className={`mt-3 rounded-[10px] border px-4 py-3 ${
                    dark ? 'border-white/[0.07] bg-black/25 text-[#e5e5ea]' : 'border-black/[0.06] bg-white text-[#1f1f22]'
                  }`}
                  style={{
                    fontFamily: READ_FONT_STACKS[uiPrefs.readFont].stack,
                    fontSize: `${uiPrefs.readFontSize}px`,
                    lineHeight: uiPrefs.readLineHeight,
                  }}
                >
                  回到事物本身（Zu den Sachen selbst）：纯粹现象学旨在悬置自然态度的素朴设定，直观意识意向性的本质结构。
                </div>

                {onResetUiPrefs && (
                  <div className="mt-3 flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        onResetUiPrefs();
                        notify('已恢复默认外观与字体设置');
                      }}
                      className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11.5px] ${muted} hover:bg-black/[0.06] dark:hover:bg-white/[0.08]`}
                    >
                      <RotateCcw size={12} />
                      <span>恢复默认外观</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {section === 'reading' && (
            <div className="space-y-3.5">
              {/* PDF & Annotation Behavior */}
              <div className={`space-y-3 rounded-[14px] border p-3.5 ${panelBg}`}>
                <div className="text-[13px] font-semibold">PDF 与标注习惯</div>

                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <div>
                    <div className="text-[12.5px] font-medium">夜间模式下 PDF 自动护眼反色</div>
                    <div className={`text-[11px] ${muted}`}>
                      采用纯灰度先导反色算法，彻底消除文字红影与重影
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={uiPrefs.pdfDarkInvert}
                    onChange={(e) => onUpdateUiPrefs?.({ pdfDarkInvert: e.target.checked })}
                    className="h-4 w-4 accent-[var(--sr-accent)]"
                  />
                </label>

                {uiPrefs.pdfDarkInvert && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.05] pt-3 dark:border-white/[0.06]">
                    <div>
                      <div className="text-[12.5px] font-medium">夜间 PDF 画面风格</div>
                      <div className={`text-[11px] ${muted}`}>纯墨反色最清晰护眼，柔和暗纸适合彩图画册</div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {(
                        [
                          { id: 'crisp-mono', label: '纯墨反色（零红影）' },
                          { id: 'soft-dim', label: '柔和暗纸（保彩图）' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onUpdateUiPrefs?.({ pdfDarkStyle: opt.id })}
                          className={`h-[30px] rounded-full border px-3 text-[11.5px] font-medium ${
                            (uiPrefs.pdfDarkStyle ?? 'crisp-mono') === opt.id
                              ? 'updf-ai-btn border-transparent'
                              : btnOutlineCls
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.05] pt-3 dark:border-white/[0.06]">
                  <div>
                    <div className="text-[12.5px] font-medium">阅读工具栏弹出位置</div>
                    <div className={`text-[11px] ${muted}`}>
                      控制「摘录 / 手写 / 整理 / 回忆」悬浮胶囊工具栏从底部或顶部弹出（栏内也可一键翻转）
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        { id: 'bottom', label: '底部弹出' },
                        { id: 'top', label: '顶部弹出' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onUpdateUiPrefs?.({ readerToolbarPosition: opt.id })}
                        className={`h-[30px] rounded-full border px-3 text-[11.5px] font-medium ${
                          (uiPrefs.readerToolbarPosition ?? 'bottom') === opt.id
                            ? 'updf-ai-btn border-transparent'
                            : btnOutlineCls
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex cursor-pointer items-center justify-between gap-3 border-t border-black/[0.05] pt-3 dark:border-white/[0.06]">
                  <div>
                    <div className="text-[12.5px] font-medium">平板手写笔防误触（手指滑动 / 笔写分离）</div>
                    <div className={`text-[11px] ${muted}`}>
                      开启后手指放在 PDF 页面上直接上下锁轴滚动，仅手写笔触发书写
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={uiPrefs.stylusOnly}
                    onChange={(e) => onUpdateUiPrefs?.({ stylusOnly: e.target.checked })}
                    className="h-4 w-4 accent-[var(--sr-accent)]"
                  />
                </label>

                {/* vivo 原厂笔双快捷键设置 */}
                <div className="space-y-2.5 border-t border-black/[0.05] pt-3 dark:border-white/[0.06]">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[12.5px] font-medium">vivo 原厂笔双快捷键</div>
                      <div className={`text-[11px] ${muted}`}>
                        自定义触控笔两个按键/轻点对应的功能；若不同型号键码不同，点「按下识别」直接绑定
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setLearningStylusSlot(null);
                        setStylusLearnHint(null);
                        onUpdateUiPrefs?.({
                          stylusBtn1Action: 'toggle-select-pen',
                          stylusBtn1Trigger: DEFAULT_STYLUS_BTN1_TRIGGER,
                          stylusBtn2Action: 'toggle-pen-eraser',
                          stylusBtn2Trigger: DEFAULT_STYLUS_BTN2_TRIGGER,
                        });
                      }}
                      className={`h-[26px] shrink-0 rounded-full border px-2.5 text-[11px] ${btnOutlineCls}`}
                    >
                      恢复默认
                    </button>
                  </div>

                  {([
                    {
                      slot: 1 as const,
                      title: '快捷键 1（主侧键 / 轻点）',
                      action: uiPrefs.stylusBtn1Action ?? 'toggle-select-pen',
                      trigger: uiPrefs.stylusBtn1Trigger ?? DEFAULT_STYLUS_BTN1_TRIGGER,
                    },
                    {
                      slot: 2 as const,
                      title: '快捷键 2（副侧键 / 尾键）',
                      action: uiPrefs.stylusBtn2Action ?? 'toggle-pen-eraser',
                      trigger: uiPrefs.stylusBtn2Trigger ?? DEFAULT_STYLUS_BTN2_TRIGGER,
                    },
                  ]).map((item) => {
                    const listening = learningStylusSlot === item.slot;
                    return (
                      <div
                        key={item.slot}
                        className={`flex flex-col gap-2 rounded-[10px] border p-2.5 ${
                          dark ? 'border-white/[0.08] bg-white/[0.03]' : 'border-black/[0.06] bg-black/[0.02]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[12px] font-medium">{item.title}</div>
                            <div className={`truncate text-[10.5px] ${muted}`}>
                              当前键位：{formatStylusTrigger(item.trigger)}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setLearningStylusSlot(listening ? null : item.slot)}
                            className={`h-[26px] shrink-0 rounded-full border px-2.5 text-[11px] font-medium ${
                              listening ? 'updf-ai-btn border-transparent' : btnOutlineCls
                            }`}
                          >
                            {listening ? '取消识别' : '按下识别'}
                          </button>
                        </div>

                        <select
                          value={item.action}
                          onChange={(e) => {
                            const val = e.target.value as StylusShortcutAction;
                            if (item.slot === 1) onUpdateUiPrefs?.({ stylusBtn1Action: val });
                            else onUpdateUiPrefs?.({ stylusBtn2Action: val });
                          }}
                          className={`h-[32px] w-full rounded-[8px] border px-2.5 text-[12px] outline-none ${inputCls}`}
                        >
                          {STYLUS_ACTION_OPTIONS.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.label} — {opt.desc}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}

                  {stylusLearnHint && (
                    <div className={`text-[11px] ${dark ? 'text-[#c2baff]' : 'text-[#5b4ce6]'}`}>
                      {stylusLearnHint}
                    </div>
                  )}
                  <div className={`text-[10.5px] leading-relaxed ${muted}`}>
                    提示：若 OriginOS 系统设置把笔按键全局接管（如全局截屏/唤醒原子笔记），请在平板「系统设置 → vivo 触控笔」里将按键设为交由应用处理或关闭冲突手势。
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.05] pt-3 dark:border-white/[0.06]">
                  <div>
                    <div className="text-[12.5px] font-medium">默认划词标注样式</div>
                    <div className={`text-[11px] ${muted}`}>可在阅读器工具栏随时切换</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        { id: 'highlight', label: '柔和色块高亮' },
                        { id: 'underline', label: '彩色细下划线' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onUpdateUiPrefs?.({ defaultAnnotationStyle: opt.id })}
                        className={`h-[30px] rounded-full border px-3 text-[11.5px] font-medium ${
                          uiPrefs.defaultAnnotationStyle === opt.id
                            ? 'updf-ai-btn border-transparent'
                            : btnOutlineCls
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Foreign Language Lookup & TTS */}
              <div className={`space-y-3 rounded-[14px] border p-3.5 ${panelBg}`}>
                <div className="text-[13px] font-semibold">外语查词与语音朗读</div>

                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <div>
                    <div className="text-[12.5px] font-medium">圈选外语自动弹出词典翻译</div>
                    <div className={`text-[11px] ${muted}`}>
                      划选英/德/法/日等外语词句时立即显示音标、释义与发音（中文正文不打扰）
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={uiPrefs.autoTranslateForeign}
                    onChange={(e) => onUpdateUiPrefs?.({ autoTranslateForeign: e.target.checked })}
                    className="h-4 w-4 accent-[var(--sr-accent)]"
                  />
                </label>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.05] pt-3 dark:border-white/[0.06]">
                  <span className="text-[12.5px] font-medium">默认朗读倍速</span>
                  <div className="flex items-center gap-1">
                    {[0.75, 1, 1.25, 1.5, 2].map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => onUpdateUiPrefs?.({ defaultTtsRate: r })}
                        className={`h-[28px] rounded-full border px-2.5 text-[11.5px] font-medium tabular-nums ${
                          uiPrefs.defaultTtsRate === r ? 'updf-ai-btn border-transparent' : btnOutlineCls
                        }`}
                      >
                        {r}x
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex cursor-pointer items-center justify-between gap-3 border-t border-black/[0.05] pt-3 dark:border-white/[0.06]">
                  <div>
                    <div className="text-[12.5px] font-medium">整页朗读自动翻页连读</div>
                    <div className={`text-[11px] ${muted}`}>当前页或章节读完后自动翻到下一页继续朗读</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={uiPrefs.ttsContinuous}
                    onChange={(e) => onUpdateUiPrefs?.({ ttsContinuous: e.target.checked })}
                    className="h-4 w-4 accent-[var(--sr-accent)]"
                  />
                </label>
              </div>

              {/* Pomodoro Defaults */}
              <div className={`space-y-3 rounded-[14px] border p-3.5 ${panelBg}`}>
                <div className="text-[13px] font-semibold">专注番茄钟</div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12.5px] font-medium">默认单轮专注时长</span>
                  <div className="flex items-center gap-1.5">
                    {[15, 25, 45, 50].map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => onChangePomodoroFocus?.(m)}
                        className={`h-[28px] rounded-full border px-3 text-[11.5px] font-medium tabular-nums ${
                          pomodoroFocusMinutes === m ? 'updf-ai-btn border-transparent' : btnOutlineCls
                        }`}
                      >
                        {m} 分钟
                      </button>
                    ))}
                  </div>
                </div>
                <label className="flex cursor-pointer items-center justify-between gap-3 border-t border-black/[0.05] pt-3 dark:border-white/[0.06]">
                  <span className="text-[12.5px] font-medium">专注完成播放柔和提示音</span>
                  <input
                    type="checkbox"
                    checked={pomodoroSoundEnabled}
                    onChange={() => onTogglePomodoroSound?.()}
                    className="h-4 w-4 accent-[var(--sr-accent)]"
                  />
                </label>
              </div>
            </div>
          )}

          {section === 'gdrive' && (
            <div className="space-y-3.5">
              <div className={`rounded-[12px] border p-3.5 ${panelBg}`}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[13px] font-semibold">
                    <Globe size={15} className="text-[#4a90d9]" />
                    <span>Google Drive 云盘绑定与双端同步</span>
                  </div>
                  {gdForm.connected ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-500">
                      <Check size={11} />
                      已连接 {gdForm.email ? `· ${gdForm.email}` : ''}
                    </span>
                  ) : (
                    <span className={`text-[11px] ${muted}`}>未连接</span>
                  )}
                </div>

                {!isStandaloneMobileRuntime() && (
                  <div
                    className={`mt-2.5 rounded-[10px] border p-3 ${
                      dark
                        ? 'border-emerald-500/25 bg-emerald-500/[0.06]'
                        : 'border-emerald-600/20 bg-emerald-500/[0.05]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold">
                        PC 免授权直连本地云盘目录（推荐 · 零登录秒同步）
                      </span>
                      {gdForm.localSyncPath && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            gdForm.connected
                              ? 'bg-emerald-500/15 text-emerald-500'
                              : 'bg-amber-500/15 text-amber-500'
                          }`}
                        >
                          {gdForm.connected ? '已绑定' : '等待盘符挂载'}
                        </span>
                      )}
                    </div>
                    {gdForm.localSyncPath && !gdForm.connected && (
                      <p className="mt-1 text-[11px] text-amber-500">
                        已保存本地目录路径，但当前未检测到该目录。若刚开机，请等待 Google 云端硬盘桌面版挂载完成后点「立即双向同步」。
                      </p>
                    )}
                    <p className={`mt-1 text-[11px] leading-relaxed ${muted}`}>
                      直接绑定 Google 云端硬盘桌面版挂载目录（如 <code className="rounded bg-black/10 px-1">N:\我的云端硬盘\StudyReader</code>），无需再做任何 OAuth 网页授权，自动与平板端实时互通。
                    </p>
                    <div className="mt-2 flex items-center gap-1.5">
                      <input
                        type="text"
                        value={gdForm.localSyncPath || ''}
                        onChange={(e) =>
                          setGdForm((p) => ({ ...p, localSyncPath: e.target.value }))
                        }
                        placeholder="例如 N:\我的云端硬盘\StudyReader"
                        className={`${inputCls} flex-1 font-mono text-[11.5px]`}
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          const picked = await pickNativeDirectory();
                          if (picked.supported && picked.dirPath) {
                            setGdForm((p) => ({ ...p, localSyncPath: picked.dirPath! }));
                          }
                        }}
                        className={`${btnOutlineCls} inline-flex items-center gap-1 px-2.5 text-[11.5px]`}
                      >
                        <FolderOpen size={12.5} />
                        <span>选择目录</span>
                      </button>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={gdSyncing || !(gdForm.localSyncPath || '').trim()}
                        onClick={async () => {
                          setGdSyncing(true);
                          setGdMsg(null);
                          try {
                            const saved = await api.saveGoogleDriveSettings({
                              localSyncPath: (gdForm.localSyncPath || '').trim(),
                              enabled: true,
                              syncPdfs: true,
                              autoSync: true,
                            });
                            setGdForm(saved);
                            const res = await api.syncGoogleDriveNow();
                            setGdForm((p) => ({
                              ...p,
                              connected: true,
                              lastSyncedAt: res.syncedAt,
                              lastSyncSummary: res.summary,
                            }));
                            setGdMsg({ kind: 'ok', text: res.summary });
                            onSyncCompleted?.(res);
                          } catch (err) {
                            setGdMsg({
                              kind: 'err',
                              text: err instanceof Error ? err.message : '同步失败',
                            });
                          } finally {
                            setGdSyncing(false);
                          }
                        }}
                        className="updf-ai-btn inline-flex h-[30px] items-center gap-1.5 rounded-full px-3.5 text-[11.5px] font-medium disabled:opacity-45"
                      >
                        {gdSyncing ? (
                          <LoaderCircle size={12.5} className="animate-spin" />
                        ) : (
                          <Cloud size={12.5} />
                        )}
                        <span>启用并立即同步</span>
                      </button>
                      {gdForm.localSyncPath && (
                        <button
                          type="button"
                          onClick={async () => {
                            const saved = await api.saveGoogleDriveSettings({
                              localSyncPath: '',
                            });
                            setGdForm(saved);
                            setGdMsg({ kind: 'ok', text: '已取消本地云盘目录直连' });
                          }}
                          className="rounded-full px-2.5 py-1 text-[11px] text-rose-400 hover:bg-rose-500/10"
                        >
                          清除直连
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <input
                  ref={gdJsonInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) void handleImportGdJsonFile(f);
                  }}
                />

                {/* 1-Tap JSON Import & Cross-Device Config Transfer */}
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => gdJsonInputRef.current?.click()}
                    className={`inline-flex h-[28px] items-center gap-1 rounded-full border px-3 text-[11.5px] font-medium transition-colors ${
                      dark
                        ? 'border-white/15 bg-white/[0.06] text-white hover:bg-white/[0.12]'
                        : 'border-black/10 bg-white text-[#1c1c1e] hover:bg-black/[0.04]'
                    }`}
                  >
                    <Download size={12} className="rotate-180" />
                    <span>导入 Google JSON 凭据文件</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handlePasteGdBundle()}
                    className={`inline-flex h-[28px] items-center gap-1 rounded-full border px-3 text-[11.5px] font-medium transition-colors ${
                      dark
                        ? 'border-white/15 bg-white/[0.06] text-[#d1d1d6] hover:bg-white/[0.12]'
                        : 'border-black/10 bg-white text-[#3a3a3c] hover:bg-black/[0.04]'
                    }`}
                  >
                    <span>粘贴配置码</span>
                  </button>
                  {gdForm.clientId.trim() && gdForm.clientSecret.trim() && (
                    <button
                      type="button"
                      onClick={() => void handleCopyGdBundle()}
                      className={`inline-flex h-[28px] items-center gap-1 rounded-full border px-3 text-[11.5px] font-medium transition-colors ${
                        dark
                          ? 'border-white/15 bg-white/[0.06] text-[#d1d1d6] hover:bg-white/[0.12]'
                          : 'border-black/10 bg-white text-[#3a3a3c] hover:bg-black/[0.04]'
                      }`}
                    >
                      <Copy size={11.5} />
                      <span>复制配置码给另一台设备</span>
                    </button>
                  )}
                </div>

                <details className={`mt-2.5 rounded-[10px] border px-3 py-2 text-[11.5px] ${dark ? 'border-white/[0.08] bg-white/[0.03]' : 'border-black/[0.06] bg-white/70'}`}>
                  <summary className="cursor-pointer font-medium">
                    2 分钟免费获取个人凭据（桌面端与安卓平板共用同一份，点击展开）
                  </summary>
                  <ol className={`mt-2 list-decimal space-y-1 pl-4 leading-relaxed ${muted}`}>
                    <li>打开 Google Cloud Console（console.cloud.google.com），新建一个免费项目。</li>
                    <li>在「API 和服务 → 库」中搜索并启用 <b>Google Drive API</b>。</li>
                    <li>在「Google Auth Platform / OAuth 同意屏幕」选「外部（External）」，在「目标对象 / 测试用户」中添加自己的 Gmail。</li>
                    <li>
                      在「凭据 → 创建凭据 → OAuth 客户端 ID」选 <b>桌面应用（Desktop app）</b>（推荐，无需填回调地址，Windows 和安卓平板完全通用！）；若选「Web 应用」，则把重定向 URI 设为：
                      <div className="mt-1 flex items-center gap-1.5">
                        <code className={`rounded px-1.5 py-0.5 text-[11px] ${dark ? 'bg-black/40 text-sky-300' : 'bg-black/[0.06] text-blue-700'}`}>
                          {gdForm.redirectUri || 'http://localhost:3456/api/gdrive/callback'}
                        </code>
                        <button
                          type="button"
                          onClick={() => {
                            void handleCopy(
                              gdForm.redirectUri || 'http://localhost:3456/api/gdrive/callback'
                            );
                          }}
                          className="rounded px-1.5 py-0.5 text-[10.5px] underline"
                        >
                          复制
                        </button>
                      </div>
                    </li>
                    <li>点击「下载 JSON」，回到这里点上方 <b>「导入 Google JSON 凭据文件」</b>，再点 <b>「授权登录 Google Drive」</b> 即可在电脑和平板双端同步！</li>
                  </ol>
                </details>

                <div className="mt-3 space-y-2.5">
                  <div>
                    <label className={`mb-1 block text-[11.5px] font-medium ${muted}`}>
                      Client ID
                    </label>
                    <input
                      type="text"
                      value={gdForm.clientId}
                      onChange={(e) => setGdForm((prev) => ({ ...prev, clientId: e.target.value }))}
                      placeholder="xxxx.apps.googleusercontent.com"
                      className={`h-[34px] w-full rounded-[8px] border px-2.5 text-[12px] outline-none ${inputCls}`}
                    />
                  </div>

                  <div>
                    <label className={`mb-1 block text-[11.5px] font-medium ${muted}`}>
                      Client Secret
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type={showGdSecret ? 'text' : 'password'}
                        value={gdForm.clientSecret}
                        onChange={(e) =>
                          setGdForm((prev) => ({ ...prev, clientSecret: e.target.value }))
                        }
                        placeholder="GOCSPX-..."
                        className={`h-[34px] min-w-0 flex-1 rounded-[8px] border px-2.5 text-[12px] outline-none ${
                          dark
                            ? 'border-white/[0.12] bg-[#1c1c1f] text-[#f2f2f7] placeholder:text-[#6e6e73] focus:border-[#3b82f6]'
                            : 'border-black/[0.08] bg-white text-[#1c1c1e] placeholder:text-[#98989d] focus:border-[#3b82f6]'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowGdSecret((v) => !v)}
                        className={`h-[34px] rounded-[8px] px-3 text-[11.5px] font-medium ${btnOutlineCls}`}
                      >
                        {showGdSecret ? '隐藏' : '显示'}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className={`mb-1 block text-[11.5px] font-medium ${muted}`}>
                      同步根目录名称（自动创建在 Google Drive 根目录）
                    </label>
                    <input
                      type="text"
                      value={gdForm.syncFolderName}
                      onChange={(e) =>
                        setGdForm((prev) => ({ ...prev, syncFolderName: e.target.value }))
                      }
                      placeholder="StudyReader"
                      className={`h-[34px] w-full rounded-[8px] border px-2.5 text-[12px] outline-none ${inputCls}`}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-4 pt-1 text-[12px]">
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={gdForm.syncPdfs}
                        onChange={(e) =>
                          setGdForm((prev) => ({ ...prev, syncPdfs: e.target.checked }))
                        }
                        className="accent-[#7463ff]"
                      />
                      <span>同步 PDF 与电子书原文件</span>
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={gdForm.autoSync}
                        onChange={(e) =>
                          setGdForm((prev) => ({ ...prev, autoSync: e.target.checked }))
                        }
                        className="accent-[#7463ff]"
                      />
                      <span>启动与定时自动双向同步</span>
                    </label>
                  </div>
                </div>

                <div className="mt-3.5 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={gdAuthBusy || !gdForm.clientId.trim() || !gdForm.clientSecret.trim()}
                    onClick={() => void handleAuthorizeGd()}
                    className="updf-ai-btn inline-flex h-[32px] items-center gap-1.5 rounded-full px-4 text-[12px] font-medium disabled:opacity-45"
                  >
                    {gdAuthBusy ? (
                      <LoaderCircle size={13} className="animate-spin" />
                    ) : (
                      <ExternalLink size={13} />
                    )}
                    <span>{gdForm.connected ? '重新授权 Google' : '授权登录 Google Drive'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={gdSaving}
                    onClick={() => void handleSaveGd()}
                    className={`inline-flex h-[32px] items-center gap-1 rounded-full px-3.5 text-[12px] font-medium ${btnOutlineCls}`}
                  >
                    {gdSaving ? '保存中…' : '保存配置'}
                  </button>

                  {gdForm.connected ? (
                    <>
                      <button
                        type="button"
                        disabled={gdSyncing}
                        onClick={() => void handleSyncGdNow()}
                        className="inline-flex h-[32px] items-center gap-1.5 rounded-full bg-emerald-600 px-3.5 text-[12px] font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                      >
                        {gdSyncing ? (
                          <LoaderCircle size={13} className="animate-spin" />
                        ) : (
                          <RefreshCw size={12.5} />
                        )}
                        <span>{gdSyncing ? '同步中…' : '立即双向同步'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDisconnectGd()}
                        className="rounded-full px-2.5 py-1 text-[11.5px] text-rose-400 hover:bg-rose-500/10"
                      >
                        断开
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={loadGdSettings}
                      className={`inline-flex h-[32px] items-center gap-1 rounded-full px-2.5 text-[11.5px] ${muted} hover:underline`}
                    >
                      <RefreshCw size={12} />
                      刷新连接状态
                    </button>
                  )}
                </div>

                {gdMsg && (
                  <div
                    className={`mt-2.5 rounded-[8px] px-3 py-2 text-[11.5px] ${
                      gdMsg.kind === 'ok'
                        ? 'bg-emerald-500/12 text-emerald-400'
                        : 'bg-rose-500/12 text-rose-400'
                    }`}
                  >
                    {gdMsg.text}
                  </div>
                )}

                {gdForm.lastSyncSummary && (
                  <div className={`mt-2 text-[11px] ${muted}`}>
                    上次同步：{gdForm.lastSyncSummary}
                  </div>
                )}
              </div>
            </div>
          )}

          {section === 'sync' && (
            <div className="space-y-3.5">
              <div className={`rounded-[12px] border p-3.5 ${panelBg}`}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[13px] font-semibold">
                    <Cloud size={15} className="text-[#7463ff]" />
                    <span>坚果云 WebDAV 全平台同步</span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setSyncForm((p) => ({
                        ...p,
                        url: 'https://dav.jianguoyun.com/dav/',
                        remotePath: p.remotePath || '/StudyReader',
                      }))
                    }
                    className={`rounded-[7px] px-2 py-1 text-[11px] font-medium ${
                      dark
                        ? 'bg-white/[0.08] text-[#d1d1d6] hover:bg-white/[0.14]'
                        : 'bg-black/[0.05] text-[#3a3a3c] hover:bg-black/[0.09]'
                    }`}
                  >
                    填入坚果云默认地址
                  </button>
                </div>
                <p className={`mt-1 text-[11.5px] leading-relaxed ${muted}`}>
                  像 Zotero 一样通过坚果云 WebDAV 双向同步你的学习集、每本书的精确阅读进度（页码与行位置）、脑图结构、批注高亮、手写笔迹与 FSRS 闪卡。
                </p>

                <div className="mt-3 space-y-2.5">
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label className={labelCls}>WebDAV 服务器地址</label>
                      <input
                        type="text"
                        value={syncForm.url}
                        onChange={(e) => setSyncForm((p) => ({ ...p, url: e.target.value }))}
                        placeholder="https://dav.jianguoyun.com/dav/"
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>云端目录</label>
                      <input
                        type="text"
                        value={syncForm.remotePath}
                        onChange={(e) => setSyncForm((p) => ({ ...p, remotePath: e.target.value }))}
                        placeholder="/StudyReader"
                        className={inputCls}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className={labelCls}>坚果云账号（邮箱）</label>
                      <input
                        type="text"
                        value={syncForm.username}
                        onChange={(e) => setSyncForm((p) => ({ ...p, username: e.target.value }))}
                        placeholder="your-email@example.com"
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>应用密码（非登录密码）</label>
                      <div className="relative">
                        <input
                          type={showSyncPwd ? 'text' : 'password'}
                          value={syncForm.password}
                          onChange={(e) => setSyncForm((p) => ({ ...p, password: e.target.value }))}
                          placeholder="在坚果云安全选项中生成"
                          className={`${inputCls} pr-12`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowSyncPwd((v) => !v)}
                          className={`absolute right-2 top-1/2 -translate-y-1/2 text-[11px] ${muted} hover:text-current`}
                        >
                          {showSyncPwd ? '隐藏' : '显示'}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 pt-1 text-[12px]">
                    <label className="inline-flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={syncForm.syncPdfs}
                        onChange={(e) => setSyncForm((p) => ({ ...p, syncPdfs: e.target.checked }))}
                        className="accent-[#7463ff]"
                      />
                      <span>同步 PDF 原文件</span>
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={syncForm.autoSync}
                        onChange={(e) => setSyncForm((p) => ({ ...p, autoSync: e.target.checked }))}
                        className="accent-[#7463ff]"
                      />
                      <span>打开应用与定时自动同步</span>
                    </label>
                  </div>
                </div>

                {syncMsg && (
                  <div
                    className={`mt-3 rounded-[9px] px-3 py-2 text-[12px] leading-relaxed ${
                      syncMsg.kind === 'ok'
                        ? dark
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-emerald-50 text-emerald-700'
                        : dark
                          ? 'bg-rose-500/15 text-rose-300'
                          : 'bg-rose-50 text-rose-700'
                    }`}
                  >
                    {syncMsg.text}
                  </div>
                )}

                <div className="mt-3.5 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={syncTesting || syncRunning}
                    onClick={() => void handleTestSync()}
                    className={`inline-flex h-[32px] items-center gap-1.5 rounded-[9px] border px-3 text-[12px] font-medium transition-colors disabled:opacity-45 ${
                      dark
                        ? 'border-white/[0.12] bg-white/[0.05] text-[#ececf0] hover:bg-white/[0.1]'
                        : 'border-black/[0.1] bg-white text-[#1c1c1e] hover:bg-black/[0.03]'
                    }`}
                  >
                    {syncTesting ? <LoaderCircle size={13} className="animate-spin" /> : <ShieldCheck size={13} />}
                    <span>验证服务器</span>
                  </button>
                  <button
                    type="button"
                    disabled={syncSaving || syncRunning}
                    onClick={() => void handleSaveSync()}
                    className={`inline-flex h-[32px] items-center gap-1.5 rounded-[9px] border px-3 text-[12px] font-medium transition-colors disabled:opacity-45 ${
                      dark
                        ? 'border-white/[0.12] bg-white/[0.05] text-[#ececf0] hover:bg-white/[0.1]'
                        : 'border-black/[0.1] bg-white text-[#1c1c1e] hover:bg-black/[0.03]'
                    }`}
                  >
                    {syncSaving ? <LoaderCircle size={13} className="animate-spin" /> : <Check size={13} />}
                    <span>保存配置</span>
                  </button>
                  <button
                    type="button"
                    disabled={syncRunning || !syncForm.username.trim() || !syncForm.password.trim()}
                    onClick={() => void handleSyncNow()}
                    className="updf-ai-btn ml-auto inline-flex h-[32px] items-center gap-1.5 rounded-[9px] px-4 text-[12px] font-medium disabled:opacity-45"
                  >
                    {syncRunning ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                    <span>{syncRunning ? '正在双向同步…' : '立即双向同步'}</span>
                  </button>
                </div>

                {syncForm.lastSyncedAt && (
                  <div className={`mt-2.5 text-[11px] ${muted}`}>
                    上次同步：{new Date(syncForm.lastSyncedAt).toLocaleString()}
                    {syncForm.lastSyncSummary ? ` · ${syncForm.lastSyncSummary}` : ''}
                  </div>
                )}
              </div>

              {/* Quick 2-step Jianguoyun App Password Guide */}
              <div className={`rounded-[12px] border p-3 text-[11.5px] leading-relaxed ${panelBg}`}>
                <div className="mb-1 font-semibold">如何获取坚果云应用密码（与 Zotero 完全相同）：</div>
                <ol className={`list-decimal space-y-1 pl-4 ${muted}`}>
                  <li>登录坚果云网页版 → 右上角点击头像进入「账户信息」→「安全选项」。</li>
                  <li>在「第三方应用管理」里点击「添加应用密码」，名称填 StudyReader，复制生成的专用密码填到上方即可。</li>
                </ol>
              </div>
            </div>
          )}

          {section === 'ai' && (
            <div className="space-y-3.5">
              {/* Local Qwen3.5-9B one-click engine control */}
              <div className={`flex flex-wrap items-center justify-between gap-2 rounded-[5px] border px-3 py-2.5 ${panelBg}`}>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[12px] font-medium">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        localStatus?.running
                          ? 'bg-[#2da44e]'
                          : localStatus?.available
                            ? 'bg-[#8e8e93]'
                            : 'bg-[#cf222e]'
                      }`}
                    />
                    <span>本机 Qwen3.5-9B（零费用 · RX 6650 XT）</span>
                  </div>
                  <div className={`mt-0.5 text-[11px] ${muted}`}>
                    {localStatus?.running
                      ? `运行中 · ${localStatus.endpoint} (${localStatus.modelAlias})`
                      : localStatus?.available
                        ? '已就绪，点击右侧一键启动并绑定到学习器（首次加载约 15 秒）'
                        : '未检测到本机模型文件，可手动配置下方接口'}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={localBusy || (!localStatus?.available && !localStatus?.running)}
                    onClick={handleStartLocalQwen}
                    className={`inline-flex h-7 items-center gap-1.5 rounded-[4px] px-2.5 text-[12px] font-medium text-white transition-colors disabled:opacity-45 ${
                      dark ? 'bg-[#0a84ff] hover:bg-[#0071e3]' : 'bg-[#0060df] hover:bg-[#004ec2]'
                    }`}
                  >
                    {localBusy && <LoaderCircle size={12} className="animate-spin" />}
                    {localStatus?.running ? '绑定到学习器' : '启动并绑定'}
                  </button>
                  {localStatus?.managedByApp && (
                    <button
                      type="button"
                      disabled={localBusy}
                      onClick={handleStopLocalQwen}
                      className={`inline-flex h-7 items-center rounded-[4px] border px-2 text-[12px] transition-colors disabled:opacity-45 ${
                        dark
                          ? 'border-[#444448] bg-[#2c2c2e] text-[#e5e5e7] hover:bg-[#3a3a3d]'
                          : 'border-[#cccccc] bg-white text-[#424245] hover:bg-[#efefef]'
                      }`}
                    >
                      释放显存
                    </button>
                  )}
                </div>
              </div>

              {/* Presets */}
              <div>
                <div className={`mb-1.5 text-[11px] font-medium ${muted}`}>快速预设</div>
                <div className="flex flex-wrap gap-1.5">
                  {AI_PRESETS.map((p) => {
                    const active = activePreset === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => applyPreset(p)}
                        title={p.hint}
                        className={`inline-flex h-7 items-center gap-1 rounded-[4px] border px-2.5 text-[12px] transition-colors ${
                          active
                            ? dark
                              ? 'border-[#4ea1ff]/60 bg-[#4ea1ff]/15 text-[#4ea1ff]'
                              : 'border-[#0060df]/50 bg-[#0060df]/10 text-[#0060df]'
                            : dark
                              ? 'border-[#3c3c40] bg-[#2a2a2d] text-[#c7c7cc] hover:bg-[#323236]'
                              : 'border-[#d2d2d7] bg-white text-[#424245] hover:bg-[#f2f2f4]'
                        }`}
                      >
                        {active && <Check size={12} />}
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {loadingAi ? (
                <div className={`flex items-center gap-2 rounded-lg border px-3 py-6 text-sm ${muted} ${panelBg}`}>
                  <LoaderCircle size={15} className="animate-spin" /> 正在读取 AI 配置…
                </div>
              ) : (
                <div className={`space-y-3 rounded-xl border p-3.5 ${panelBg}`}>
                  <div>
                    <label className={labelCls} htmlFor="ai-base-url">
                      Base URL
                    </label>
                    <input
                      id="ai-base-url"
                      type="text"
                      value={form.baseUrl}
                      onChange={(e) => {
                        setForm((p) => ({ ...p, baseUrl: e.target.value }));
                        setActivePreset(null);
                      }}
                      placeholder="https://api.deepseek.com/v1 或 http://127.0.0.1:8080/v1"
                      className={inputCls}
                      spellCheck={false}
                      autoComplete="off"
                    />
                  </div>

                  <div>
                    <label className={labelCls} htmlFor="ai-api-key">
                      API Key
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="ai-api-key"
                        type={showApiKey ? 'text' : 'password'}
                        value={form.apiKey}
                        onChange={(e) => setForm((p) => ({ ...p, apiKey: e.target.value }))}
                        placeholder="sk-... （本机 llama.cpp / Ollama 可填任意占位符）"
                        className={inputCls}
                        spellCheck={false}
                        autoComplete="off"
                      />
                      <button
                        type="button"
                        onClick={() => setShowApiKey((v) => !v)}
                        className={`shrink-0 rounded-lg border px-3 text-xs font-medium ${
                          dark
                            ? 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-700'
                            : 'border-stone-300 bg-white text-stone-600 hover:bg-stone-100'
                        }`}
                      >
                        {showApiKey ? '隐藏' : '显示'}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className={labelCls} htmlFor="ai-model">
                        文本模型（model）
                      </label>
                      <input
                        id="ai-model"
                        type="text"
                        value={form.model}
                        onChange={(e) => {
                          setForm((p) => ({ ...p, model: e.target.value }));
                          setActivePreset(null);
                        }}
                        placeholder="deepseek-chat"
                        className={inputCls}
                        spellCheck={false}
                        autoComplete="off"
                      />
                    </div>
                    <div>
                      <label className={labelCls} htmlFor="ai-vision-model">
                        视觉/OCR 模型（visionModel，可选）
                      </label>
                      <input
                        id="ai-vision-model"
                        type="text"
                        value={form.visionModel ?? ''}
                        onChange={(e) => {
                          setForm((p) => ({ ...p, visionModel: e.target.value }));
                          setActivePreset(null);
                        }}
                        placeholder="留空则回退到文本模型"
                        className={inputCls}
                        spellCheck={false}
                        autoComplete="off"
                      />
                    </div>
                  </div>

                  <div className={`flex items-start gap-1.5 text-[11px] ${muted}`}>
                    <Info size={12} className="mt-0.5 shrink-0" />
                    <span>
                      AI 请求由本机后端代理转发，API Key 仅保存在本机数据目录中，不会发送到浏览器之外的第三方。扫描版 PDF
                      裁剪摘录的 OCR 需要支持图像输入的模型（如 qwen2.5-vl / qwen2.5vl:7b）。
                    </span>
                  </div>
                </div>
              )}

              {aiError && (
                <div
                  className={`rounded-lg border px-3 py-2 text-xs ${
                    dark
                      ? 'border-rose-800 bg-rose-950/50 text-rose-300'
                      : 'border-rose-200 bg-rose-50 text-rose-700'
                  }`}
                >
                  {aiError}
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSection('lan')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium ${
                    dark
                      ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                  }`}
                >
                  <Smartphone size={13} /> 平板连接指引
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveAi()}
                  disabled={savingAi || loadingAi}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium text-white transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                    dark ? 'bg-sky-600 hover:bg-sky-500' : 'bg-amber-700 hover:bg-amber-800'
                  }`}
                >
                  {savingAi ? (
                    <LoaderCircle size={15} className="animate-spin" />
                  ) : (
                    <ShieldCheck size={15} />
                  )}
                  保存 AI 设置
                </button>
              </div>
            </div>
          )}

          {section === 'lan' && (
            <div className="space-y-4">
              <div className={`rounded-xl border p-3.5 ${panelBg}`}>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className={`flex items-center gap-1.5 text-xs font-semibold ${muted}`}>
                    <Server size={13} /> 本机局域网地址
                  </div>
                  <button
                    type="button"
                    onClick={loadServerInfo}
                    disabled={loadingInfo}
                    className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium disabled:opacity-50 ${
                      dark
                        ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                    }`}
                  >
                    <RefreshCw size={11} className={loadingInfo ? 'animate-spin' : ''} />
                    刷新
                  </button>
                </div>

                {loadingInfo && !serverInfo ? (
                  <div className={`flex items-center gap-2 py-4 text-xs ${muted}`}>
                    <LoaderCircle size={13} className="animate-spin" /> 正在获取局域网地址…
                  </div>
                ) : infoError && !serverInfo ? (
                  <div
                    className={`flex items-start gap-1.5 rounded-lg border px-3 py-2 text-xs ${
                      dark
                        ? 'border-rose-800 bg-rose-950/50 text-rose-300'
                        : 'border-rose-200 bg-rose-50 text-rose-700'
                    }`}
                  >
                    <WifiOff size={13} className="mt-0.5 shrink-0" />
                    <span className="flex-1">{infoError}</span>
                  </div>
                ) : serverInfo && serverInfo.lanUrls.length > 0 ? (
                  <div className="space-y-2">
                    {serverInfo.lanUrls.map((url) => (
                      <div
                        key={url}
                        className={`flex items-center gap-2 rounded-lg border px-3 py-2 ${
                          dark ? 'border-slate-700 bg-slate-950/60' : 'border-stone-200 bg-white'
                        }`}
                      >
                        <Wifi size={14} className={`shrink-0 ${dark ? 'text-sky-300' : 'text-amber-700'}`} />
                        <span className="min-w-0 flex-1 truncate font-mono text-[13px]" title={url}>
                          {url}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopy(url)}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                            copiedUrl === url
                              ? 'bg-emerald-600 text-white'
                              : dark
                                ? 'bg-sky-600 text-white hover:bg-sky-500'
                                : 'bg-amber-700 text-white hover:bg-amber-800'
                          }`}
                        >
                          {copiedUrl === url ? <CheckCheck size={13} /> : <Copy size={13} />}
                          {copiedUrl === url ? '已复制' : '复制'}
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className={`flex items-start gap-1.5 text-xs ${muted}`}>
                    <WifiOff size={13} className="mt-0.5 shrink-0" />
                    <span>
                      未检测到局域网地址。请确认电脑已连接 Wi-Fi / 路由器，并关闭防火墙对端口{' '}
                      <span className="font-mono">{serverInfo?.port ?? '3456'}</span> 的拦截后点击「刷新」。
                    </span>
                  </div>
                )}

                {serverInfo && (
                  <div className={`mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] ${muted}`}>
                    <span className="inline-flex items-center gap-1">
                      <Globe size={11} /> 端口 <span className="font-mono">{serverInfo.port}</span>
                    </span>
                    <span className="truncate" title={serverInfo.dataDir}>
                      数据目录：<span className="font-mono">{serverInfo.dataDir}</span>
                    </span>
                  </div>
                )}
                {infoError && serverInfo && (
                  <div className={`mt-2 text-[11px] ${dark ? 'text-rose-300' : 'text-rose-600'}`}>
                    {infoError}
                  </div>
                )}
              </div>

              {/* Tablet usage guide */}
              <div className={`rounded-xl border p-3.5 ${panelBg}`}>
                <div className={`mb-2 flex items-center gap-1.5 text-xs font-semibold ${muted}`}>
                  <Smartphone size={13} /> 安卓平板使用指引
                </div>
                <ol className={`list-decimal space-y-1.5 pl-4 text-xs leading-relaxed ${dark ? 'text-slate-300' : 'text-stone-600'}`}>
                  <li>
                    确保<b>安卓平板与这台电脑连接同一个 Wi-Fi</b>，且电脑端 StudyReader 服务正在运行。
                  </li>
                  <li>
                    在平板浏览器（Chrome / Edge / 系统浏览器）地址栏中打开上方的局域网地址，例如{' '}
                    <span className="font-mono">{serverInfo?.lanUrls[0] ?? 'http://192.168.x.x:3456'}</span>
                    ，即可直接同步阅读本机所有 PDF、摘录与闪卡。
                  </li>
                  <li>
                    在浏览器菜单中点击<b>「添加到主屏幕」</b>（Chrome 菜单 → 添加到主屏幕 / 安装应用），以独立全屏模式启动。
                  </li>
                  <li>
                    全屏后可横屏使用手写笔在 PDF 上圈画批注；点击顶部面板按钮可一键收起右侧栏，获得沉浸式手写阅读体验。
                  </li>
                </ol>
                <div className={`mt-2.5 flex items-start gap-1.5 rounded-lg border px-2.5 py-2 text-[11px] ${dark ? 'border-slate-700 text-slate-400' : 'border-stone-200 text-stone-500'}`}>
                  <Info size={12} className="mt-0.5 shrink-0" />
                  <span>
                    提示：若平板无法打开，请在 Windows 防火墙中允许 Node.js 的「专用网络」访问，并确认路由器未开启「AP 隔离」。
                  </span>
                </div>
              </div>

              {serverInfo?.lanUrls[0] && (
                <div className="flex justify-end">
                  <a
                    href={serverInfo.lanUrls[0]}
                    target="_blank"
                    rel="noreferrer"
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium ${
                      dark
                        ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                    }`}
                  >
                    <ExternalLink size={13} /> 在当前设备新窗口打开
                  </a>
                </div>
              )}
            </div>
          )}

          {section === 'update' && (
            <div className="space-y-3.5">
              <div className={`rounded-[14px] border p-4 ${panelBg}`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[14px] font-semibold">philosophique</div>
                    <div className={`mt-0.5 text-[12px] ${muted}`}>
                      当前版本：<span className="font-mono font-medium">v{APP_VERSION}</span>
                      {' · '}
                      {isStandaloneMobileRuntime() ? 'Android 平板端' : 'Windows 桌面端'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={updateChecking}
                    onClick={() => void runUpdateCheck()}
                    className="updf-ai-btn inline-flex h-[32px] items-center gap-1.5 rounded-full px-3.5 text-[12px] font-medium disabled:opacity-50"
                  >
                    <RefreshCw size={12.5} className={updateChecking ? 'animate-spin' : ''} />
                    <span>{updateChecking ? '检查中…' : '检查新版本'}</span>
                  </button>
                </div>

                {updateError && (
                  <div className="mt-3 rounded-[10px] border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-400">
                    {updateError}
                  </div>
                )}

                {updateResult && (
                  <div
                    className={`mt-3.5 space-y-3 rounded-[12px] border p-3.5 ${
                      updateResult.hasUpdate
                        ? 'border-[var(--sr-accent)]/45 bg-[var(--sr-accent)]/8'
                        : dark
                          ? 'border-white/[0.08] bg-white/[0.03]'
                          : 'border-black/[0.06] bg-black/[0.02]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold">
                        {updateResult.hasUpdate
                          ? `发现新版本 v${updateResult.latestVersion}`
                          : `当前已是最新版本 (v${updateResult.latestVersion})`}
                      </span>
                      <a
                        href={updateResult.htmlUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--sr-accent)] hover:underline"
                      >
                        <span>GitHub 发布页</span>
                        <ExternalLink size={11.5} />
                      </a>
                    </div>

                    {updateResult.notes && (
                      <div
                        className={`max-h-[160px] overflow-y-auto whitespace-pre-wrap rounded-[9px] p-2.5 text-[12px] leading-relaxed ${
                          dark ? 'bg-black/25 text-[#d1d1d6]' : 'bg-white/80 text-[#3a3a3c]'
                        }`}
                      >
                        {updateResult.notes}
                      </div>
                    )}

                    {/* Direct & China-Mirror Download Buttons for Android APK & Windows EXE */}
                    <div className="flex flex-wrap gap-2">
                      {updateResult.apkAsset && (
                        <>
                          {canSelfUpdateAndroid && updateResult.hasUpdate && (
                            <>
                              {apkNeedsPermission ? (
                                <button
                                  type="button"
                                  disabled={winUpdating}
                                  onClick={() => void retryInstallCachedApk()}
                                  className="updf-ai-btn inline-flex h-[32px] items-center gap-1.5 rounded-[9px] px-3 text-[12px] font-medium disabled:opacity-50"
                                >
                                  <Download size={13} />
                                  <span>安装已下载更新</span>
                                </button>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    disabled={winUpdating}
                                    onClick={() =>
                                      void startAndroidSelfUpdate(
                                        updateResult.apkAsset!.mirrorUrl,
                                        updateResult.latestVersion
                                      )
                                    }
                                    className="updf-ai-btn inline-flex h-[32px] items-center gap-1.5 rounded-[9px] px-3 text-[12px] font-medium disabled:opacity-50"
                                  >
                                    <Download size={13} />
                                    <span>
                                      {winUpdating ? '更新中…' : '应用内一键更新（加速）'}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={winUpdating}
                                    onClick={() =>
                                      void startAndroidSelfUpdate(
                                        updateResult.apkAsset!.downloadUrl,
                                        updateResult.latestVersion
                                      )
                                    }
                                    className={`inline-flex h-[32px] items-center gap-1.5 rounded-[9px] px-3 text-[12px] font-medium disabled:opacity-50 ${btnOutlineCls}`}
                                  >
                                    <Download size={13} />
                                    <span>直连更新</span>
                                  </button>
                                </>
                              )}
                            </>
                          )}
                          <a
                            href={updateResult.apkAsset.downloadUrl}
                            target="_blank"
                            rel="noreferrer"
                            className={`inline-flex h-[32px] items-center gap-1.5 rounded-[9px] px-3 text-[12px] font-medium ${
                              canSelfUpdateAndroid && updateResult.hasUpdate ? btnOutlineCls : 'updf-ai-btn'
                            }`}
                          >
                            <Download size={13} />
                            <span>
                              APK ({(updateResult.apkAsset.size / 1024 / 1024).toFixed(1)} MB)
                            </span>
                          </a>
                          <a
                            href={updateResult.apkAsset.mirrorUrl}
                            target="_blank"
                            rel="noreferrer"
                            className={`inline-flex h-[32px] items-center gap-1.5 rounded-[9px] px-3 text-[12px] font-medium ${btnOutlineCls}`}
                          >
                            <Download size={13} />
                            <span>加速下载 APK</span>
                          </a>
                        </>
                      )}

                      {updateResult.winAsset && (
                        <>
                          {canSelfUpdateWindows && updateResult.hasUpdate && (
                            <>
                              <button
                                type="button"
                                disabled={winUpdating}
                                onClick={() =>
                                  void startWindowsSelfUpdate(
                                    updateResult.winAsset!.mirrorUrl,
                                    updateResult.latestVersion
                                  )
                                }
                                className="updf-ai-btn inline-flex h-[32px] items-center gap-1.5 rounded-[9px] px-3 text-[12px] font-medium disabled:opacity-50"
                              >
                                <Download size={13} />
                                <span>
                                  {winUpdating ? '更新中…' : '一键更新并重启（国内加速）'}
                                </span>
                              </button>
                              <button
                                type="button"
                                disabled={winUpdating}
                                onClick={() =>
                                  void startWindowsSelfUpdate(
                                    updateResult.winAsset!.downloadUrl,
                                    updateResult.latestVersion
                                  )
                                }
                                className={`inline-flex h-[32px] items-center gap-1.5 rounded-[9px] px-3 text-[12px] font-medium disabled:opacity-50 ${btnOutlineCls}`}
                              >
                                <Download size={13} />
                                <span>直连一键更新</span>
                              </button>
                            </>
                          )}
                          <a
                            href={updateResult.winAsset.downloadUrl}
                            target="_blank"
                            rel="noreferrer"
                            className={`inline-flex h-[32px] items-center gap-1.5 rounded-[9px] px-3 text-[12px] font-medium ${btnOutlineCls}`}
                          >
                            <Download size={13} />
                            <span>
                              下载 Windows 安装包 (
                              {(updateResult.winAsset.size / 1024 / 1024).toFixed(1)} MB)
                            </span>
                          </a>
                          <a
                            href={updateResult.winAsset.mirrorUrl}
                            target="_blank"
                            rel="noreferrer"
                            className={`inline-flex h-[32px] items-center gap-1.5 rounded-[9px] px-3 text-[12px] font-medium ${btnOutlineCls}`}
                          >
                            <Download size={13} />
                            <span>国内加速下载安装包</span>
                          </a>
                        </>
                      )}
                    </div>

                    {apkNotice && (
                      <div className="rounded-[9px] bg-[var(--sr-accent)]/12 px-3 py-2 text-[11.5px] text-[var(--sr-accent)]">
                        {apkNotice}
                      </div>
                    )}

                    {winUpdateProgress && (
                      <div className="space-y-1.5 pt-1">
                        <div className="flex items-center justify-between text-[11.5px] opacity-85">
                          <span>
                            {winUpdateProgress.stage === 'permission'
                              ? '下载完成，请允许安装未知应用…'
                              : winUpdateProgress.stage === 'installing'
                                ? canSelfUpdateAndroid
                                  ? '校验通过，正在唤起系统安装器…'
                                  : '校验通过，正在静默升级并自动重启…'
                                : `正在下载更新… ${winUpdateProgress.pct}%`}
                          </span>
                          {winUpdateProgress.total > 0 && (
                            <span className="tabular-nums">
                              {(winUpdateProgress.received / 1024 / 1024).toFixed(1)} /{' '}
                              {(winUpdateProgress.total / 1024 / 1024).toFixed(1)} MB
                            </span>
                          )}
                        </div>
                        <div className={`h-1.5 w-full overflow-hidden rounded-full ${dark ? 'bg-white/10' : 'bg-black/10'}`}>
                          <div
                            className="h-full rounded-full bg-[var(--sr-accent)] transition-all duration-150"
                            style={{ width: `${winUpdateProgress.pct}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className={`mt-3 text-[11.5px] leading-relaxed ${muted}`}>
                  所有版本均采用同一套固定发布签名，平板下载新版 APK 后直接覆盖安装即可升级，本地书籍、笔记、脑图与 FSRS 复习进度不会丢失。
                </div>
                <div className="mt-2">
                  <a
                    href={GITHUB_RELEASES_PAGE}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--sr-accent)] hover:underline"
                  >
                    <ExternalLink size={12} />
                    <span>打开 GitHub 全平台下载中心 ({GITHUB_RELEASES_PAGE})</span>
                  </a>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
