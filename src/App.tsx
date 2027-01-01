import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Cloud,
  Copy,
  Download,
  FileText,
  FolderOpen,
  Home,
  Layers,
  Loader2,
  Monitor,
  Moon,
  Network,
  Pause,
  Play,
  Quote,
  Settings2,
  Sparkles,
  Sun,
  Timer,
  X,
} from 'lucide-react';
import type {
  ActiveJumpTarget,
  AiSettings,
  BacklinkAnchor,
  Excerpt,
  Flashcard,
  GoogleDriveSettings,
  MindmapDraftNode,
  StudyDoc,
  StudySet,
  SyncResult,
  TranslateLookupResult,
  UiTheme,
  WebDavSyncSettings,
} from '../shared/types';
import { api } from './api/client';
import { createInitialSm2, ensureFsrsReady, scheduleSm2, ReviewRating } from './utils/sm2';
import {
  copyMarkdownText,
  downloadMarkdownFile,
  exportNotesToMarkdown,
} from './utils/markdownExport';
import {
  filterSupportedFolderFiles,
  getFolderNameFromFiles,
} from './utils/folderImport';
import { PdfLibraryPage, StudySetsPage, type DocRef } from './components/HomeViews';
import CreateStudySetFromLibraryModal from './components/CreateStudySetFromLibraryModal';
import HomeDashboard from './components/HomeDashboard';
import PdfWorkspace from './components/PdfWorkspace';
import MindmapStudio from './components/MindmapStudio';
import ExcerptList from './components/ExcerptList';
import FlashcardStudio from './components/FlashcardStudio';
import ReviewMode from './components/ReviewMode';
import AiStudyPanel from './components/AiStudyPanel';
import GoogleDrivePage from './components/GoogleDrivePage';
import SettingsModal, { ServerInfo, SettingsSection } from './components/SettingsModal';
import {
  PomodoroFinishToast,
  PomodoroPopover,
  formatMmSs,
  usePomodoroTimer,
} from './components/PomodoroWidget';
import { BraunPomodoroStrip } from './components/MicroPrimitives';
import {
  DEFAULT_UI_PREFS,
  applyUiPreferencesToDom,
  loadUiPreferences,
  saveUiPreferences,
  type ThemePref,
  type UiPreferences,
} from './utils/uiPreferences';
import { getDisplayStudySetName, isSystemStandaloneShelf } from './utils/studySetHelpers';
import { checkForAppUpdate, type UpdateCheckResult } from './utils/appUpdater';
import {
  consumeNativeLaunchActions,
  isAndroidNativeApp,
  readSharedImportAsFile,
  syncAndroidHomeWidgets,
} from './platform/androidWidgets';

const NOTES_WIDTH_KEY = 'studyreader.readerNotesWidth';
const DEFAULT_NOTES_WIDTH = 320;
const MIN_NOTES_WIDTH = 240;
const MAX_NOTES_WIDTH = 520;
const DRAWER_BREAKPOINT = 1024;

type HomeSection = 'home' | 'pdfs' | 'studysets' | 'gdrive' | 'mindmap' | 'excerpts' | 'cards' | 'review' | 'ai';

const SECTION_LABELS: Record<HomeSection, string> = {
  home: '主页',
  pdfs: 'PDF',
  studysets: '学习集',
  gdrive: '云盘',
  mindmap: '脑图',
  excerpts: '批注库',
  cards: '闪卡库',
  review: 'FSRS 复习',
  ai: 'AI 研学',
};

type ToastKind = 'info' | 'success' | 'error';

interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
}

interface CreateExcerptInput {
  anchor: BacklinkAnchor;
  kind: 'crop' | 'text';
  text: string;
  title?: string;
  isTitleOnly?: boolean;
  parentId?: string | null;
  comment?: string;
  cropDataUrl?: string;
  color: string;
  style?: 'highlight' | 'underline';
  tags?: string[];
  createCardImmediately?: boolean;
}

type NewCardPayload = Omit<Flashcard, 'id' | 'studySetId' | 'createdAt' | 'updatedAt'>;

function loadNotesWidth(): number {
  try {
    const raw = window.localStorage.getItem(NOTES_WIDTH_KEY);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n) && n >= MIN_NOTES_WIDTH && n <= MAX_NOTES_WIDTH) return n;
  } catch {
    // ignore
  }
  return DEFAULT_NOTES_WIDTH;
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia(query).matches : false
  );
  useEffect(() => {
    const mql = window.matchMedia(query);
    const handler = () => setMatches(mql.matches);
    handler();
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handler);
      return () => mql.removeEventListener('change', handler);
    }
    mql.addListener(handler);
    return () => mql.removeListener(handler);
  }, [query]);
  return matches;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return String(err || '未知错误');
}

function studySetLastReadAt(set: StudySet): number {
  let maxTs = 0;
  for (const d of set.docs) {
    if (d.lastReadAt && d.lastReadAt > maxTs) maxTs = d.lastReadAt;
  }
  return maxTs;
}

function pickMostRecentStudySetId(list: StudySet[]): string | null {
  if (list.length === 0) return null;
  const sorted = [...list].sort((a, b) => {
    const readDiff = studySetLastReadAt(b) - studySetLastReadAt(a);
    if (readDiff !== 0) return readDiff;
    return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
  });
  return sorted[0].id;
}

export default function App() {
  const systemPrefersDark = useMediaQuery('(prefers-color-scheme: dark)');
  const [uiPrefs, setUiPrefs] = useState<UiPreferences>(loadUiPreferences);
  const themePref = uiPrefs.themePref;
  const theme: UiTheme =
    themePref === 'system' ? (systemPrefersDark ? 'dark' : 'zotero-light') : themePref;
  const dark = theme === 'dark';

  const updateUiPrefs = useCallback((patch: Partial<UiPreferences>) => {
    setUiPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveUiPreferences(next);
      return next;
    });
  }, []);

  const resetUiPrefs = useCallback(() => {
    saveUiPreferences(DEFAULT_UI_PREFS);
    setUiPrefs(DEFAULT_UI_PREFS);
  }, []);

  // Core data
  const [booting, setBooting] = useState(true);
  const [studySets, setStudySets] = useState<StudySet[]>([]);
  const [activeStudySetId, setActiveStudySetId] = useState<string | null>(null);
  const [excerpts, setExcerpts] = useState<Excerpt[]>([]);
  const [flashcards, setFlashcards] = useState<Flashcard[]>([]);
  const [aiSettings, setAiSettings] = useState<AiSettings | null>(null);
  const [, setServerInfo] = useState<ServerInfo | null>(null);

  // 2-Layer Architecture: External Home Shell <-> Standalone Reader Page
  // Land on minimalist Home Dashboard (greeting, pomodoro, study plan, study set nudges)
  const [homeSection, setHomeSection] = useState<HomeSection>('home');
  const [readerDocId, setReaderDocId] = useState<string | null>(null);
  const [readerEntryMode, setReaderEntryMode] = useState<'studyset' | 'single'>('single');
  const [returnSection, setReturnSection] = useState<HomeSection>('home');

  // Standalone Reader optional right annotations pane
  const isNarrow = useMediaQuery(`(max-width: ${DRAWER_BREAKPOINT - 1}px)`);
  const [readerNotesOpen, setReaderNotesOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= DRAWER_BREAKPOINT : false
  );
  const [readerShowAllExcerpts, setReaderShowAllExcerpts] = useState(false);
  const [notesWidth, setNotesWidth] = useState<number>(loadNotesWidth);
  const [draggingSplit, setDraggingSplit] = useState(false);

  // Selection, backlinks, active mindmap parent & card draft
  const [selectedExcerptId, setSelectedExcerptId] = useState<string | null>(null);
  const [activeMindmapParentId, setActiveMindmapParentId] = useState<string | null>(null);
  const [checkedExcerptIds, setCheckedExcerptIds] = useState<string[]>([]);
  const [activeJumpTarget, setActiveJumpTarget] = useState<ActiveJumpTarget | null>(null);
  const [draftFromExcerpt, setDraftFromExcerpt] = useState<Excerpt | null>(null);
  const jumpNonceRef = useRef(0);

  // Settings modal & Cloud Sync (Jianguoyun WebDAV + Google Drive)
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('appearance');
  const [availableUpdate, setAvailableUpdate] = useState<UpdateCheckResult | null>(null);

  // Silently check GitHub Releases once shortly after startup
  useEffect(() => {
    const timer = window.setTimeout(() => {
      checkForAppUpdate()
        .then((res) => {
          if (res.hasUpdate) setAvailableUpdate(res);
        })
        .catch(() => {});
    }, 3500);
    return () => window.clearTimeout(timer);
  }, []);
  const [syncSettings, setSyncSettings] = useState<WebDavSyncSettings | null>(null);
  const [gdriveSettings, setGdriveSettings] = useState<GoogleDriveSettings | null>(null);
  const [syncing, setSyncing] = useState(false);

  // Global Pomodoro Focus Timer & AI Agent Prompt Signal
  const [sidebarPomodoroOpen, setSidebarPomodoroOpen] = useState(false);
  const [createSetFromLibOpen, setCreateSetFromLibOpen] = useState(false);
  const [createSetFromLibInitial, setCreateSetFromLibInitial] = useState<DocRef[] | undefined>(undefined);
  const openCreateStudySetFromLibrary = useCallback((initial?: DocRef[]) => {
    setCreateSetFromLibInitial(initial && initial.length > 0 ? initial : undefined);
    setCreateSetFromLibOpen(true);
  }, []);
  const [agentPromptSignal, setAgentPromptSignal] = useState<{
    prompt: string;
    nonce: number;
  } | null>(null);

  // Toast
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastSeqRef = useRef(0);
  const toastTimersRef = useRef<Map<number, number>>(new Map());

  const dismissToast = useCallback((id: number) => {
    const t = toastTimersRef.current.get(id);
    if (t !== undefined) {
      window.clearTimeout(t);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, kind: ToastKind = 'info', durationMs = 2600) => {
      const id = ++toastSeqRef.current;
      setToasts((prev) => [...prev.slice(-2), { id, kind, message }]);
      const timer = window.setTimeout(() => dismissToast(id), durationMs);
      toastTimersRef.current.set(id, timer);
    },
    [dismissToast]
  );

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      timers.clear();
    };
  }, []);

  useEffect(() => {
    applyUiPreferencesToDom(uiPrefs, theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#161618' : '#f2f2f2');
  }, [uiPrefs, theme, dark]);

  const cycleThemePref = useCallback(() => {
    setUiPrefs((prev) => {
      const nextPref: ThemePref =
        prev.themePref === 'system' ? 'dark' : prev.themePref === 'dark' ? 'zotero-light' : 'system';
      const next = { ...prev, themePref: nextPref };
      saveUiPreferences(next);
      const label =
        nextPref === 'system'
          ? `跟随系统（当前${systemPrefersDark ? '深色' : '浅色'}）`
          : nextPref === 'dark'
            ? '深色模式（PDF 自动反色）'
            : '浅色模式';
      showToast(`外观已切换：${label}`, 'info', 2000);
      return next;
    });
  }, [systemPrefersDark, showToast]);

  useEffect(() => {
    try {
      window.localStorage.setItem(NOTES_WIDTH_KEY, String(Math.round(notesWidth)));
    } catch {
      // ignore
    }
  }, [notesWidth]);

  const reloadAllFromServer = useCallback(async () => {
    try {
      const list = await api.listStudySets();
      setStudySets(list);
      const targetSetId =
        activeStudySetId && list.some((s) => s.id === activeStudySetId)
          ? activeStudySetId
          : list[0]?.id ?? null;
      if (targetSetId !== activeStudySetId) {
        setActiveStudySetId(targetSetId);
      }
      if (targetSetId) {
        const [exList, cardList] = await Promise.all([
          api.listExcerpts(targetSetId),
          api.listFlashcards(targetSetId),
        ]);
        setExcerpts(exList);
        setFlashcards(cardList);
      }
    } catch {
      // ignore
    }
  }, [activeStudySetId]);

  // Keep Long-Term Memory, Reading Methods & Study Plans bidirectionally synced
  // between browser localStorage and the backend/Google Drive sync layer.
  const pullCompanionToLocal = useCallback(async () => {
    try {
      const remote = await api.getStudyCompanion();
      if (!remote) return;
      if (remote.memory && (remote.memory.concepts?.length > 0 || remote.memory.openQuestions?.length > 0 || remote.memory.learnerProfile)) {
        localStorage.setItem('philosophique.longTermMemory.v1', JSON.stringify(remote.memory));
      }
      if (remote.readingMethods?.methods?.length > 0) {
        localStorage.setItem('philosophique.readingMethods.v1', JSON.stringify(remote.readingMethods.methods));
        localStorage.setItem('philosophique.readingMethodBindings.v1', JSON.stringify(remote.readingMethods.bindings));
      }
      if (Array.isArray(remote.studyPlans) && remote.studyPlans.length > 0) {
        localStorage.setItem('philosophique.home.studyPlan.v1', JSON.stringify(remote.studyPlans));
      }
      if (remote.aiHome) {
        localStorage.setItem('philosophique.aiHomeState.v1', JSON.stringify(remote.aiHome));
        window.dispatchEvent(new CustomEvent('sr:ai-home-updated', { detail: remote.aiHome }));
      }
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    void pullCompanionToLocal();
    let timer: number | null = null;
    const onDirty = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        try {
          const read = <T,>(k: string, fb: T): T => {
            const raw = localStorage.getItem(k);
            return raw ? (JSON.parse(raw) as T) : fb;
          };
          void api.saveStudyCompanion({
            memory: read('philosophique.longTermMemory.v1', {
              includeInAiChat: true,
              learnerProfile: '',
              concepts: [],
              openQuestions: [],
              updatedAt: Date.now(),
            }),
            readingMethods: {
              methods: read('philosophique.readingMethods.v1', []),
              bindings: read('philosophique.readingMethodBindings.v1', {
                globalId: null,
                bySetId: {},
                byDocId: {},
              }),
              updatedAt: Date.now(),
            },
            studyPlans: read('philosophique.home.studyPlan.v1', []),
            aiHome: read('philosophique.aiHomeState.v1', undefined),
          });
        } catch {
          // ignore
        }
      }, 800);
    };
    window.addEventListener('sr:companion-dirty', onDirty);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener('sr:companion-dirty', onDirty);
    };
  }, [pullCompanionToLocal]);

  const handleTriggerSync = useCallback(
    async (silent = false) => {
      if (syncing) return;
      const [webdavCfg, gdCfg] = await Promise.all([
        syncSettings ? Promise.resolve(syncSettings) : api.getSyncSettings().catch(() => null),
        gdriveSettings ? Promise.resolve(gdriveSettings) : api.getGoogleDriveSettings().catch(() => null),
      ]);
      const hasWebDav = Boolean(webdavCfg?.username?.trim() && webdavCfg?.password?.trim());
      const hasGdrive = Boolean(gdCfg?.connected);

      if (!hasWebDav && !hasGdrive) {
        if (!silent) {
          setSettingsSection('gdrive');
          setSettingsOpen(true);
          showToast('请先绑定 Google Drive 或坚果云', 'info');
        }
        return;
      }

      setSyncing(true);
      try {
        const notices: string[] = [];
        if (hasGdrive) {
          const res = await api.syncGoogleDriveNow();
          setGdriveSettings((prev) =>
            prev ? { ...prev, lastSyncedAt: res.syncedAt, lastSyncSummary: res.summary } : prev
          );
          notices.push(
            res.updatedProgressDocs > 0
              ? `Google Drive 已更新 ${res.updatedProgressDocs} 本书进度`
              : 'Google Drive 已同步'
          );
        }
        if (hasWebDav) {
          const res = await api.syncNow();
          setSyncSettings((prev) =>
            prev ? { ...prev, lastSyncedAt: res.syncedAt, lastSyncSummary: res.summary } : prev
          );
          notices.push('坚果云已同步');
        }
        await reloadAllFromServer();
        if (!silent) {
          showToast(notices.join(' · '), 'success');
        }
      } catch (err) {
        if (!silent) {
          showToast(`同步失败：${errorMessage(err)}`, 'error', 4500);
        }
      } finally {
        setSyncing(false);
      }
    },
    [syncing, syncSettings, gdriveSettings, reloadAllFromServer, showToast]
  );

  const handleSyncCompleted = useCallback(
    async (res: SyncResult) => {
      setSyncSettings((prev) =>
        prev ? { ...prev, lastSyncedAt: res.syncedAt, lastSyncSummary: res.summary } : prev
      );
      await reloadAllFromServer();
      showToast('坚果云双向同步完成', 'success');
    },
    [reloadAllFromServer, showToast]
  );

  // Initial load
  useEffect(() => {
    let cancelled = false;
    void ensureFsrsReady();

    Promise.allSettled([
      api.listStudySets(),
      api.getServerInfo(),
      api.getAiSettings(),
      api.getSyncSettings(),
      api.getGoogleDriveSettings(),
    ]).then(([setsRes, infoRes, aiRes, syncRes, gdRes]) => {
      if (cancelled) return;
      if (infoRes.status === 'fulfilled') setServerInfo(infoRes.value);
      if (aiRes.status === 'fulfilled') setAiSettings(aiRes.value);
      if (gdRes.status === 'fulfilled') {
        setGdriveSettings(gdRes.value);
        if (gdRes.value.connected && gdRes.value.autoSync) {
          api
            .syncGoogleDriveNow()
            .then(async (res) => {
              if (cancelled) return;
              setGdriveSettings((prev) =>
                prev ? { ...prev, lastSyncedAt: res.syncedAt, lastSyncSummary: res.summary } : prev
              );
              const fresh = await api.listStudySets();
              if (!cancelled) setStudySets(fresh);
              await pullCompanionToLocal();
            })
            .catch(() => {});
        }
      }
      if (syncRes.status === 'fulfilled') {
        setSyncSettings(syncRes.value);
        // Silent auto-sync on app launch if configured & enabled
        if (
          syncRes.value.enabled &&
          syncRes.value.autoSync &&
          syncRes.value.username?.trim() &&
          syncRes.value.password?.trim()
        ) {
          api
            .syncNow()
            .then(async (res) => {
              if (cancelled) return;
              setSyncSettings((prev) =>
                prev ? { ...prev, lastSyncedAt: res.syncedAt, lastSyncSummary: res.summary } : prev
              );
              const fresh = await api.listStudySets();
              if (!cancelled) setStudySets(fresh);
              await pullCompanionToLocal();
            })
            .catch(() => {});
        }
      }

      if (setsRes.status === 'fulfilled') {
        const list = setsRes.value;
        setStudySets(list);
        const preferred = pickMostRecentStudySetId(list);
        if (preferred) setActiveStudySetId(preferred);
      } else {
        showToast(`读取文库失败：${errorMessage(setsRes.reason)}`, 'error', 5000);
      }
      setBooting(false);
    });
    return () => {
      cancelled = true;
    };
  }, [showToast, pullCompanionToLocal]);

  // Periodic background auto-sync every 3 minutes when either cloud sync is enabled
  useEffect(() => {
    const webdavAuto = Boolean(
      syncSettings?.enabled && syncSettings?.autoSync && syncSettings.username && syncSettings.password
    );
    const gdriveAuto = Boolean(gdriveSettings?.connected && gdriveSettings?.autoSync);
    if (!webdavAuto && !gdriveAuto) return;
    const timer = window.setInterval(() => {
      void handleTriggerSync(true);
    }, 180_000);
    return () => window.clearInterval(timer);
  }, [syncSettings, gdriveSettings, handleTriggerSync]);

  // Debounced instant cloud upload after importing a file or creating a study set
  const instantSyncTimerRef = useRef<number | null>(null);
  const handleTriggerSyncRef = useRef(handleTriggerSync);
  handleTriggerSyncRef.current = handleTriggerSync;
  const scheduleInstantCloudSync = useCallback(
    (toastLabel?: string) => {
      const webdavAuto = Boolean(
        syncSettings?.enabled && syncSettings?.autoSync && syncSettings.username && syncSettings.password
      );
      const gdriveAuto = Boolean(gdriveSettings?.connected && gdriveSettings?.autoSync);
      if (!webdavAuto && !gdriveAuto) return;
      if (instantSyncTimerRef.current !== null) {
        window.clearTimeout(instantSyncTimerRef.current);
      }
      instantSyncTimerRef.current = window.setTimeout(() => {
        instantSyncTimerRef.current = null;
        void handleTriggerSyncRef
          .current(true)
          .then(() => {
            if (toastLabel) showToast(toastLabel, 'success', 2600);
          })
          .catch(() => {});
      }, 1500);
    },
    [syncSettings, gdriveSettings, showToast]
  );

  useEffect(() => {
    return () => {
      if (instantSyncTimerRef.current !== null) {
        window.clearTimeout(instantSyncTimerRef.current);
      }
    };
  }, []);

  // Push latest recent books & study sets to Android translucent home-screen widgets
  useEffect(() => {
    if (booting || !isAndroidNativeApp()) return;
    const timer = window.setTimeout(() => {
      void syncAndroidHomeWidgets(studySets);
    }, 850);
    return () => window.clearTimeout(timer);
  }, [booting, studySets]);

  const widgetQuickImportInputRef = useRef<HTMLInputElement | null>(null);

  // Load excerpts & flashcards when active Study Set changes
  const activeSetLoadSeqRef = useRef(0);
  useEffect(() => {
    const seq = ++activeSetLoadSeqRef.current;
    if (!activeStudySetId) {
      setExcerpts([]);
      setFlashcards([]);
      setSelectedExcerptId(null);
      setCheckedExcerptIds([]);
      return;
    }

    setSelectedExcerptId(null);
    setCheckedExcerptIds([]);
    setDraftFromExcerpt(null);
    setActiveJumpTarget(null);

    Promise.all([api.listExcerpts(activeStudySetId), api.listFlashcards(activeStudySetId)])
      .then(([exList, cardList]) => {
        if (seq !== activeSetLoadSeqRef.current) return;
        setExcerpts(exList);
        setFlashcards(cardList);
      })
      .catch((err) => {
        if (seq !== activeSetLoadSeqRef.current) return;
        showToast(`加载学习集数据失败：${errorMessage(err)}`, 'error');
      });
  }, [activeStudySetId, showToast]);

  const activeStudySet = useMemo(
    () => studySets.find((s) => s.id === activeStudySetId) ?? null,
    [studySets, activeStudySetId]
  );

  // Dedicated standalone PDF shelf so importing from PDF entry never pollutes multi-doc Study Sets
  const standaloneSetId = useMemo(() => {
    const found =
      studySets.find((s) => s.description === '__standalone_pdf__') ??
      studySets.find((s) => isSystemStandaloneShelf(s));
    return found?.id ?? studySets[0]?.id ?? null;
  }, [studySets]);

  const userStudySetCount = useMemo(
    () => studySets.filter((s) => !isSystemStandaloneShelf(s)).length,
    [studySets]
  );

  const ensureStandalonePdfSetId = useCallback(async (): Promise<string> => {
    // Always check fresh server/local storage state so stale React closures NEVER spawn duplicate "单本 PDF" shelves!
    const fresh = await api.listStudySets().catch(() => studySets);
    const found =
      fresh.find((s) => s.description === '__standalone_pdf__') ??
      fresh.find((s) => isSystemStandaloneShelf(s));
    if (found) {
      setStudySets(fresh);
      return found.id;
    }
    const created = await api.createStudySet('单本 PDF', '__standalone_pdf__');
    setStudySets((prev) => (prev.some((s) => s.id === created.id) ? prev : [...prev, created]));
    return created.id;
  }, [studySets]);

  const activeReaderDoc = useMemo(
    () => activeStudySet?.docs.find((d) => d.id === readerDocId) ?? null,
    [activeStudySet, readerDocId]
  );

  const pomodoro = usePomodoroTimer({
    studySetId: activeStudySet?.id,
    studySetName: activeStudySet?.name,
    docId: activeReaderDoc?.id,
    docTitle: activeReaderDoc?.title || activeReaderDoc?.filename,
    excerptsCount: excerpts.length,
  });

  const handleTriggerPomodoroRecap = useCallback(() => {
    const b = pomodoro.finishedBanner;
    pomodoro.dismissFinishedBanner();
    setReaderDocId(null);
    setHomeSection('ai');
    const targetName = b?.docTitle || b?.studySetName || activeStudySet?.name || '当前学习集';
    setAgentPromptSignal({
      prompt: `我刚刚完成了一轮 ${b?.durationMinutes ?? 25} 分钟专注阅读（${targetName}）。请结合我最近的摘录与查词生词本，为我简明总结本轮核心收获，并顺手把关键知识点或未制卡生词做成 3-5 张 FSRS 闪卡。`,
      nonce: Date.now(),
    });
  }, [pomodoro, activeStudySet]);

  // Due flashcard counter
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const dueCount = useMemo(
    () => flashcards.filter((c) => c.sm2.dueAt <= nowTick).length,
    [flashcards, nowTick]
  );

  const aiConfigured =
    !!aiSettings && aiSettings.baseUrl.trim().length > 0 && aiSettings.model.trim().length > 0;

  // ---------------------------------------------------------------------------
  // Enter / Exit Standalone PDF Reader Page
  // ---------------------------------------------------------------------------
  const touchDocLastRead = useCallback((setId: string | null, docId: string) => {
    if (!setId || !docId) return;
    const now = Date.now();
    setStudySets((prev) =>
      prev.map((s) =>
        s.id === setId
          ? {
              ...s,
              updatedAt: now,
              docs: s.docs.map((d) => (d.id === docId ? { ...d, lastReadAt: now } : d)),
            }
          : s
      )
    );
    void api.updateDocMeta(setId, docId, { lastReadAt: now }).catch(() => {});
  }, []);

  const openStandaloneReader = useCallback(
    (
      docId: string,
      fromSection?: HomeSection,
      mode: 'studyset' | 'single' = 'studyset',
      explicitSetId?: string
    ) => {
      touchDocLastRead(explicitSetId ?? activeStudySetId, docId);
      setReturnSection(fromSection ?? homeSection);
      setReaderEntryMode(mode);
      setReaderDocId(docId);
    },
    [homeSection, activeStudySetId, touchDocLastRead]
  );

  const openStudySetWorkspace = useCallback(
    (setId: string) => {
      const target = studySets.find((s) => s.id === setId);
      if (!target || target.docs.length === 0) return;
      if (setId !== activeStudySetId) setActiveStudySetId(setId);
      setReturnSection('studysets');
      setReaderEntryMode('studyset');
      // Open the most recently read document first, while all docs in this Study Set appear in top tabs!
      const sorted = [...target.docs].sort(
        (a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0) || (b.addedAt ?? 0) - (a.addedAt ?? 0)
      );
      const firstId = sorted[0].id;
      touchDocLastRead(setId, firstId);
      setReaderDocId(firstId);
    },
    [studySets, activeStudySetId, touchDocLastRead]
  );

  const exitStandaloneReader = useCallback(() => {
    setReaderDocId(null);
    setHomeSection(returnSection);
  }, [returnSection]);

  // ---------------------------------------------------------------------------
  // StudySet CRUD
  // ---------------------------------------------------------------------------
  const handleSelectStudySet = useCallback((setId: string) => {
    setActiveStudySetId(setId);
    setReaderDocId(null);
  }, []);

  const handleCreateStudySet = useCallback(
    async (name: string) => {
      try {
        const created = await api.createStudySet(name);
        setStudySets((prev) => [...prev, created]);
        setActiveStudySetId(created.id);
        showToast(`已新建学习集「${created.name}」`, 'success');
      } catch (err) {
        showToast(`创建失败：${errorMessage(err)}`, 'error');
      }
    },
    [showToast]
  );

  const handleRenameStudySet = useCallback(
    async (setId: string, name: string) => {
      try {
        const updated = await api.updateStudySet(setId, { name });
        setStudySets((prev) => prev.map((s) => (s.id === setId ? { ...s, ...updated } : s)));
      } catch (err) {
        showToast(`重命名失败：${errorMessage(err)}`, 'error');
      }
    },
    [showToast]
  );

  const deleteStudySetsPreservingDocs = useCallback(
    async (setIds: string[]) => {
      if (setIds.length === 0) return;
      const doomedIds = new Set(setIds);
      const doomedSets = studySets.filter((s) => doomedIds.has(s.id));
      const hasAnyDocsToRescue = doomedSets.some((s) => s.docs.length > 0);

      // Find a surviving standalone PDF shelf (not being deleted), checking fresh storage to avoid duplicates
      let rescueSetId: string | null = null;
      const freshBefore = await api.listStudySets().catch(() => studySets);
      const survivingSets = freshBefore.filter((s) => !doomedIds.has(s.id));
      const survivingStandalone =
        survivingSets.find((s) => s.description === '__standalone_pdf__') ??
        survivingSets.find((s) => isSystemStandaloneShelf(s));

      if (survivingStandalone) {
        rescueSetId = survivingStandalone.id;
      } else if (hasAnyDocsToRescue || survivingSets.length === 0) {
        const created = await api.createStudySet('单本 PDF', '__standalone_pdf__');
        rescueSetId = created.id;
      }

      // Safely preserve EVERY PDF & document before dissolving the Study Set(s)
      let rescuedDocs = 0;
      if (rescueSetId) {
        for (const doomed of doomedSets) {
          if (doomed.id === rescueSetId) continue;
          for (const doc of doomed.docs) {
            try {
              await api.moveDoc(doomed.id, doc.id, rescueSetId);
              rescuedDocs += 1;
            } catch {
              // continue rescuing other docs
            }
          }
        }
      }

      let deletedCount = 0;
      for (const id of setIds) {
        if (id === rescueSetId) continue;
        try {
          await api.deleteStudySet(id);
          deletedCount += 1;
        } catch {
          // continue deleting remaining sets
        }
      }

      const fresh = await api.listStudySets();
      setStudySets(fresh);
      if (activeStudySetId && doomedIds.has(activeStudySetId)) {
        setActiveStudySetId(rescueSetId ?? fresh[0]?.id ?? null);
        setReaderDocId(null);
      }

      if (rescuedDocs > 0) {
        showToast(
          deletedCount > 1
            ? `已删除 ${deletedCount} 个学习集（${rescuedDocs} 份文档已保留在「PDF」书架中）`
            : `已删除学习集（${rescuedDocs} 份文档已保留在「PDF」书架中）`,
          'success',
          3400
        );
      } else {
        showToast(deletedCount > 1 ? `已批量删除 ${deletedCount} 个学习集` : '已删除学习集', 'info');
      }
    },
    [studySets, activeStudySetId, showToast]
  );

  const handleDeleteStudySet = useCallback(
    async (setId: string) => {
      try {
        await deleteStudySetsPreservingDocs([setId]);
      } catch (err) {
        showToast(`删除失败：${errorMessage(err)}`, 'error');
      }
    },
    [deleteStudySetsPreservingDocs, showToast]
  );

  const handleDeleteStudySets = useCallback(
    async (setIds: string[]) => {
      try {
        await deleteStudySetsPreservingDocs(setIds);
      } catch (err) {
        showToast(`批量删除失败：${errorMessage(err)}`, 'error');
      }
    },
    [deleteStudySetsPreservingDocs, showToast]
  );

  // ---------------------------------------------------------------------------
  // Document CRUD
  // ---------------------------------------------------------------------------
  const handleCreateStudySetFromFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const firstTitle =
        files[0].name
          .replace(/\.(pdf|epub|docx|md|markdown|txt|html|htm)$/i, '')
          .trim() || '未命名学习集';
      try {
        const created = await api.createStudySet(firstTitle);
        const uploadedDocs: StudyDoc[] = [];
        for (const f of files) {
          try {
            const doc = await api.uploadPdf(created.id, f);
            uploadedDocs.push(doc);
          } catch (err) {
            showToast(`导入「${f.name}」失败：${errorMessage(err)}`, 'error');
          }
        }
        const finalSet: StudySet = {
          ...created,
          docs: uploadedDocs,
          updatedAt: Date.now(),
        };
        setStudySets((prev) => [...prev, finalSet]);
        setActiveStudySetId(finalSet.id);
        showToast(`已创建学习集「${finalSet.name}」（${uploadedDocs.length} 份文档）`, 'success');
        scheduleInstantCloudSync('新学习集已传到云盘');
      } catch (err) {
        showToast(`创建学习集失败：${errorMessage(err)}`, 'error');
      }
    },
    [showToast, scheduleInstantCloudSync]
  );

  const handleUploadPdfToSet = useCallback(
    async (setId: string, file: File, preserveSetName = false): Promise<StudyDoc | null> => {
      try {
        const targetSet = studySets.find((s) => s.id === setId);
        const isStandaloneShelf =
          preserveSetName ||
          targetSet?.description === '__standalone_pdf__' ||
          targetSet?.name === '单本 PDF';
        const wasEmptyGeneric =
          !isStandaloneShelf &&
          targetSet &&
          targetSet.docs.length === 0 &&
          /^(未命名学习集|新建学习集)$/.test(targetSet.name.trim());
        const doc = await api.uploadPdf(setId, file);
        let renamedTitle: string | undefined;
        if (wasEmptyGeneric) {
          renamedTitle = (doc.title || doc.filename)
            .replace(/\.(pdf|epub|docx|md|markdown|txt|html|htm)$/i, '')
            .trim();
          if (renamedTitle) {
            void api.updateStudySet(setId, { name: renamedTitle }).catch(() => {});
          }
        }
        setStudySets((prev) =>
          prev.map((s) =>
            s.id === setId
              ? {
                  ...s,
                  ...(renamedTitle ? { name: renamedTitle } : {}),
                  docs: [...s.docs, doc],
                  updatedAt: Date.now(),
                }
              : s
          )
        );
        const displayTitle = doc.title || doc.filename;
        showToast(`已导入「${displayTitle}」`, 'success');
        scheduleInstantCloudSync(`《${displayTitle}》已传到云盘`);
        return doc;
      } catch (err) {
        showToast(`导入失败：${errorMessage(err)}`, 'error', 4000);
        return null;
      }
    },
    [studySets, showToast, scheduleInstantCloudSync]
  );

  const handleUploadPdf = useCallback(
    async (file: File, options?: { preferStandalonePdf?: boolean }) => {
      try {
        const targetSetId = options?.preferStandalonePdf
          ? await ensureStandalonePdfSetId()
          : activeStudySetId ?? (await ensureStandalonePdfSetId());
        await handleUploadPdfToSet(targetSetId, file, Boolean(options?.preferStandalonePdf));
      } catch (err) {
        showToast(`导入失败：${errorMessage(err)}`, 'error', 4000);
      }
    },
    [activeStudySetId, ensureStandalonePdfSetId, handleUploadPdfToSet, showToast]
  );

  const handleImportFolderToSet = useCallback(
    async (
      setId: string,
      payload: {
        dirPath?: string;
        files?: File[];
        folderName?: string | null;
        pdfOnly?: boolean;
        onProgress?: (done: number, total: number) => void;
      }
    ) => {
      const pdfOnly = payload.pdfOnly ?? false;
      if (payload.dirPath) {
        try {
          const res = await api.importDirectoryToSet(setId, payload.dirPath, {
            pdfOnly,
            recursive: true,
          });
          setStudySets((prev) =>
            prev.map((s) => (s.id === setId ? res.studySet : s))
          );
          if (res.added.length === 0 && res.skipped > 0) {
            showToast(`「${res.dirName}」中的 ${res.skipped} 份文档已全部存在，无需重复导入`, 'info', 3200);
          } else {
            showToast(
              `已从「${res.dirName}」加入 ${res.added.length} 份文档${res.skipped > 0 ? `（跳过 ${res.skipped} 份重复）` : ''}`,
              'success',
              3400
            );
          }
        } catch (err) {
          showToast(`导入文件夹失败：${errorMessage(err)}`, 'error', 4200);
        }
        return;
      }

      const rawFiles = payload.files ?? [];
      const supported = filterSupportedFolderFiles(rawFiles, pdfOnly);
      if (supported.length === 0) {
        showToast(
          pdfOnly ? '该目录中没有找到 PDF 文档' : '该目录中没有找到受支持的文档（PDF/EPUB/DOCX/MD/TXT/HTML）',
          'info',
          3200
        );
        return;
      }

      const targetSet = studySets.find((s) => s.id === setId);
      const existingKeys = new Set(
        (targetSet?.docs ?? []).map((d) => `${(d.filename || '').toLowerCase()}|${d.size || 0}`)
      );
      const folderLabel = payload.folderName || getFolderNameFromFiles(supported) || '所选目录';
      const toUpload: File[] = [];
      let skipped = 0;
      for (const f of supported) {
        const key = `${f.name.toLowerCase()}|${f.size}`;
        if (existingKeys.has(key)) {
          skipped += 1;
        } else {
          existingKeys.add(key);
          toUpload.push(f);
        }
      }

      if (toUpload.length === 0) {
        showToast(`「${folderLabel}」中的 ${skipped} 份文档已全部存在`, 'info', 3000);
        return;
      }

      const uploadedDocs: StudyDoc[] = [];
      let failed = 0;
      payload.onProgress?.(0, toUpload.length);
      for (let i = 0; i < toUpload.length; i += 1) {
        try {
          const doc = await api.uploadPdf(setId, toUpload[i]);
          uploadedDocs.push(doc);
        } catch {
          failed += 1;
        }
        payload.onProgress?.(i + 1, toUpload.length);
      }

      if (uploadedDocs.length > 0) {
        const isStandaloneShelf =
          targetSet?.description === '__standalone_pdf__' ||
          targetSet?.name === '单本 PDF';
        const wasEmptyGeneric =
          !isStandaloneShelf &&
          targetSet &&
          targetSet.docs.length === 0 &&
          /^(未命名学习集|新建学习集)$/.test(targetSet.name.trim());
        const renameTo =
          wasEmptyGeneric && folderLabel !== '所选目录' ? folderLabel : undefined;
        if (renameTo) {
          void api.updateStudySet(setId, { name: renameTo }).catch(() => {});
        }
        setStudySets((prev) =>
          prev.map((s) =>
            s.id === setId
              ? {
                  ...s,
                  ...(renameTo ? { name: renameTo } : {}),
                  docs: [...s.docs, ...uploadedDocs],
                  updatedAt: Date.now(),
                }
              : s
          )
        );
      }

      const parts = [`已从「${folderLabel}」加入 ${uploadedDocs.length} 份文档`];
      if (skipped > 0) parts.push(`跳过 ${skipped} 份重复`);
      if (failed > 0) parts.push(`${failed} 份失败`);
      showToast(parts.join(' · '), uploadedDocs.length > 0 ? 'success' : 'error', 3600);
    },
    [studySets, showToast]
  );

  const handleImportFolder = useCallback(
    async (payload: {
      dirPath?: string;
      files?: File[];
      folderName?: string | null;
      pdfOnly?: boolean;
      onProgress?: (done: number, total: number) => void;
    }) => {
      const targetSetId = payload.pdfOnly
        ? await ensureStandalonePdfSetId()
        : activeStudySetId ?? (await ensureStandalonePdfSetId());
      await handleImportFolderToSet(targetSetId, payload);
    },
    [activeStudySetId, ensureStandalonePdfSetId, handleImportFolderToSet, showToast]
  );

  const handleCreateStudySetFromFolder = useCallback(
    async (payload: {
      dirPath?: string;
      files?: File[];
      folderName?: string | null;
      onProgress?: (done: number, total: number) => void;
    }) => {
      if (payload.dirPath) {
        try {
          const res = await api.createStudySetFromDirectory(payload.dirPath, {
            recursive: true,
          });
          setStudySets((prev) => [...prev, res.studySet]);
          setActiveStudySetId(res.studySet.id);
          showToast(
            `已由文件夹创建学习集「${res.studySet.name}」（共 ${res.added.length} 份文档）`,
            'success',
            3500
          );
        } catch (err) {
          showToast(`导入文件夹建集失败：${errorMessage(err)}`, 'error', 4200);
        }
        return;
      }

      const supported = filterSupportedFolderFiles(payload.files ?? [], false);
      if (supported.length === 0) {
        showToast('该目录中没有找到受支持的文档', 'info', 3000);
        return;
      }
      const folderTitle = payload.folderName || getFolderNameFromFiles(supported);
      const firstDocTitle = supported[0].name
        .replace(/\.(pdf|epub|docx|md|markdown|txt|html|htm)$/i, '')
        .trim();
      const setName = folderTitle || firstDocTitle || '未命名学习集';

      try {
        const created = await api.createStudySet(setName);
        const uploadedDocs: StudyDoc[] = [];
        payload.onProgress?.(0, supported.length);
        for (let i = 0; i < supported.length; i += 1) {
          try {
            const doc = await api.uploadPdf(created.id, supported[i]);
            uploadedDocs.push(doc);
          } catch {
            // continue importing remaining files
          }
          payload.onProgress?.(i + 1, supported.length);
        }
        const finalSet: StudySet = {
          ...created,
          docs: uploadedDocs,
          updatedAt: Date.now(),
        };
        setStudySets((prev) => [...prev, finalSet]);
        setActiveStudySetId(finalSet.id);
        showToast(
          `已由文件夹创建学习集「${finalSet.name}」（共 ${uploadedDocs.length} 份文档）`,
          'success',
          3500
        );
      } catch (err) {
        showToast(`创建学习集失败：${errorMessage(err)}`, 'error', 4000);
      }
    },
    [showToast]
  );

  const handleDeleteDoc = useCallback(
    async (docId: string, explicitSetId?: string) => {
      const targetSetId = explicitSetId ?? activeStudySetId;
      if (!targetSetId) return;
      try {
        await api.deleteDoc(targetSetId, docId);
        let fallbackDocId: string | null = null;
        setStudySets((prev) =>
          prev.map((s) => {
            if (s.id !== targetSetId) return s;
            const remaining = s.docs.filter((d) => d.id !== docId);
            if (targetSetId === activeStudySetId && readerDocId === docId) {
              fallbackDocId = remaining[0]?.id ?? null;
            }
            return { ...s, docs: remaining, updatedAt: Date.now() };
          })
        );
        if (readerDocId === docId && targetSetId === activeStudySetId) {
          setReaderDocId(readerEntryMode === 'single' ? null : fallbackDocId);
        }
        showToast('已删除文档', 'info');
      } catch (err) {
        showToast(`删除失败：${errorMessage(err)}`, 'error');
      }
    },
    [activeStudySetId, readerDocId, readerEntryMode, showToast]
  );

  const handleDeleteDocs = useCallback(
    async (items: DocRef[]) => {
      if (items.length === 0) return;
      const deletedBySet = new Map<string, Set<string>>();
      let okCount = 0;
      for (const item of items) {
        try {
          await api.deleteDoc(item.setId, item.docId);
          okCount += 1;
          let bucket = deletedBySet.get(item.setId);
          if (!bucket) {
            bucket = new Set();
            deletedBySet.set(item.setId, bucket);
          }
          bucket.add(item.docId);
        } catch {
          // continue deleting rest
        }
      }
      if (okCount === 0) {
        showToast('删除文档失败', 'error');
        return;
      }
      let nextReaderDocId: string | null | undefined = undefined;
      setStudySets((prev) =>
        prev.map((s) => {
          const doomed = deletedBySet.get(s.id);
          if (!doomed) return s;
          const remaining = s.docs.filter((d) => !doomed.has(d.id));
          if (s.id === activeStudySetId && readerDocId && doomed.has(readerDocId)) {
            nextReaderDocId = readerEntryMode === 'single' ? null : (remaining[0]?.id ?? null);
          }
          return { ...s, docs: remaining, updatedAt: Date.now() };
        })
      );
      if (nextReaderDocId !== undefined) {
        setReaderDocId(nextReaderDocId);
      }
      showToast(`已批量删除 ${okCount} 份文档`, 'info');
    },
    [activeStudySetId, readerDocId, readerEntryMode, showToast]
  );

  const handleCreateStudySetFromExistingDocs = useCallback(
    async (items: DocRef[], customName?: string, openAfter = false) => {
      if (items.length === 0) return;
      const firstSet = studySets.find((s) => s.id === items[0].setId);
      const firstDoc = firstSet?.docs.find((d) => d.id === items[0].docId);
      const fallback =
        (firstDoc?.title || firstDoc?.filename || '新建学习集')
          .replace(/\.(pdf|epub|docx|md|markdown|txt|html|htm)$/i, '')
          .trim() || '新建学习集';
      const setName = (customName ?? '').trim() || fallback;
      try {
        const created = await api.createStudySet(setName);
        let moved = 0;
        for (const item of items) {
          try {
            await api.moveDoc(item.setId, item.docId, created.id);
            moved += 1;
          } catch {
            // continue moving others
          }
        }
        const fresh = await api.listStudySets();
        setStudySets(fresh);
        setActiveStudySetId(created.id);
        showToast(`已创建学习集「${created.name}」（包含 ${moved} 份文档）`, 'success', 3000);
        scheduleInstantCloudSync('学习集已同步到云盘');
        if (openAfter) {
          const freshCreated = fresh.find((s) => s.id === created.id);
          if (freshCreated && freshCreated.docs.length > 0) {
            setReturnSection('studysets');
            setReaderEntryMode('studyset');
            setReaderDocId(freshCreated.docs[0].id);
          }
        }
      } catch (err) {
        showToast(`组成学习集失败：${errorMessage(err)}`, 'error');
      }
    },
    [studySets, showToast, scheduleInstantCloudSync]
  );

  // Consume Android home-screen widget deep-links & system "Share / Open With" files
  const studySetsRef = useRef(studySets);
  studySetsRef.current = studySets;
  const processNativeLaunchActions = useCallback(async () => {
    if (!isAndroidNativeApp()) return;
    const actions = await consumeNativeLaunchActions();
    if (actions.length === 0) return;

    for (const act of actions) {
      if (act.action === 'import_file') {
        widgetQuickImportInputRef.current?.click();
      } else if (act.action === 'open_doc' && act.docId) {
        const sets = studySetsRef.current;
        const matchedSet =
          (act.studySetId ? sets.find((s) => s.id === act.studySetId) : null) ??
          sets.find((s) => s.docs.some((d) => d.id === act.docId));
        if (matchedSet) {
          setActiveStudySetId(matchedSet.id);
          openStandaloneReader(
            act.docId,
            'home',
            isSystemStandaloneShelf(matchedSet) ? 'single' : 'studyset',
            matchedSet.id
          );
        }
      } else if (act.action === 'open_set' && act.studySetId) {
        const sets = studySetsRef.current;
        const matchedSet = sets.find((s) => s.id === act.studySetId);
        if (matchedSet) {
          if (matchedSet.docs.length > 0) {
            openStudySetWorkspace(matchedSet.id);
          } else {
            setActiveStudySetId(matchedSet.id);
            setReaderDocId(null);
            setHomeSection('studysets');
          }
        }
      } else if (act.action === 'import_shared_file' && act.filePath) {
        showToast(`正在导入「${act.fileName || '共享文档'}」…`, 'info', 2200);
        try {
          const file = await readSharedImportAsFile(act);
          if (!file) continue;
          const shelfId = await ensureStandalonePdfSetId();
          const imported = await handleUploadPdfToSet(shelfId, file, true);
          if (imported) {
            setActiveStudySetId(shelfId);
            openStandaloneReader(imported.id, 'pdfs', 'single', shelfId);
          }
        } catch (err) {
          showToast(`导入共享文件失败：${errorMessage(err)}`, 'error', 4000);
        }
      }
    }
  }, [
    ensureStandalonePdfSetId,
    handleUploadPdfToSet,
    openStandaloneReader,
    openStudySetWorkspace,
    showToast,
  ]);

  useEffect(() => {
    if (booting || !isAndroidNativeApp()) return;
    void processNativeLaunchActions();
    const onNativeLaunch = () => {
      void processNativeLaunchActions();
    };
    window.addEventListener('sr:native-launch-action', onNativeLaunch);
    return () => {
      window.removeEventListener('sr:native-launch-action', onNativeLaunch);
    };
  }, [booting, processNativeLaunchActions]);

  const handleDocMetaUpdate = useCallback(
    (
      docId: string,
      patch: {
        title?: string;
        lastPage?: number;
        lastScrollFraction?: number;
        lastReadAt?: number;
        progressUpdatedAt?: number;
        readSeconds?: number;
        pageCount?: number;
      }
    ) => {
      if (!activeStudySetId || !docId) return;
      const clean: Partial<
        Pick<
          StudyDoc,
          'title' | 'lastPage' | 'lastScrollFraction' | 'lastReadAt' | 'progressUpdatedAt' | 'readSeconds' | 'pageCount'
        >
      > = {};
      if (patch.title !== undefined) clean.title = patch.title;
      if (patch.lastPage !== undefined) clean.lastPage = patch.lastPage;
      if (patch.lastScrollFraction !== undefined) clean.lastScrollFraction = patch.lastScrollFraction;
      if (patch.lastReadAt !== undefined) clean.lastReadAt = patch.lastReadAt;
      if (patch.progressUpdatedAt !== undefined) clean.progressUpdatedAt = patch.progressUpdatedAt;
      if (patch.readSeconds !== undefined) clean.readSeconds = patch.readSeconds;
      if (patch.pageCount !== undefined) clean.pageCount = patch.pageCount;

      setStudySets((prev) =>
        prev.map((s) =>
          s.id === activeStudySetId
            ? { ...s, docs: s.docs.map((d) => (d.id === docId ? { ...d, ...clean } : d)) }
            : s
        )
      );
      void api.updateDocMeta(activeStudySetId, docId, clean).catch(() => {});
    },
    [activeStudySetId]
  );

  // ---------------------------------------------------------------------------
  // Excerpts & Bi-directional Backlinks
  // ---------------------------------------------------------------------------
  const handleCreateExcerpt = useCallback(
    async (input: CreateExcerptInput) => {
      if (!activeStudySetId) return;
      try {
        // Auto-attach content highlights under the active Mindmap Title card;
        // creating a new Title card starts a top-level branch and becomes the new active parent!
        const resolvedParentId =
          input.parentId !== undefined
            ? input.parentId
            : input.isTitleOnly
              ? null
              : activeMindmapParentId;

        const created = await api.createExcerpt(activeStudySetId, {
          anchor: input.anchor,
          kind: input.kind,
          text: input.text,
          title: input.title,
          isTitleOnly: input.isTitleOnly,
          parentId: resolvedParentId,
          comment: input.comment,
          color: input.color,
          style: input.style,
          tags: input.tags ?? [],
          cropDataUrl: input.cropDataUrl,
        });
        setExcerpts((prev) => [created, ...prev]);
        setSelectedExcerptId(created.id);
        if (created.isTitleOnly) {
          setActiveMindmapParentId(created.id);
        }

        if (input.createCardImmediately) {
          if (created.title?.trim() || created.isTitleOnly) {
            const front = (created.title || created.text).trim();
            const backParts: string[] = [];
            if (!created.isTitleOnly && created.text.trim()) backParts.push(created.text.trim());
            if (created.comment?.trim()) backParts.push(`批注：${created.comment.trim()}`);
            const card = await api.createFlashcard(activeStudySetId, {
              type: 'qa',
              front,
              back: backParts.join('\n\n') || created.text.trim() || '（见原文回链）',
              imageUrl: created.cropUrl,
              excerptId: created.id,
              anchors: [created.anchor],
              tags: created.tags,
              sm2: createInitialSm2(),
            });
            setFlashcards((prev) => [card, ...prev]);
            showToast('已高亮并生成闪卡（考标题藏内容）', 'success');
          } else {
            setDraftFromExcerpt(created);
            setReaderDocId(null);
            setHomeSection('cards');
            showToast('已摘录并打开制卡界面', 'success');
          }
        } else {
          showToast(
            created.isTitleOnly
              ? `已设为脑图标题（P.${created.anchor.page}）`
              : `已标色并同步到脑图与批注（P.${created.anchor.page}）`,
            'success',
            1800
          );
        }
      } catch (err) {
        showToast(`保存摘录失败：${errorMessage(err)}`, 'error');
      }
    },
    [activeStudySetId, activeMindmapParentId, showToast]
  );

  const handleUpdateExcerpt = useCallback(
    async (excerptId: string, patch: Partial<Excerpt>) => {
      if (!activeStudySetId) return;
      try {
        const updated = await api.updateExcerpt(activeStudySetId, excerptId, patch);
        setExcerpts((prev) => prev.map((e) => (e.id === excerptId ? updated : e)));
      } catch (err) {
        showToast(`更新摘录失败：${errorMessage(err)}`, 'error');
      }
    },
    [activeStudySetId, showToast]
  );

  const handleDeleteExcerpt = useCallback(
    async (excerptId: string) => {
      if (!activeStudySetId) return;
      try {
        await api.deleteExcerpt(activeStudySetId, excerptId);
        setExcerpts((prev) => prev.filter((e) => e.id !== excerptId));
        setCheckedExcerptIds((prev) => prev.filter((id) => id !== excerptId));
        setSelectedExcerptId((cur) => (cur === excerptId ? null : cur));
      } catch (err) {
        showToast(`删除摘录失败：${errorMessage(err)}`, 'error');
      }
    },
    [activeStudySetId, showToast]
  );

  const handleImportMindmapNodes = useCallback(
    async (payload: {
      nodes: MindmapDraftNode[];
      replaceDocId?: string | null;
      replaceAllInSet?: boolean;
    }): Promise<number> => {
      if (!activeStudySetId || payload.nodes.length === 0) return 0;
      try {
        const res = await api.createExcerptsBatch(activeStudySetId, payload);
        setExcerpts(res.allExcerpts);
        showToast(
          payload.replaceDocId || payload.replaceAllInSet
            ? `已由 Markdown 重建 ${res.created.length} 张脑图卡片`
            : `已从 Markdown 生成 ${res.created.length} 张脑图卡片`,
          'success',
          2800
        );
        return res.created.length;
      } catch (err) {
        showToast(`转换脑图失败：${errorMessage(err)}`, 'error', 3600);
        return 0;
      }
    },
    [activeStudySetId, showToast]
  );

  const handleOcrExcerpt = useCallback(
    async (excerptId: string) => {
      if (!activeStudySetId) return;
      try {
        const { excerpt } = await api.aiOcrExcerpt(activeStudySetId, excerptId, 'local');
        setExcerpts((prev) => prev.map((e) => (e.id === excerptId ? excerpt : e)));
        showToast('本地 OCR 识别完成', 'success', 2000);
      } catch (err) {
        showToast(`OCR 失败：${errorMessage(err)}`, 'error', 4000);
      }
    },
    [activeStudySetId, showToast]
  );

  const handleMakeCardFromExcerpt = useCallback((excerpt: Excerpt) => {
    setDraftFromExcerpt(excerpt);
    setReaderDocId(null);
    setHomeSection('cards');
  }, []);

  /** 1-click save a looked-up foreign word/phrase as an FSRS vocabulary flashcard */
  const handleCreateVocabCard = useCallback(
    async (
      result: TranslateLookupResult,
      anchor: { docId: string; docTitle: string; page: number }
    ) => {
      if (!activeStudySetId) return;
      const front = result.phonetic
        ? `${result.sourceText}  ${result.phonetic.startsWith('/') ? result.phonetic : `/${result.phonetic}/`}`
        : result.sourceText;
      const backLines: string[] = [result.translation];
      if (result.definitions && result.definitions.length > 0) {
        for (const d of result.definitions.slice(0, 3)) {
          backLines.push(`${d.pos ? `${d.pos}. ` : ''}${d.meanings.slice(0, 4).join('；')}`);
        }
      }
      if (result.examples && result.examples.length > 0) {
        backLines.push(`例句：${result.examples[0]}`);
      }
      const tags = ['生词本'];
      if (result.detectedLang && result.detectedLang !== 'auto') {
        tags.push(result.detectedLang.toUpperCase());
      }
      try {
        const card = await api.createFlashcard(activeStudySetId, {
          type: 'qa',
          front,
          back: backLines.join('\n'),
          anchors: [anchor],
          tags,
          sm2: createInitialSm2(),
        });
        setFlashcards((prev) => [card, ...prev]);
        showToast(`已将「${result.sourceText.slice(0, 18)}」加入生词闪卡`, 'success', 2200);
      } catch (err) {
        showToast(`保存生词卡失败：${errorMessage(err)}`, 'error');
      }
    },
    [activeStudySetId, showToast]
  );

  /** 1-Click Mindmap Card -> Title-Front / Content-Back Flashcard (stay right in Reader!) */
  const handleQuickTitleCard = useCallback(
    async (excerpt: Excerpt, children: Excerpt[] = []) => {
      if (!activeStudySetId) return;
      const front = (excerpt.title?.trim() || excerpt.text?.trim() || '未命名知识点').trim();
      const backSections: string[] = [];
      if (!excerpt.isTitleOnly && excerpt.text?.trim() && excerpt.text.trim() !== front) {
        backSections.push(excerpt.text.trim());
      }
      if (excerpt.comment?.trim()) {
        backSections.push(`【批注】${excerpt.comment.trim()}`);
      }
      if (children.length > 0) {
        const kidLines = children.map((c) => {
          const head = c.title?.trim() && !c.isTitleOnly ? `**${c.title.trim()}**：` : '';
          const body = c.text?.trim() || '（图片摘录）';
          const note = c.comment?.trim() ? `（批注：${c.comment.trim()}）` : '';
          return `• ${head}${body}${note} [P.${c.anchor.page || 1}]`;
        });
        backSections.push(kidLines.join('\n'));
      }
      const back = backSections.join('\n\n') || excerpt.text?.trim() || '（请点击回链查看原文）';

      const anchorMap = new Map<string, BacklinkAnchor>();
      for (const item of [excerpt, ...children]) {
        anchorMap.set(`${item.anchor.docId}|${item.anchor.page}`, item.anchor);
      }

      try {
        const created = await api.createFlashcard(activeStudySetId, {
          type: 'qa',
          front,
          back,
          imageUrl: excerpt.cropUrl,
          excerptId: excerpt.id,
          anchors: Array.from(anchorMap.values()),
          tags: Array.from(new Set([...(excerpt.tags || []), '脑图闪卡'])),
          sm2: createInitialSm2(),
        });
        setFlashcards((prev) => [created, ...prev]);
        showToast('已生成闪卡（复习时仅显示标题，隐藏内容）', 'success', 2200);
      } catch (err) {
        showToast(`生成闪卡失败：${errorMessage(err)}`, 'error');
      }
    },
    [activeStudySetId, showToast]
  );

  const handleJumpToAnchor = useCallback(
    (anchor: BacklinkAnchor, excerptId?: string) => {
      if (!anchor.docId) return;
      const docExists = activeStudySet?.docs.some((d) => d.id === anchor.docId);
      if (!docExists) {
        showToast(`原文档「${anchor.docTitle || anchor.docId}」已不存在`, 'error');
        return;
      }
      if (!readerDocId) {
        setReturnSection(homeSection);
      }
      setReaderDocId(anchor.docId);
      if (excerptId) setSelectedExcerptId(excerptId);
      if (isNarrow) setReaderNotesOpen(false);
      jumpNonceRef.current += 1;
      setActiveJumpTarget({
        docId: anchor.docId,
        page: Math.max(1, anchor.page || 1),
        rect: anchor.rect,
        excerptId,
        nonce: jumpNonceRef.current,
      });
    },
    [activeStudySet, homeSection, isNarrow, readerDocId, showToast]
  );

  const handleSelectExcerptInReader = useCallback((excerptId: string) => {
    setSelectedExcerptId(excerptId);
    setReaderNotesOpen(true);
  }, []);

  const handleToggleCheck = useCallback((id: string) => {
    setCheckedExcerptIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }, []);

  // ---------------------------------------------------------------------------
  // Flashcards & FSRS-7 review
  // ---------------------------------------------------------------------------
  const handleCreateCard = useCallback(
    async (payload: NewCardPayload) => {
      if (!activeStudySetId) return;
      try {
        const created = await api.createFlashcard(activeStudySetId, payload);
        setFlashcards((prev) => [created, ...prev]);
        setDraftFromExcerpt(null);
        showToast('闪卡已保存', 'success', 1800);
      } catch (err) {
        showToast(`创建闪卡失败：${errorMessage(err)}`, 'error');
      }
    },
    [activeStudySetId, showToast]
  );

  const handleUpdateCard = useCallback(
    async (cardId: string, patch: Partial<Flashcard>) => {
      if (!activeStudySetId) return;
      try {
        const updated = await api.updateFlashcard(activeStudySetId, cardId, patch);
        setFlashcards((prev) => prev.map((c) => (c.id === cardId ? updated : c)));
      } catch (err) {
        showToast(`更新闪卡失败：${errorMessage(err)}`, 'error');
      }
    },
    [activeStudySetId, showToast]
  );

  const handleDeleteCard = useCallback(
    async (cardId: string) => {
      if (!activeStudySetId) return;
      try {
        await api.deleteFlashcard(activeStudySetId, cardId);
        setFlashcards((prev) => prev.filter((c) => c.id !== cardId));
      } catch (err) {
        showToast(`删除闪卡失败：${errorMessage(err)}`, 'error');
      }
    },
    [activeStudySetId, showToast]
  );

  const handleRateCard = useCallback(
    async (card: Flashcard, rating: ReviewRating) => {
      if (!activeStudySetId) return;
      const nextSm2 = scheduleSm2(card.sm2, rating);
      setFlashcards((prev) => prev.map((c) => (c.id === card.id ? { ...c, sm2: nextSm2 } : c)));
      try {
        const updated = await api.updateFlashcard(activeStudySetId, card.id, { sm2: nextSm2 });
        setFlashcards((prev) => prev.map((c) => (c.id === card.id ? updated : c)));
      } catch (err) {
        showToast(`保存复习进度失败：${errorMessage(err)}`, 'error');
      }
    },
    [activeStudySetId, showToast]
  );

  /** Recall Mode & Feynman Self-Test -> Auto-link or create Flashcard and update FSRS-7 memory curve */
  const handleRateExcerptFsrs = useCallback(
    async (excerpt: Excerpt, rating: ReviewRating, children: Excerpt[] = []) => {
      if (!activeStudySetId) return;
      const existing = flashcards.find((c) => c.excerptId === excerpt.id);
      const ratingLabel =
        rating === 1 ? '重来' : rating === 2 ? '模糊' : rating === 3 ? '记住' : '秒懂';
      if (existing) {
        const nextSm2 = scheduleSm2(existing.sm2, rating);
        setFlashcards((prev) => prev.map((c) => (c.id === existing.id ? { ...c, sm2: nextSm2 } : c)));
        try {
          const updated = await api.updateFlashcard(activeStudySetId, existing.id, { sm2: nextSm2 });
          setFlashcards((prev) => prev.map((c) => (c.id === existing.id ? updated : c)));
          const deltaMins = Math.max(1, Math.round((nextSm2.dueAt - Date.now()) / 60000));
          const when =
            deltaMins < 60
              ? `${deltaMins} 分钟后`
              : deltaMins < 1440
                ? `${Math.round(deltaMins / 60)} 小时后`
                : `${Math.max(1, Math.round(deltaMins / 1440))} 天后`;
          showToast(`FSRS 已记录「${ratingLabel}」· 下次复习：${when}`, 'success', 2400);
        } catch (err) {
          showToast(`更新 FSRS 曲线失败：${errorMessage(err)}`, 'error');
        }
        return;
      }

      // Auto-create a backlinked flashcard and immediately apply the FSRS rating
      const front = (excerpt.title?.trim() || excerpt.text?.trim().slice(0, 48) || '回忆自测卡').trim();
      const backParts: string[] = [];
      if (!excerpt.isTitleOnly && excerpt.text?.trim()) backParts.push(excerpt.text.trim());
      if (excerpt.comment?.trim()) backParts.push(`【批注】${excerpt.comment.trim()}`);
      if (children.length > 0) {
        backParts.push(
          children
            .map((c) => `• ${c.title ? `**${c.title}**：` : ''}${c.isTitleOnly ? '' : c.text} [P.${c.anchor.page || 1}]`)
            .join('\n')
        );
      }
      const nextSm2 = scheduleSm2(createInitialSm2(), rating);
      const anchorMap = new Map<string, BacklinkAnchor>();
      for (const item of [excerpt, ...children]) {
        anchorMap.set(`${item.anchor.docId}|${item.anchor.page}`, item.anchor);
      }
      try {
        const created = await api.createFlashcard(activeStudySetId, {
          type: 'qa',
          front,
          back: backParts.join('\n\n') || excerpt.text?.trim() || '（请点击回链查看原文）',
          imageUrl: excerpt.cropUrl,
          excerptId: excerpt.id,
          anchors: Array.from(anchorMap.values()),
          tags: Array.from(new Set([...(excerpt.tags || []), '回忆自测'])),
          sm2: nextSm2,
        });
        setFlashcards((prev) => [created, ...prev]);
        const deltaMins = Math.max(1, Math.round((nextSm2.dueAt - Date.now()) / 60000));
        const when =
          deltaMins < 60
            ? `${deltaMins} 分钟后`
            : deltaMins < 1440
              ? `${Math.round(deltaMins / 60)} 小时后`
              : `${Math.max(1, Math.round(deltaMins / 1440))} 天后`;
        showToast(`已转入 FSRS 曲线（${ratingLabel} · 下次复习：${when}）`, 'success', 2600);
      } catch (err) {
        showToast(`同步 FSRS 闪卡失败：${errorMessage(err)}`, 'error');
      }
    },
    [activeStudySetId, flashcards, showToast]
  );

  const handleCardsGenerated = useCallback(
    (newCards: Flashcard[]) => {
      if (newCards.length === 0) return;
      setFlashcards((prev) => [...newCards, ...prev]);
      showToast(`已生成 ${newCards.length} 张带回链闪卡`, 'success');
    },
    [showToast]
  );

  const handleBatchImportCards = useCallback(
    async (
      cards: Array<{ type: 'qa' | 'cloze' | 'occlusion'; front: string; back: string; tags: string[] }>
    ): Promise<number> => {
      if (!activeStudySetId || cards.length === 0) return 0;
      try {
        const res = await api.importFlashcardsBatch(activeStudySetId, cards);
        if (res.cards.length > 0) {
          setFlashcards((prev) => [...res.cards, ...prev]);
          showToast(`已无缝导入 ${res.cards.length} 张闪卡至 FSRS 复习队列`, 'success', 2800);
        }
        return res.cards.length;
      } catch (err) {
        showToast(`批量导入失败：${errorMessage(err)}`, 'error', 4000);
        return 0;
      }
    },
    [activeStudySetId, showToast]
  );

  // Reader right-sidebar splitter drag
  const handleNotesSplitDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingSplit(true);
  };
  const handleNotesSplitMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingSplit) return;
    setNotesWidth(Math.max(MIN_NOTES_WIDTH, Math.min(MAX_NOTES_WIDTH, window.innerWidth - e.clientX)));
  };
  const handleNotesSplitUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingSplit) return;
    setDraggingSplit(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const docExcerpts = useMemo(() => {
    if (!readerDocId) return excerpts;
    return excerpts.filter((e) => e.anchor.docId === readerDocId);
  }, [excerpts, readerDocId]);

  const pdfOnlyCount = useMemo(
    () =>
      studySets.reduce(
        (sum, s) =>
          sum +
          s.docs.filter(
            (d) => (d.format ?? (/\.pdf$/i.test(d.filename) ? 'pdf' : 'other')) === 'pdf'
          ).length,
        0
      ),
    [studySets]
  );

  // ---------------------------------------------------------------------------
  // Clean, minimalist sidebar navigation (UPDF-inspired airy aesthetic, PDF entry first!)
  // ---------------------------------------------------------------------------
  const primaryNavItems: {
    id: HomeSection;
    label: string;
    icon: typeof FileText;
    iconColor: string;
    count?: number;
  }[] = [
    { id: 'home', label: '主页', icon: Home, iconColor: 'text-[#6c5ce7]' },
    { id: 'pdfs', label: 'PDF', icon: FileText, iconColor: 'text-[#de6464]', count: pdfOnlyCount },
    { id: 'studysets', label: '学习集', icon: FolderOpen, iconColor: 'text-[#4a90d9]', count: userStudySetCount },
    { id: 'gdrive', label: '云盘', icon: Cloud, iconColor: 'text-[#3b82f6]' },
  ];

  const secondaryNavItems: {
    id: HomeSection;
    label: string;
    icon: typeof FileText;
    iconColor: string;
    count?: number;
    accent?: boolean;
  }[] = [
    { id: 'mindmap', label: '脑图', icon: Network, iconColor: 'text-[#7463ff]' },
    { id: 'excerpts', label: '批注', icon: Quote, iconColor: 'text-[#e6b84c]', count: excerpts.length },
    { id: 'cards', label: '闪卡', icon: Layers, iconColor: 'text-[#967adc]', count: flashcards.length },
    { id: 'review', label: '复习', icon: BookOpen, iconColor: 'text-[#52a675]', count: dueCount, accent: dueCount > 0 },
    { id: 'ai', label: 'AI 助手', icon: Sparkles, iconColor: 'text-[#8b5cf6]' },
  ];

  const navItems = [...primaryNavItems, ...secondaryNavItems];

  const sortedStudySetsForSelect = useMemo(
    () =>
      [...studySets].sort((a, b) => {
        const readDiff = studySetLastReadAt(b) - studySetLastReadAt(a);
        if (readDiff !== 0) return readDiff;
        return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
      }),
    [studySets]
  );

  const shellBg = dark ? 'updf-canvas-dark' : 'updf-canvas-light';
  const sidebarBg = dark ? 'sr-sidebar-dark' : 'sr-sidebar-light';

  // ===========================================================================
  // LAYER 2: Standalone Full-Screen UPDF Desktop Reading Studio Page
  // ===========================================================================
  if (readerDocId && activeStudySet) {
    return (
      <div className={`relative flex h-full min-h-0 flex-col overflow-hidden ${shellBg}`} data-theme={theme}>
        <PdfWorkspace
          studySet={activeStudySet}
          studySets={studySets}
          onSelectStudySet={handleSelectStudySet}
          activeDocId={readerDocId}
          singleDocFocus={readerEntryMode === 'single'}
          theme={theme}
          hideTabBar
          onBack={exitStandaloneReader}
          backLabel={`返回${SECTION_LABELS[returnSection]}`}
          onSelectDoc={(docId) => {
            touchDocLastRead(activeStudySet.id, docId);
            setReaderDocId(docId);
          }}
          onUploadPdf={handleUploadPdf}
          onImportFolder={handleImportFolder}
          onDeleteDoc={(docId) => handleDeleteDoc(docId, activeStudySet.id)}
          onDeleteDocs={(docIds) =>
            handleDeleteDocs(docIds.map((docId) => ({ setId: activeStudySet.id, docId })))
          }
          onDeleteStudySet={handleDeleteStudySet}
          excerpts={excerpts}
          selectedExcerptId={selectedExcerptId}
          onSelectExcerpt={handleSelectExcerptInReader}
          onCreateExcerpt={handleCreateExcerpt}
          activeJumpTarget={activeJumpTarget}
          onDocMetaUpdate={handleDocMetaUpdate}
          onJumpToAnchor={handleJumpToAnchor}
          onUpdateExcerpt={handleUpdateExcerpt}
          onDeleteExcerpt={handleDeleteExcerpt}
          onOcrExcerpt={handleOcrExcerpt}
          onMakeCardFromExcerpt={handleMakeCardFromExcerpt}
          onQuickTitleCard={handleQuickTitleCard}
          onImportMindmapNodes={handleImportMindmapNodes}
          onSaveVocabCard={handleCreateVocabCard}
          activeMindmapParentId={activeMindmapParentId}
          onSetActiveMindmapParent={setActiveMindmapParentId}
          onCardsGenerated={handleCardsGenerated}
          themePref={themePref}
          onToggleTheme={cycleThemePref}
          onOpenSettings={() => {
            setSettingsSection('appearance');
            setSettingsOpen(true);
          }}
          syncing={syncing}
          onTriggerSync={() => void handleTriggerSync(false)}
          pomodoro={pomodoro}
          uiPrefs={uiPrefs}
          onUpdateUiPrefs={updateUiPrefs}
          onRateExcerptFsrs={handleRateExcerptFsrs}
        />

        {pomodoro.finishedBanner && (
          <PomodoroFinishToast
            banner={pomodoro.finishedBanner}
            theme={theme}
            onStartBreak={() => {
              pomodoro.dismissFinishedBanner();
              pomodoro.switchMode('shortBreak', true);
            }}
            onAskAiRecap={handleTriggerPomodoroRecap}
            onDismiss={pomodoro.dismissFinishedBanner}
          />
        )}

        {/* Settings Modal accessible right inside Reader Studio */}
        <SettingsModal
          open={settingsOpen}
          theme={theme}
          initialSection={settingsSection}
          uiPrefs={uiPrefs}
          onUpdateUiPrefs={updateUiPrefs}
          onResetUiPrefs={resetUiPrefs}
          pomodoroFocusMinutes={pomodoro.settings.focusMinutes}
          pomodoroSoundEnabled={pomodoro.settings.soundEnabled}
          onChangePomodoroFocus={pomodoro.updateFocusMinutes}
          onTogglePomodoroSound={pomodoro.toggleSound}
          onClose={() => setSettingsOpen(false)}
          onAiSettingsSaved={(saved) => {
            setAiSettings(saved);
            showToast('AI 配置已保存', 'success');
          }}
          onSyncCompleted={(res) => void handleSyncCompleted(res)}
          onServerInfo={setServerInfo}
          onNotify={(msg) => showToast(msg, 'success')}
        />

        {/* Toasts */}
        <ToastStack toasts={toasts} dark={dark} onDismiss={dismissToast} />
      </div>
    );
  }

  // ===========================================================================
  // LAYER 1: External Home Shell (Exact UPDF Clean Left Sidebar + Airy Canvas)
  // ===========================================================================
  return (
    <div className={`flex h-full min-h-0 flex-col md:flex-row ${shellBg}`} data-theme={theme}>
      {/* Left Clean Minimalist Sidebar (Simple block sections, flat monochrome icons, subtle 3D active pill) */}
      <aside className={`hidden w-[204px] shrink-0 flex-col border-r md:flex ${sidebarBg}`}>
        <div className="flex items-center gap-2.5 px-4 pb-3 pt-5">
          <span
            className={`flex h-[24px] w-[24px] items-center justify-center rounded-[7px] font-serif text-[13.5px] italic shadow-[0_3px_8px_rgba(0,0,0,0.16)] ${
              dark ? 'bg-[#f4f4f6] text-[#0c0c0e]' : 'bg-[#111114] text-white'
            }`}
          >
            φ
          </span>
          <span className={`text-[14px] font-bold tracking-[-0.02em] ${dark ? 'text-[#f4f4f6]' : 'text-[#111114]'}`}>
            philosophique
          </span>
        </div>

        <nav className="min-h-0 flex-1 overflow-y-auto px-3 pt-2" aria-label="主导航">
          <div className={`px-2.5 pb-1.5 text-[10.5px] font-semibold tracking-[0.04em] ${dark ? 'text-[#6c6c76]' : 'text-[#9e9ea8]'}`}>
            书房
          </div>
          <div className="space-y-0.5">
            {primaryNavItems.map((item) => {
              const Icon = item.icon;
              const active = homeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setHomeSection(item.id)}
                  className={`flex h-[36px] w-full items-center justify-between rounded-[9px] px-2.5 text-[13px] transition-all ${
                    active
                      ? dark
                        ? 'bg-[#f4f4f6] font-semibold text-[#0c0c0e] shadow-[0_5px_14px_-4px_rgba(0,0,0,0.45)]'
                        : 'bg-[#111114] font-semibold text-white shadow-[0_5px_14px_-4px_rgba(17,17,20,0.28)]'
                      : dark
                        ? 'text-[#8e8e98] hover:bg-white/[0.05] hover:text-[#f2f2f5]'
                        : 'text-[#5c5c66] hover:bg-[#f4f4f6] hover:text-[#111114]'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon size={15.5} strokeWidth={active ? 2 : 1.65} className={active ? '' : 'opacity-75'} />
                    <span>{item.label}</span>
                  </span>
                  {typeof item.count === 'number' && item.count > 0 && (
                    <span className={`text-[10.5px] tabular-nums ${active ? 'opacity-70' : 'opacity-50'}`}>{item.count}</span>
                  )}
                </button>
              );
            })}
          </div>

          <div
            className={`mx-2 my-3 h-px ${
              dark ? 'bg-white/[0.07]' : 'bg-[#e6e6eb]'
            }`}
          />

          <div className={`px-2.5 pb-1.5 text-[10.5px] font-semibold tracking-[0.04em] ${dark ? 'text-[#6c6c76]' : 'text-[#9e9ea8]'}`}>
            研学
          </div>
          <div className="space-y-0.5">
            {secondaryNavItems.map((item) => {
              const Icon = item.icon;
              const active = homeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setHomeSection(item.id)}
                  className={`flex h-[36px] w-full items-center justify-between rounded-[9px] px-2.5 text-[13px] transition-all ${
                    active
                      ? dark
                        ? 'bg-[#f4f4f6] font-semibold text-[#0c0c0e] shadow-[0_5px_14px_-4px_rgba(0,0,0,0.45)]'
                        : 'bg-[#111114] font-semibold text-white shadow-[0_5px_14px_-4px_rgba(17,17,20,0.28)]'
                      : dark
                        ? 'text-[#8e8e98] hover:bg-white/[0.05] hover:text-[#f2f2f5]'
                        : 'text-[#5c5c66] hover:bg-[#f4f4f6] hover:text-[#111114]'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon size={15.5} strokeWidth={active ? 2 : 1.65} className={active ? '' : 'opacity-75'} />
                    <span>{item.label}</span>
                  </span>
                  {typeof item.count === 'number' && item.count > 0 && (
                    <span
                      className={`text-[10.5px] tabular-nums ${
                        active
                          ? 'opacity-75'
                          : item.accent
                            ? 'font-semibold text-[#52a675]'
                            : 'opacity-50'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>

        {/* Bottom Braun Pomodoro dial + study-set switcher + Theme & Settings */}
        <div className={`relative space-y-2 border-t px-3 py-3 ${dark ? 'border-white/[0.07]' : 'border-[#e6e6eb]'}`}>
          {availableUpdate && (
            <button
              type="button"
              onClick={() => {
                setSettingsSection('update');
                setSettingsOpen(true);
              }}
              className="updf-ai-btn flex h-[32px] w-full items-center justify-center gap-1.5 rounded-[9px] px-2.5 text-[11.5px] font-medium"
            >
              <Download size={13} />
              <span>发现新版 v{availableUpdate.latestVersion}</span>
            </button>
          )}
          {/* Compact Braun Rotary Tick Pomodoro */}
          <div className="relative">
            <BraunPomodoroStrip
              pomodoro={pomodoro}
              theme={theme}
              onOpenPopover={() => setSidebarPomodoroOpen((v) => !v)}
            />

            {sidebarPomodoroOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onMouseDown={() => setSidebarPomodoroOpen(false)}
                />
                <div className="absolute bottom-[68px] left-0 z-50">
                  <PomodoroPopover
                    pomodoro={pomodoro}
                    theme={theme}
                    boundTitle={activeStudySet?.name || '个人文库'}
                    onClose={() => setSidebarPomodoroOpen(false)}
                  />
                </div>
              </>
            )}
          </div>

          <div className="relative">
            <select
              value={activeStudySetId ?? ''}
              onChange={(e) => e.target.value && handleSelectStudySet(e.target.value)}
              disabled={studySets.length === 0}
              aria-label="切换学习集"
              className={`h-[34px] w-full cursor-pointer truncate appearance-none rounded-[10px] pl-3 pr-7 text-[12px] font-medium outline-none transition-colors ${
                dark
                  ? 'bg-white/[0.05] text-[#d8d8de] hover:bg-white/[0.08]'
                  : 'bg-white/75 text-[#2c2c2e] shadow-[0_1px_4px_rgba(0,0,0,0.03)] hover:bg-white'
              }`}
            >
              {studySets.length === 0 && <option value="">暂无学习集</option>}
              {sortedStudySetsForSelect.map((s) => (
                <option key={s.id} value={s.id} className={dark ? 'bg-[#1c1c1e]' : 'bg-white'}>
                  {getDisplayStudySetName(s)}
                </option>
              ))}
            </select>
            <ChevronDown size={12} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 opacity-50" />
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleTriggerSync(false)}
              className={`flex h-[32px] flex-1 items-center justify-center gap-1.5 rounded-[10px] text-[12px] transition-colors ${
                dark ? 'text-[#98989f] hover:bg-white/[0.06] hover:text-white' : 'text-[#555558] hover:bg-white/70 hover:text-[#1c1c1e]'
              }`}
              aria-label="坚果云同步"
            >
              {syncing ? <Loader2 size={13.5} className="animate-spin text-[#7463ff]" /> : <Cloud size={14} />}
              <span>同步</span>
            </button>
            <button
              type="button"
              onClick={cycleThemePref}
              data-tip={
                themePref === 'system'
                  ? '跟随系统'
                  : themePref === 'dark'
                    ? '深色模式'
                    : '浅色模式'
              }
              data-tip-pos="top"
              className={`flex h-[32px] w-[34px] shrink-0 items-center justify-center rounded-[10px] text-[12px] transition-colors ${
                dark ? 'text-[#98989f] hover:bg-white/[0.06] hover:text-white' : 'text-[#555558] hover:bg-white/70 hover:text-[#1c1c1e]'
              }`}
              aria-label="切换外观（跟随系统/深色/浅色）"
            >
              {themePref === 'system' ? (
                <Monitor size={14} />
              ) : dark ? (
                <Moon size={14} />
              ) : (
                <Sun size={14} />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setSettingsSection('appearance');
                setSettingsOpen(true);
              }}
              className={`relative flex h-[32px] flex-1 items-center justify-center gap-1.5 rounded-[10px] text-[12px] transition-colors ${
                dark ? 'text-[#98989f] hover:bg-white/[0.06] hover:text-white' : 'text-[#555558] hover:bg-white/70 hover:text-[#1c1c1e]'
              }`}
              aria-label="设置"
            >
              <Settings2 size={14} />
              <span>设置</span>
              {!aiConfigured && <span className="h-1.5 w-1.5 rounded-full bg-[#3b82f6]" />}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {homeSection === 'home' && (
          <HomeDashboard
            theme={theme}
            studySets={studySets}
            excerpts={excerpts}
            flashcardCount={flashcards.length}
            dueCount={dueCount}
            pomodoro={pomodoro}
            onOpenDoc={(setId, docId) => {
              if (setId !== activeStudySetId) setActiveStudySetId(setId);
              openStandaloneReader(docId, 'home', 'single', setId);
            }}
            onEnterStudySet={openStudySetWorkspace}
            onNavigate={(t) => setHomeSection(t)}
            onCreateStudySet={handleCreateStudySet}
            onOpenCreateStudySetFromLibrary={() => openCreateStudySetFromLibrary()}
            onUploadPdf={handleUploadPdf}
          />
        )}

        {homeSection === 'pdfs' && (
          <PdfLibraryPage
            theme={theme}
            studySet={activeStudySet}
            studySets={studySets}
            standaloneSetId={standaloneSetId}
            excerpts={excerpts}
            dueCount={dueCount}
            flashcardCount={flashcards.length}
            booting={booting}
            mode="pdf"
            onOpenDoc={(setId, docId) => {
              if (setId !== activeStudySetId) setActiveStudySetId(setId);
              openStandaloneReader(docId, 'pdfs', 'single', setId);
            }}
            onUploadPdf={handleUploadPdf}
            onImportFolder={handleImportFolder}
            onDeleteDoc={handleDeleteDoc}
            onDeleteDocs={handleDeleteDocs}
            onCreateStudySetFromExistingDocs={async (items) => openCreateStudySetFromLibrary(items)}
            onOpenCreateStudySetFromLibrary={() => openCreateStudySetFromLibrary()}
            onQuickNavigate={(t) => setHomeSection(t)}
          />
        )}

        {homeSection === 'studysets' && (
          <StudySetsPage
            theme={theme}
            studySets={studySets}
            activeStudySetId={activeStudySetId}
            onSelectStudySet={handleSelectStudySet}
            onCreateStudySet={handleCreateStudySet}
            onCreateStudySetFromFiles={handleCreateStudySetFromFiles}
            onCreateStudySetFromFolder={handleCreateStudySetFromFolder}
            onOpenCreateStudySetFromLibrary={() => openCreateStudySetFromLibrary()}
            onRenameStudySet={handleRenameStudySet}
            onDeleteStudySet={handleDeleteStudySet}
            onDeleteStudySets={handleDeleteStudySets}
            onDeleteDocs={handleDeleteDocs}
            onEnterStudySet={openStudySetWorkspace}
            onOpenDocFromSet={(setId, docId) => {
              if (setId !== activeStudySetId) setActiveStudySetId(setId);
              openStandaloneReader(docId, 'studysets', 'studyset', setId);
            }}
            onUploadPdfToSet={async (setId, file) => {
              await handleUploadPdfToSet(setId, file);
            }}
            onImportFolderToSet={handleImportFolderToSet}
          />
        )}

        {homeSection === 'gdrive' && (
          <GoogleDrivePage
            theme={theme}
            activeStudySet={activeStudySet}
            studySets={studySets}
            onOpenSettings={() => {
              setSettingsSection('gdrive');
              setSettingsOpen(true);
            }}
            onOpenExistingDoc={(setId, docId) => {
              if (setId !== activeStudySetId) setActiveStudySetId(setId);
              openStandaloneReader(docId, 'gdrive', 'studyset', setId);
            }}
            onImportedDoc={async (doc, openImmediately) => {
              await reloadAllFromServer();
              if (openImmediately) {
                openStandaloneReader(doc.id, 'gdrive', 'studyset');
              }
            }}
            onImportedFolder={async (res, createdNew) => {
              await reloadAllFromServer();
              if (createdNew) setActiveStudySetId(res.studySet.id);
              const failed = res.failed ?? 0;
              const suffixParts: string[] = [];
              if (res.skipped > 0) suffixParts.push(`跳过 ${res.skipped} 份重复`);
              if (failed > 0) suffixParts.push(`失败 ${failed} 份`);
              const suffix = suffixParts.length > 0 ? `（${suffixParts.join(' · ')}）` : '';
              const baseMsg = createdNew
                ? `已从云盘「${res.folderName}」同步至学习集「${res.studySet.name}」：新增 ${res.added.length} 份${suffix}`
                : `已从云盘「${res.folderName}」加入 ${res.added.length} 份文档${suffix}`;
              showToast(
                failed > 0 && res.lastError ? `${baseMsg} · ${res.lastError}` : baseMsg,
                failed > 0 && res.added.length === 0 ? 'error' : 'success',
                failed > 0 ? 5000 : 3500
              );
            }}
            onSyncCompleted={reloadAllFromServer}
            onNotify={(msg, kind = 'info') => showToast(msg, kind)}
          />
        )}

        {homeSection === 'mindmap' && activeStudySet && (
          <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-transparent">
            <div className="flex h-[52px] shrink-0 items-center justify-between px-6">
              <div className="flex items-center gap-2.5">
                <h1 className="text-[20px] font-bold tracking-tight">
                  脑图画布 <span className="ml-1 text-[13px] font-normal text-[#8e8e93]">({excerpts.length})</span>
                </h1>
              </div>
              <span className="hidden text-[12px] text-[#8e8e93] sm:inline">
                点击卡片页码直达原文 · 拖拽卡片自由构建层级 · 一键变闪卡
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              <MindmapStudio
                studySetName={activeStudySet.name}
                studySets={studySets}
                activeStudySetId={activeStudySet.id}
                onSelectStudySet={handleSelectStudySet}
                docTitle={activeStudySet.name}
                activeDocId={null}
                docs={activeStudySet.docs}
                theme={theme}
                excerpts={excerpts}
                selectedExcerptId={selectedExcerptId}
                mode="full"
                activeParentId={activeMindmapParentId}
                onSetActiveParent={setActiveMindmapParentId}
                onJumpToAnchor={handleJumpToAnchor}
                onUpdateExcerpt={handleUpdateExcerpt}
                onDeleteExcerpt={handleDeleteExcerpt}
                onQuickTitleCard={handleQuickTitleCard}
                onRateExcerptFsrs={handleRateExcerptFsrs}
              />
            </div>
          </div>
        )}

        {homeSection === 'excerpts' && activeStudySet && (
          <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-transparent">
            <div className="flex h-[52px] shrink-0 items-center justify-between px-6">
              <h1 className="text-[20px] font-bold tracking-tight">
                摘录库 <span className="ml-1 text-[13px] font-normal text-[#8e8e93]">({excerpts.length})</span>
              </h1>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={excerpts.length === 0}
                  onClick={() => {
                    const md = exportNotesToMarkdown({
                      title: activeStudySet.name,
                      docs: activeStudySet.docs,
                      excerpts,
                    });
                    void copyMarkdownText(md).then(() => showToast('已复制整组 Markdown 笔记', 'success'));
                  }}
                  className={`inline-flex h-[30px] items-center gap-1.5 rounded-full px-3 text-[12px] font-medium transition-colors disabled:opacity-40 ${
                    dark
                      ? 'bg-white/[0.08] text-white hover:bg-white/[0.14]'
                      : 'bg-white text-[#1c1c1e] shadow-xs hover:bg-black/[0.03]'
                  }`}
                >
                  <Copy size={12.5} />
                  <span>复制 Markdown</span>
                </button>
                <button
                  type="button"
                  disabled={excerpts.length === 0}
                  onClick={() => {
                    const md = exportNotesToMarkdown({
                      title: activeStudySet.name,
                      docs: activeStudySet.docs,
                      excerpts,
                    });
                    downloadMarkdownFile(`${activeStudySet.name}-研学笔记`, md);
                    showToast('已导出 Markdown 文件', 'success');
                  }}
                  className="updf-ai-btn inline-flex h-[30px] items-center gap-1.5 rounded-full px-3.5 text-[12px] font-medium disabled:opacity-40"
                >
                  <Download size={12.5} />
                  <span>导出 .md</span>
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              <div className="mx-auto h-full max-w-4xl">
                <ExcerptList
                  studySet={activeStudySet}
                  theme={theme}
                  excerpts={excerpts}
                  selectedExcerptId={selectedExcerptId}
                  checkedExcerptIds={checkedExcerptIds}
                  onToggleCheck={handleToggleCheck}
                  onCheckAll={setCheckedExcerptIds}
                  onJumpToAnchor={handleJumpToAnchor}
                  onUpdateExcerpt={handleUpdateExcerpt}
                  onDeleteExcerpt={handleDeleteExcerpt}
                  onOcrExcerpt={handleOcrExcerpt}
                  onMakeCardFromExcerpt={handleMakeCardFromExcerpt}
                />
              </div>
            </div>
          </div>
        )}

        {homeSection === 'review' && (
          <div className="flex h-full min-h-0 flex-1 flex-col bg-transparent">
            <div className="flex h-[52px] shrink-0 items-center justify-between px-6">
              <h1 className="text-[20px] font-bold tracking-tight">
                FSRS-7 复习{dueCount > 0 ? <span className="ml-1.5 text-[13px] font-medium text-[#3b82f6]">({dueCount} 到期)</span> : ''}
              </h1>
              <button
                type="button"
                onClick={() => setHomeSection('cards')}
                className={`rounded-full px-3.5 py-1.5 text-[12px] font-medium transition-colors ${
                  dark ? 'bg-white/10 text-white hover:bg-white/15' : 'bg-white text-[#1c1c1e] shadow-sm hover:bg-white/80'
                }`}
              >
                闪卡库 ({flashcards.length})
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              <div className="mx-auto h-full max-w-3xl">
                <ReviewMode
                  theme={theme}
                  flashcards={flashcards}
                  onRateCard={handleRateCard}
                  onJumpToAnchor={handleJumpToAnchor}
                />
              </div>
            </div>
          </div>
        )}

        {homeSection === 'cards' && (
          <div className="flex h-full min-h-0 flex-1 flex-col bg-transparent">
            <div className="flex h-[52px] shrink-0 items-center justify-between px-6">
              <h1 className="text-[20px] font-bold tracking-tight">
                闪卡库与 NotebookLM 导入 <span className="ml-1 text-[13px] font-normal text-[#8e8e93]">({flashcards.length})</span>
              </h1>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              <div className="mx-auto h-full max-w-4xl">
                <FlashcardStudio
                  studySetId={activeStudySetId ?? ''}
                  theme={theme}
                  flashcards={flashcards}
                  draftFromExcerpt={draftFromExcerpt}
                  onClearDraft={() => setDraftFromExcerpt(null)}
                  onCreateCard={handleCreateCard}
                  onBatchImportCards={handleBatchImportCards}
                  onUpdateCard={handleUpdateCard}
                  onDeleteCard={handleDeleteCard}
                  onJumpToAnchor={handleJumpToAnchor}
                  onStartReview={() => setHomeSection('review')}
                />
              </div>
            </div>
          </div>
        )}

        {homeSection === 'ai' && (
          <div className="flex h-full min-h-0 flex-1 overflow-hidden bg-transparent">
            {activeStudySet && (
              <aside
                className={`hidden w-[300px] shrink-0 flex-col border-r lg:flex ${
                  dark ? 'border-white/[0.06] bg-[#1a1a1d]' : 'border-black/[0.05] bg-[#e9e9ec]'
                }`}
              >
                <div
                  className={`flex h-[48px] shrink-0 items-center justify-between border-b px-4 text-[12px] font-medium ${
                    dark ? 'border-white/[0.06] text-[#a1a1a6]' : 'border-black/[0.05] text-[#555558]'
                  }`}
                >
                  <span>勾选摘录素材 ({checkedExcerptIds.length || excerpts.length})</span>
                </div>
                <div className="min-h-0 flex-1 overflow-hidden">
                  <ExcerptList
                    studySet={activeStudySet}
                    theme={theme}
                    excerpts={excerpts}
                    selectedExcerptId={selectedExcerptId}
                    checkedExcerptIds={checkedExcerptIds}
                    onToggleCheck={handleToggleCheck}
                    onCheckAll={setCheckedExcerptIds}
                    onJumpToAnchor={handleJumpToAnchor}
                    onUpdateExcerpt={handleUpdateExcerpt}
                    onDeleteExcerpt={handleDeleteExcerpt}
                    onOcrExcerpt={handleOcrExcerpt}
                    onMakeCardFromExcerpt={handleMakeCardFromExcerpt}
                  />
                </div>
              </aside>
            )}
            <section className="min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto h-full max-w-4xl">
                <AiStudyPanel
                  studySetId={activeStudySetId ?? ''}
                  activeDocId={readerDocId}
                  theme={theme}
                  excerpts={excerpts}
                  checkedExcerptIds={checkedExcerptIds}
                  initialPromptSignal={agentPromptSignal}
                  onClearPromptSignal={() => setAgentPromptSignal(null)}
                  onWorkspaceMutated={reloadAllFromServer}
                  onStartPomodoro={(mins, lbl) => {
                    pomodoro.startCustomFocus(mins, lbl);
                    showToast(`已启动 ${mins} 分钟番茄钟 · ${lbl}`, 'success', 2600);
                  }}
                  onJumpToAnchor={handleJumpToAnchor}
                  onCardsGenerated={handleCardsGenerated}
                  onCreateWrongCard={handleCreateCard}
                  onOpenAiSettings={() => {
                    setSettingsSection('ai');
                    setSettingsOpen(true);
                  }}
                />
              </div>
            </section>
          </div>
        )}
      </main>

      {/* Bottom Navigation Bar (Portrait Tablet / Mobile) */}
      <nav
        className={`flex h-[50px] shrink-0 items-center justify-around border-t md:hidden ${sidebarBg}`}
        aria-label="移动端导航"
      >
        {navItems.slice(0, 5).map((item) => {
          const Icon = item.icon;
          const active = homeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setHomeSection(item.id)}
              className={`flex flex-col items-center gap-0.5 px-2 py-1 text-[10px] ${
                active
                  ? dark
                    ? 'font-medium text-[#4ea1ff]'
                    : 'font-medium text-[#0060df]'
                  : dark
                    ? 'text-[#8e8e93]'
                    : 'text-[#6e6e73]'
              }`}
            >
              <Icon size={16} strokeWidth={1.7} />
              <span>{item.label.replace('FSRS ', '').replace('管理', '')}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setHomeSection('ai')}
          className={`flex flex-col items-center gap-0.5 px-2 py-1 text-[10px] ${
            homeSection === 'ai'
              ? dark
                ? 'font-medium text-[#4ea1ff]'
                : 'font-medium text-[#0060df]'
              : dark
                ? 'text-[#8e8e93]'
                : 'text-[#6e6e73]'
          }`}
        >
          <Sparkles size={16} strokeWidth={1.7} />
          <span>AI</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setSettingsSection(availableUpdate ? 'update' : 'appearance');
            setSettingsOpen(true);
          }}
          className={`relative flex flex-col items-center gap-0.5 px-2 py-1 text-[10px] ${
            dark ? 'text-[#8e8e93]' : 'text-[#6e6e73]'
          }`}
        >
          <Settings2 size={16} strokeWidth={1.7} />
          <span>设置</span>
          {availableUpdate && (
            <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-[#7463ff]" />
          )}
        </button>
      </nav>

      {/* Pomodoro Completion Recap Banner */}
      {pomodoro.finishedBanner && (
        <PomodoroFinishToast
          banner={pomodoro.finishedBanner}
          theme={theme}
          onStartBreak={() => {
            pomodoro.dismissFinishedBanner();
            pomodoro.switchMode('shortBreak', true);
          }}
          onAskAiRecap={handleTriggerPomodoroRecap}
          onDismiss={pomodoro.dismissFinishedBanner}
        />
      )}

      {/* Toasts */}
      <ToastStack toasts={toasts} dark={dark} onDismiss={dismissToast} />

      {/* Create Study Set from Imported PDFs Modal */}
      <CreateStudySetFromLibraryModal
        open={createSetFromLibOpen}
        theme={theme}
        studySets={studySets}
        initialSelected={createSetFromLibInitial}
        onClose={() => setCreateSetFromLibOpen(false)}
        onConfirm={handleCreateStudySetFromExistingDocs}
      />

      {/* Hidden File Picker for Android Widget "+" Quick Import */}
      <input
        ref={widgetQuickImportInputRef}
        type="file"
        multiple
        accept=".pdf,.epub,.docx,.md,.markdown,.txt,.html,.htm"
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length === 0) return;
          void (async () => {
            const shelfId = await ensureStandalonePdfSetId();
            let lastDoc: StudyDoc | null = null;
            for (const f of files) {
              const d = await handleUploadPdfToSet(shelfId, f, true);
              if (d) lastDoc = d;
            }
            if (lastDoc) {
              setActiveStudySetId(shelfId);
              openStandaloneReader(lastDoc.id, 'pdfs', 'single', shelfId);
            }
          })();
        }}
      />

      {/* Settings Modal */}
      <SettingsModal
        open={settingsOpen}
        theme={theme}
        initialSection={settingsSection}
        uiPrefs={uiPrefs}
        onUpdateUiPrefs={updateUiPrefs}
        onResetUiPrefs={resetUiPrefs}
        pomodoroFocusMinutes={pomodoro.settings.focusMinutes}
        pomodoroSoundEnabled={pomodoro.settings.soundEnabled}
        onChangePomodoroFocus={pomodoro.updateFocusMinutes}
        onTogglePomodoroSound={pomodoro.toggleSound}
        onClose={() => setSettingsOpen(false)}
        onAiSettingsSaved={(saved) => {
          setAiSettings(saved);
          showToast('AI 配置已保存', 'success');
        }}
        onSyncCompleted={(res) => void handleSyncCompleted(res)}
        onServerInfo={setServerInfo}
        onNotify={(msg) => showToast(msg, 'success')}
      />
    </div>
  );
}

function ToastStack({
  toasts,
  dark,
  onDismiss,
}: {
  toasts: Toast[];
  dark: boolean;
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed bottom-3 left-1/2 z-[90] flex w-[calc(100%-1.5rem)] max-w-sm -translate-x-1/2 flex-col items-center gap-1.5">
      {toasts.map((t) => {
        const tone =
          t.kind === 'error'
            ? dark
              ? 'border-[#5c2b2b] bg-[#2d1c1c] text-[#fca5a5]'
              : 'border-[#e5c2c2] bg-[#fff5f5] text-[#9b2c2c]'
            : dark
              ? 'border-[#3d3d40] bg-[#2a2a2d] text-[#e5e5e7]'
              : 'border-[#d4d4d4] bg-white text-[#262626]';
        const Icon =
          t.kind === 'success' ? CircleCheck : t.kind === 'error' ? CircleAlert : BookOpen;
        return (
          <div
            key={t.id}
            role="status"
            className={`pointer-events-auto flex w-full items-center gap-2 rounded-full border px-4 py-2 text-[12px] ${
              t.kind === 'error'
                ? tone
                : dark
                  ? 'updf-glass-pill-dark text-[#f2f2f7]'
                  : 'updf-glass-pill-light text-[#1c1c1e]'
            }`}
          >
            <Icon size={14} className="shrink-0 opacity-75" />
            <span className="min-w-0 flex-1 break-words">{t.message}</span>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              className="shrink-0 rounded p-0.5 opacity-55 hover:opacity-100"
              aria-label="关闭提示"
            >
              <X size={12} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export type { ServerInfo };
