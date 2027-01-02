import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  extendPenSelectionToPoint,
  startPenSelectionAtPoint,
  type PenSelectionAnchor,
} from '../utils/penTextSelect';
import {
  DEFAULT_STYLUS_BTN1_TRIGGER,
  DEFAULT_STYLUS_BTN2_TRIGGER,
  matchesStylusTrigger,
  type StylusButtonEventDetail,
  type StylusShortcutAction,
} from '../utils/stylusShortcuts';
import {
  AlignLeft,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Eraser,
  Eye,
  EyeOff,
  FilePenLine,
  FileText,
  FileUp,
  FolderOpen,
  FolderUp,
  Globe,
  Highlighter,
  Home,
  LayoutGrid,
  Layers,
  ListChecks,
  ListTree,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Monitor,
  Moon,
  MoreHorizontal,
  Network,
  NotebookPen,
  PanelRight,
  Pause,
  PenLine,
  PenTool,
  Play,
  Plus,
  RotateCcw,
  ScanLine,
  Settings2,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Square,
  SquareDashedMousePointer,
  Sun,
  Timer,
  Trash2,
  Underline,
  Volume2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { isStandaloneMobileRuntime } from '../platform/mobileApiAdapter';
import {
  ZOTERO_COLORS,
  type ActiveJumpTarget,
  type BacklinkAnchor,
  type DocumentInkData,
  type Excerpt,
  type Flashcard,
  type InkStroke,
  type MindmapDraftNode,
  type ReaderFilterMode,
  type ReaderToolMode,
  type RecallConfig,
  type StudyDoc,
  type StudySet,
  type TranslateLookupResult,
  type UiTheme,
} from '../../shared/types';
import PdfPageLayer from './PdfPageLayer';
import PdfCoverThumb from './PdfCoverThumb';
import PdfReflowView from './PdfReflowView';
import ReflowableDocView from './ReflowableDocView';
import ReadestHighlightsPane from './ReadestHighlightsPane';
import ReaderRightStudio, {
  type PendingCropForAi,
  type RightStudioTab,
} from './ReaderRightStudio';
import {
  PomodoroPopover,
  formatMmSs,
  type UsePomodoroReturn,
} from './PomodoroWidget';
import { READ_FONT_STACKS, type UiPreferences } from '../utils/uiPreferences';
import {
  loadRecallConfig,
  saveRecallConfig,
  shouldOccludeExcerptInDoc,
} from '../utils/recallConfig';
import type { ReviewRating } from '../utils/sm2';
import RecallSettingsPopover from './RecallSettingsPopover';
import RecallHintPopover, { type RecallHintTarget } from './RecallHintPopover';
import FeynmanTestModal, { type FeynmanTarget } from './FeynmanTestModal';
import FloatingDocNavSheet, { type FloatingNavTab } from './FloatingDocNavSheet';
import LeftReaderPopovers, { type LeftPopoverKind } from './LeftReaderPopovers';
import {
  clearCachedAiOutline,
  generateAiPdfOutline,
  loadCachedAiOutline,
  saveCachedAiOutline,
} from '../utils/aiTocGenerator';
import {
  FOLDER_INPUT_ATTRS,
  extractDroppedFiles,
  pickNativeDirectory,
} from '../utils/folderImport';
import {
  buildTtsAudioUrl,
  detectSpeechLang,
  getActiveAudioElement,
  prefetchTtsSentence,
  splitIntoSpeakableSentences,
  stopAllSpeech,
} from '../utils/speechTts';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfWorkspaceProps {
  studySet: StudySet;
  studySets?: StudySet[];
  onSelectStudySet?: (setId: string) => void;
  activeDocId: string | null;
  /** When opened from pure PDF view, focus single doc tab; when opened from Study Set, show all docs in set! */
  singleDocFocus?: boolean;
  theme: UiTheme;
  onSelectDoc: (docId: string) => void;
  onUploadPdf: (file: File) => Promise<void>;
  onImportFolder?: (payload: {
    dirPath?: string;
    files?: File[];
    folderName?: string | null;
    pdfOnly?: boolean;
  }) => Promise<void>;
  onDeleteDoc: (docId: string) => Promise<void>;
  onDeleteDocs?: (docIds: string[]) => Promise<void>;
  onDeleteStudySet?: (setId: string) => Promise<void>;
  excerpts: Excerpt[];
  selectedExcerptId: string | null;
  onSelectExcerpt: (excerptId: string) => void;
  onCreateExcerpt: (payload: {
    anchor: BacklinkAnchor;
    kind: 'crop' | 'text';
    text: string;
    title?: string;
    isTitleOnly?: boolean;
    comment?: string;
    cropDataUrl?: string;
    color: string;
    style?: 'highlight' | 'underline';
    tags?: string[];
    createCardImmediately?: boolean;
  }) => Promise<void>;
  activeJumpTarget: ActiveJumpTarget | null;
  onDocMetaUpdate: (
    docId: string,
    patch: {
      pageCount?: number;
      lastPage?: number;
      lastScrollFraction?: number;
      lastReadAt?: number;
      progressUpdatedAt?: number;
      readSeconds?: number;
    }
  ) => void;
  /** Hide inner doc tab strip when parent renders a unified Zotero 7 top tab bar */
  hideTabBar?: boolean;
  /** Standalone reader mode: top-left back button to return to external Home Shell */
  onBack?: () => void;
  backLabel?: string;
  /** Optional right annotation sidebar toggle rendered at far right of reader toolbar */
  rightSidebarOpen?: boolean;
  onToggleRightSidebar?: () => void;
  /** Readest unified left sidebar highlight/note actions */
  onJumpToAnchor?: (anchor: BacklinkAnchor, excerptId?: string) => void;
  onUpdateExcerpt?: (excerptId: string, patch: Partial<Excerpt>) => Promise<void>;
  onDeleteExcerpt?: (excerptId: string) => Promise<void>;
  onOcrExcerpt?: (excerptId: string) => Promise<void>;
  onMakeCardFromExcerpt?: (excerpt: Excerpt) => void;
  onQuickTitleCard?: (excerpt: Excerpt, children?: Excerpt[]) => Promise<void>;
  onImportMindmapNodes?: (payload: {
    nodes: MindmapDraftNode[];
    replaceDocId?: string | null;
    replaceAllInSet?: boolean;
  }) => Promise<number>;
  onSaveVocabCard?: (
    result: TranslateLookupResult,
    anchor: { docId: string; docTitle: string; page: number }
  ) => Promise<void>;
  activeMindmapParentId?: string | null;
  onSetActiveMindmapParent?: (id: string | null) => void;
  onCardsGenerated?: (cards: Flashcard[]) => void;
  themePref?: 'system' | 'zotero-light' | 'dark';
  onToggleTheme?: () => void;
  onOpenSettings?: () => void;
  syncing?: boolean;
  onTriggerSync?: () => void;
  pomodoro?: UsePomodoroReturn;
  uiPrefs?: UiPreferences;
  onUpdateUiPrefs?: (patch: Partial<UiPreferences>) => void;
  onRateExcerptFsrs?: (excerpt: Excerpt, rating: ReviewRating, children?: Excerpt[]) => Promise<void>;
}

// ---------------------------------------------------------------------------
// Static configuration
// ---------------------------------------------------------------------------

const ZOTERO_INK_BLACK = '#1c1917';

const TOOL_BUTTONS: Array<{
  id: ReaderToolMode;
  label: string;
  hint: string;
  icon: typeof PenLine;
}> = [
  { id: 'select', label: '标注文本', hint: '标注文本', icon: SquareDashedMousePointer },
  { id: 'crop', label: '框选截图', hint: '框选截图', icon: ScanLine },
  { id: 'pen', label: '手写笔', hint: '手写笔', icon: PenLine },
  { id: 'highlighter', label: '荧光笔', hint: '荧光笔', icon: Highlighter },
  { id: 'eraser', label: '橡皮', hint: '橡皮', icon: Eraser },
];

const FILTER_MODES: Array<{ id: ReaderFilterMode; label: string }> = [
  { id: 'normal', label: '原版' },
  { id: 'enhance', label: '增强' },
  { id: 'warm', label: '暖纸' },
  { id: 'dark', label: '夜间' },
];

const WIDTH_LEVELS: Array<{ label: string; pen: number; highlighter: number }> = [
  { label: '细', pen: 0.0024, highlighter: 0.007 },
  { label: '中', pen: 0.0038, highlighter: 0.0125 },
  { label: '粗', pen: 0.0062, highlighter: 0.021 },
];

const MIN_ZOOM = 0.4;
const MAX_ZOOM = 4;
const PAGE_GAP = 6;
const FULL_PAGE_HEIGHT = 1_000_000;

const PREF_KEY = 'studyreader.readerPrefs.v1';

interface ReaderPrefs {
  tool?: ReaderToolMode;
  annotationStyle?: 'highlight' | 'underline';
  color?: string;
  widthLevel?: number;
  stylusOnly?: boolean;
  filter?: ReaderFilterMode;
  tocOpen?: boolean;
  zoom?: number;
}

function loadPrefs(): ReaderPrefs {
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as ReaderPrefs) : {};
  } catch {
    return {};
  }
}

function savePrefs(prefs: ReaderPrefs) {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
  } catch {
    /* storage may be unavailable */
  }
}

// ---------------------------------------------------------------------------
// PDF page geometry
// ---------------------------------------------------------------------------

interface Dim {
  w: number;
  h: number;
}

interface PageLayout {
  x: number;
  y: number;
  width: number;
  height: number;
}

function computeLayout(pages: Array<Dim | undefined>, fallback: Dim, zoom: number): PageLayout[] {
  const out: PageLayout[] = [];
  let y = 0;
  for (const p of pages) {
    const dim = p ?? fallback;
    const width = Math.max(30, Math.round(dim.w * zoom));
    const height = Math.max(30, Math.round(dim.h * zoom));
    out.push({ x: 0, y, width, height });
    y += height + PAGE_GAP;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Outline (TOC)
// ---------------------------------------------------------------------------

interface OutlineItem {
  id: string;
  title: string;
  dest: string | unknown[] | null;
  items: OutlineItem[];
  page?: number;
}

function normalizeOutline(raw: unknown, prefix: string): OutlineItem[] {
  if (!Array.isArray(raw)) return [];
  const out: OutlineItem[] = [];
  raw.forEach((entry, i) => {
    if (!entry || typeof entry !== 'object') return;
    const e = entry as {
      title?: unknown;
      dest?: unknown;
      items?: unknown;
    };
    out.push({
      id: `${prefix}.${i}`,
      title: typeof e.title === 'string' && e.title.trim() ? e.title.trim() : '未命名目录',
      dest: (e.dest as string | unknown[] | null) ?? null,
      items: normalizeOutline(e.items, `${prefix}.${i}`),
    });
  });
  return out;
}

async function resolveDestToPage(
  doc: pdfjsLib.PDFDocumentProxy,
  dest: string | unknown[] | null
): Promise<number | null> {
  if (!dest) return null;
  try {
    let explicit: unknown[] | null = null;
    if (typeof dest === 'string') {
      explicit = (await doc.getDestination(dest)) as unknown[] | null;
    } else if (Array.isArray(dest)) {
      explicit = dest;
    }
    if (!explicit || explicit.length === 0) return null;
    const pageRef = explicit[0];
    if (typeof pageRef === 'number') {
      const page = Math.trunc(pageRef) + 1;
      return page >= 1 && page <= doc.numPages ? page : null;
    }
    const index = await doc.getPageIndex(pageRef as { num: number; gen: number });
    if (typeof index === 'number' && index >= 0) {
      const page = index + 1;
      return page <= doc.numPages ? page : null;
    }
  } catch {
    return null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function PdfWorkspace(props: PdfWorkspaceProps) {
  const {
    studySet,
    studySets = [],
    onSelectStudySet,
    activeDocId,
    singleDocFocus = false,
    theme,
    onSelectDoc,
    onUploadPdf,
    onImportFolder,
    onDeleteDoc,
    onDeleteDocs,
    onDeleteStudySet,
    excerpts,
    selectedExcerptId,
    onSelectExcerpt,
    onCreateExcerpt,
    activeJumpTarget,
    onDocMetaUpdate,
    hideTabBar = false,
    onBack,
    backLabel,
    rightSidebarOpen,
    onToggleRightSidebar,
    onJumpToAnchor,
    onUpdateExcerpt,
    onDeleteExcerpt,
    onOcrExcerpt,
    onMakeCardFromExcerpt,
    onQuickTitleCard,
    onImportMindmapNodes,
    onSaveVocabCard,
    activeMindmapParentId = null,
    onSetActiveMindmapParent,
    onCardsGenerated,
    themePref = 'system',
    onToggleTheme,
    onOpenSettings,
    syncing = false,
    onTriggerSync,
    pomodoro,
    uiPrefs,
    onUpdateUiPrefs,
    onRateExcerptFsrs,
  } = props;

  const [docManagerOpen, setDocManagerOpen] = useState(false);
  const [docMgrSelectedIds, setDocMgrSelectedIds] = useState<Set<string>>(() => new Set());
  const [docMgrDeleting, setDocMgrDeleting] = useState(false);

  const [leftDrawerTab, setLeftDrawerTab] = useState<'pages' | 'toc' | 'notes' | 'options' | null>(null);
  const [leftPopover, setLeftPopover] = useState<LeftPopoverKind>(null);
  const [rightRailOpen, setRightRailOpen] = useState(false);
  const [rightStudioTab, setRightStudioTab] = useState<RightStudioTab | null>(null);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [mindmapWide, setMindmapWide] = useState(false);
  const [customStudioW, setCustomStudioW] = useState<number | null>(null);
  const [draggingStudioSplit, setDraggingStudioSplit] = useState(false);
  const [pendingCropForAi, setPendingCropForAi] = useState<PendingCropForAi | null>(null);
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [editingPageFooter, setEditingPageFooter] = useState(false);
  const [pomodoroOpen, setPomodoroOpen] = useState(false);

  // MarginNote-style Multi-Angle Recall Mode (Document + Mindmap synced!)
  const [recallMode, setRecallMode] = useState(false);
  const [recallConfig, setRecallConfig] = useState<RecallConfig>(() => loadRecallConfig());
  const [recallSettingsOpen, setRecallSettingsOpen] = useState(false);
  const [revealedExcerptIds, setRevealedExcerptIds] = useState<Set<string>>(() => new Set());
  const [revealedBranchIds, setRevealedBranchIds] = useState<Set<string>>(() => new Set());
  const [activeRevealedExcerptId, setActiveRevealedExcerptId] = useState<string | null>(null);
  const [recallResetNonce, setRecallResetNonce] = useState(0);
  const [recallHintTarget, setRecallHintTarget] = useState<RecallHintTarget | null>(null);
  const [feynmanTarget, setFeynmanTarget] = useState<FeynmanTarget | null>(null);

  const recallColorFilter = recallConfig.colorFilter;
  const updateRecallConfig = useCallback((patch: Partial<RecallConfig>) => {
    setRecallConfig((prev) => {
      const next = { ...prev, ...patch };
      saveRecallConfig(next);
      return next;
    });
  }, []);

  // Pure Distraction-Free Reading Mode (hides all top/left/right/bottom bars)
  const [cleanReadMode, setCleanReadMode] = useState(false);
  const [pdfReflowMode, setPdfReflowMode] = useState(false);
  const [reflowReqPage, setReflowReqPage] = useState<{ page: number; nonce: number } | null>(null);
  const reflowNonceRef = useRef(0);
  const prevReflowModeRef = useRef(false);

  // Closed document tabs in the current reader session (closing a tab NEVER deletes the file!)
  const [closedTabIds, setClosedTabIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    setClosedTabIds(new Set());
  }, [studySet.id]);

  // If the active document is selected (e.g. from sidebar / jump / import), ensure its tab is open
  useEffect(() => {
    if (!activeDocId) return;
    setClosedTabIds((prev) => {
      if (!prev.has(activeDocId)) return prev;
      const next = new Set(prev);
      next.delete(activeDocId);
      return next;
    });
  }, [activeDocId]);

  const visibleTabs = useMemo(() => {
    if (singleDocFocus) {
      return studySet.docs.filter((d) => d.id === activeDocId);
    }
    return studySet.docs.filter((d) => !closedTabIds.has(d.id));
  }, [singleDocFocus, studySet.docs, activeDocId, closedTabIds]);

  const handleCloseTab = (doc: StudyDoc, ev: React.MouseEvent) => {
    ev.stopPropagation();
    flushInk();
    flushReadingProgress();
    if (singleDocFocus) {
      onBack?.();
      return;
    }
    const remaining = visibleTabs.filter((d) => d.id !== doc.id);
    setClosedTabIds((prev) => {
      const next = new Set(prev);
      next.add(doc.id);
      return next;
    });
    if (remaining.length === 0) {
      onBack?.();
    } else if (doc.id === activeDocId) {
      const curIdx = visibleTabs.findIndex((d) => d.id === doc.id);
      const fallback = remaining[Math.min(curIdx, remaining.length - 1)] ?? remaining[0];
      onSelectDoc(fallback.id);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && cleanReadMode) {
        if (leftDrawerTab !== null) {
          setLeftDrawerTab(null);
        } else {
          setCleanReadMode(false);
        }
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      const editable =
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        (e.target as HTMLElement | null)?.isContentEditable;
      if (!editable && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'f' || e.key === 'F')) {
        setCleanReadMode((v) => !v);
      } else if (!editable && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'r' || e.key === 'R')) {
        setPdfReflowMode((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cleanReadMode, leftDrawerTab]);

  useEffect(() => {
    setRevealedExcerptIds(new Set());
    setRevealedBranchIds(new Set());
    setActiveRevealedExcerptId(null);
    if (!recallMode) {
      setRecallSettingsOpen(false);
      setRecallHintTarget(null);
    }
  }, [activeDocId, recallMode, recallColorFilter]);

  const toggleRevealExcerpt = useCallback(
    (excerptId: string) => {
      setRevealedExcerptIds((prev) => {
        if (prev.has(excerptId)) {
          const next = new Set(prev);
          next.delete(excerptId);
          setActiveRevealedExcerptId((cur) => (cur === excerptId ? null : cur));
          return next;
        }
        const next =
          recallConfig.afterRevealMode === 'auto-rehide-prev'
            ? new Set<string>()
            : new Set(prev);
        next.add(excerptId);
        setActiveRevealedExcerptId(excerptId);
        return next;
      });
    },
    [recallConfig.afterRevealMode]
  );

  const toggleRevealBranch = useCallback(
    (excerptId: string) => {
      setRevealedBranchIds((prev) => {
        if (prev.has(excerptId)) {
          const next = new Set(prev);
          next.delete(excerptId);
          return next;
        }
        const next =
          recallConfig.afterRevealMode === 'auto-rehide-prev'
            ? new Set<string>()
            : new Set(prev);
        next.add(excerptId);
        return next;
      });
    },
    [recallConfig.afterRevealMode]
  );

  const handleResetAllRecall = useCallback(() => {
    setRevealedExcerptIds(new Set());
    setRevealedBranchIds(new Set());
    setActiveRevealedExcerptId(null);
    setRecallResetNonce((n) => n + 1);
  }, []);

  const recallCandidates = useMemo(
    () =>
      excerpts.filter(
        (e) =>
          (!activeDocId || e.anchor.docId === activeDocId) &&
          shouldOccludeExcerptInDoc(e, recallConfig)
      ),
    [excerpts, activeDocId, recallConfig]
  );

  const collectExcerptDescendants = useCallback(
    (rootId: string): Excerpt[] => {
      const byParent = new Map<string, Excerpt[]>();
      for (const ex of excerpts) {
        if (ex.parentId) {
          const list = byParent.get(ex.parentId) ?? [];
          list.push(ex);
          byParent.set(ex.parentId, list);
        }
      }
      const out: Excerpt[] = [];
      const seen = new Set<string>();
      const walk = (id: string) => {
        for (const kid of byParent.get(id) ?? []) {
          if (seen.has(kid.id)) continue;
          seen.add(kid.id);
          out.push(kid);
          walk(kid.id);
        }
      };
      walk(rootId);
      return out;
    },
    [excerpts]
  );

  const launchRandomFeynman = useCallback(() => {
    const docPool = excerpts.filter(
      (e) =>
        (!activeDocId || e.anchor.docId === activeDocId) &&
        (!recallConfig.colorFilter ||
          e.color.toLowerCase() === recallConfig.colorFilter.toLowerCase())
    );
    const pool = docPool.length > 0 ? docPool : excerpts;
    if (pool.length === 0) return;
    const unrevealed = pool.filter(
      (e) => !revealedExcerptIds.has(e.id) && e.id !== feynmanTarget?.excerpt.id
    );
    const candidates =
      unrevealed.length > 0
        ? unrevealed
        : pool.filter((e) => e.id !== feynmanTarget?.excerpt.id);
    const finalList = candidates.length > 0 ? candidates : pool;
    const picked = finalList[Math.floor(Math.random() * finalList.length)];
    setFeynmanTarget({
      excerpt: picked,
      children: collectExcerptDescendants(picked.id),
    });
  }, [
    excerpts,
    activeDocId,
    recallConfig.colorFilter,
    revealedExcerptIds,
    feynmanTarget?.excerpt.id,
    collectExcerptDescendants,
  ]);

  const revealedRecallCount = useMemo(
    () => recallCandidates.filter((e) => revealedExcerptIds.has(e.id)).length,
    [recallCandidates, revealedExcerptIds]
  );

  // Page / Chapter Read-Aloud TTS Player State
  const [ttsOpen, setTtsOpen] = useState(false);
  const [ttsPlaying, setTtsPlaying] = useState(false);
  const [ttsLoading, setTtsLoading] = useState(false);
  const [ttsSentences, setTtsSentences] = useState<string[]>([]);
  const [ttsIndex, setTtsIndex] = useState(0);
  const [ttsRate, setTtsRate] = useState(1);
  const [ttsContinuous, setTtsContinuous] = useState(true);
  const ttsSessionRef = useRef(0);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsRateRef = useRef(1);
  ttsRateRef.current = ttsRate;
  const ttsContinuousRef = useRef(true);
  ttsContinuousRef.current = ttsContinuous;
  const ttsSentencesRef = useRef<string[]>([]);
  ttsSentencesRef.current = ttsSentences;

  const isDark = theme === 'dark';
  const prefsRef = useRef<ReaderPrefs | null>(null);
  if (prefsRef.current === null) prefsRef.current = loadPrefs();

  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [pageDims, setPageDims] = useState<Dim[]>([]);
  const [fallbackDim, setFallbackDim] = useState<Dim>({ w: 612, h: 792 });
  const [zoom, setZoom] = useState(1.25);
  const didAutoFitDocRef = useRef<string | null>(null);
  const autoFitWidthRef = useRef<boolean>(true);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');

  const [tool, setTool] = useState<ReaderToolMode>(prefsRef.current.tool ?? 'select');
  const [annotationStyle, setAnnotationStyle] = useState<'highlight' | 'underline'>(
    prefsRef.current.annotationStyle ?? 'highlight'
  );
  const [color, setColor] = useState<string>(prefsRef.current.color ?? ZOTERO_COLORS[0].hex);
  const [widthLevel, setWidthLevel] = useState<number>(
    Math.min(2, Math.max(0, prefsRef.current.widthLevel ?? 1))
  );
  const [stylusOnly, setStylusOnly] = useState<boolean>(prefsRef.current.stylusOnly ?? true);
  const initialDayFilter: ReaderFilterMode =
    prefsRef.current.filter && prefsRef.current.filter !== 'dark'
      ? prefsRef.current.filter
      : 'normal';
  const dayFilterRef = useRef<ReaderFilterMode>(initialDayFilter);
  const [filter, setFilter] = useState<ReaderFilterMode>(
    isDark && uiPrefs?.pdfDarkInvert !== false ? 'dark' : initialDayFilter
  );
  const [tocOpen, setTocOpen] = useState<boolean>(false);

  // Automatically invert PDF & document paper in dark mode (respecting user preference)
  useEffect(() => {
    const wantInvert = uiPrefs?.pdfDarkInvert !== false;
    if (isDark && wantInvert) {
      setFilter('dark');
    } else {
      setFilter((cur) => (cur === 'dark' ? dayFilterRef.current : cur));
    }
  }, [isDark, uiPrefs?.pdfDarkInvert]);

  // Sync global reading preferences (annotation style, stylus palm-rejection, TTS defaults)
  useEffect(() => {
    if (!uiPrefs) return;
    setAnnotationStyle(uiPrefs.defaultAnnotationStyle);
    setStylusOnly(uiPrefs.stylusOnly);
    setTtsRate(uiPrefs.defaultTtsRate);
    setTtsContinuous(uiPrefs.ttsContinuous);
  }, [
    uiPrefs?.defaultAnnotationStyle,
    uiPrefs?.stylusOnly,
    uiPrefs?.defaultTtsRate,
    uiPrefs?.ttsContinuous,
  ]);

  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [outlineFlat, setOutlineFlat] = useState<Array<{ page: number; title: string }>>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [aiTocBusy, setAiTocBusy] = useState(false);
  const [aiTocStatus, setAiTocStatus] = useState<string | null>(null);
  const [aiTocError, setAiTocError] = useState<string | null>(null);
  const [usingAiToc, setUsingAiToc] = useState(false);
  const nativeOutlineRef = useRef<OutlineItem[]>([]);
  const [reflowChapters, setReflowChapters] = useState<Array<{ index: number; title: string }>>([]);
  const [requestedReflowChapter, setRequestedReflowChapter] = useState<number | null>(null);

  const activeDocMeta = studySet.docs.find((d) => d.id === activeDocId);
  const readBaseSecondsRef = useRef<number>(0);
  const readDeltaSecondsRef = useRef<number>(0);
  const lastActivityAtRef = useRef<number>(Date.now());
  const readDocIdRef = useRef<string | null>(null);
  const onDocMetaUpdateRef = useRef(onDocMetaUpdate);
  onDocMetaUpdateRef.current = onDocMetaUpdate;

  // Track active reading time per book (ignores hidden tab & idle > 2 min, flushes every 30s & on exit)
  useEffect(() => {
    const docId = activeDocId;
    if (!docId) return;
    readDocIdRef.current = docId;
    readBaseSecondsRef.current = activeDocMeta?.readSeconds ?? 0;
    readDeltaSecondsRef.current = 0;
    lastActivityAtRef.current = Date.now();

    const flush = () => {
      const delta = readDeltaSecondsRef.current;
      if (delta < 5) return;
      const targetDoc = readDocIdRef.current;
      if (!targetDoc) return;
      const nextTotal = readBaseSecondsRef.current + delta;
      readBaseSecondsRef.current = nextTotal;
      readDeltaSecondsRef.current = 0;
      onDocMetaUpdateRef.current(targetDoc, { readSeconds: nextTotal });
    };

    const bumpActivity = () => {
      lastActivityAtRef.current = Date.now();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
      else lastActivityAtRef.current = Date.now();
    };

    const tick = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastActivityAtRef.current > 120_000) return;
      readDeltaSecondsRef.current += 1;
      if (readDeltaSecondsRef.current >= 30) flush();
    }, 1000);

    window.addEventListener('pointerdown', bumpActivity, { passive: true });
    window.addEventListener('scroll', bumpActivity, { passive: true, capture: true });
    window.addEventListener('keydown', bumpActivity, { passive: true });
    window.addEventListener('beforeunload', flush);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(tick);
      window.removeEventListener('pointerdown', bumpActivity);
      window.removeEventListener('scroll', bumpActivity, { capture: true } as EventListenerOptions);
      window.removeEventListener('keydown', bumpActivity);
      window.removeEventListener('beforeunload', flush);
      document.removeEventListener('visibilitychange', onVisibility);
      flush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDocId]);
  const activeFormat =
    activeDocMeta?.format ??
    (/\.(epub)$/i.test(activeDocMeta?.filename || '')
      ? 'epub'
      : /\.(docx)$/i.test(activeDocMeta?.filename || '')
        ? 'docx'
        : /\.(md|markdown)$/i.test(activeDocMeta?.filename || '')
          ? 'md'
          : /\.(txt)$/i.test(activeDocMeta?.filename || '')
            ? 'txt'
            : /\.(html|htm)$/i.test(activeDocMeta?.filename || '')
              ? 'html'
              : 'pdf');
  const isPdfDoc = activeFormat === 'pdf';



  const [inkData, setInkData] = useState<DocumentInkData>({});
  const [inkTouched, setInkTouched] = useState(false);

  const [preparedPages, setPreparedPages] = useState(0);
  const [viewH, setViewH] = useState(800);
  const [scrollTop, setScrollTop] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [busyDocId, setBusyDocId] = useState<string | null>(null);
  const [progressTick, setProgressTick] = useState(0);

  // ------------------------------------------------------------------ refs
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const docRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const loadingTaskRef = useRef<pdfjsLib.PDFDocumentLoadingTask | null>(null);
  const loadedDocIdRef = useRef<string | null>(null);
  const pageCacheRef = useRef<Map<number, pdfjsLib.PDFPageProxy>>(new Map());
  const dimsRef = useRef<Dim[]>([]);
  const savedScrollRef = useRef<{ top: number; height: number; page: number } | null>(null);
  const persistTimerRef = useRef<number | null>(null);
  const pendingInkRef = useRef<{ docId: string; data: DocumentInkData } | null>(null);
  const lastPageSaveRef = useRef<{ docId: string; page: number; frac: number; at: number } | null>(null);
  const progressTimerRef = useRef<number | null>(null);
  const lastJumpNonceRef = useRef<number>(-1);
  const didInitialScrollRef = useRef(false);
  const pageInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const layoutRef = useRef<PageLayout[]>([]);
  const currentPageRef = useRef(1);
  currentPageRef.current = currentPage;
  const activeDocIdRef = useRef<string | null>(activeDocId);
  activeDocIdRef.current = activeDocId;
  const inkDataRef = useRef<DocumentInkData>(inkData);
  inkDataRef.current = inkData;
  const inkDirtyRef = useRef(false);
  const preparedPagesRef = useRef(0);
  preparedPagesRef.current = preparedPages;
  const totalPagesRef = useRef(0);
  totalPagesRef.current = pageDims.length;
  const fallbackDimRef = useRef(fallbackDim);
  fallbackDimRef.current = fallbackDim;

  // ------------------------------------------------------------- persistence
  const scrollToPage = useCallback((page: number, behavior: ScrollBehavior = 'smooth') => {
    const scroller = scrollerRef.current;
    const layout = layoutRef.current[page - 1];
    if (!scroller || !layout) return;
    const target = Math.max(0, layout.y + 10);
    scroller.scrollTo({ top: target, behavior });
    setScrollTop(target);
  }, []);

  useEffect(() => {
    if (prevReflowModeRef.current && !pdfReflowMode && pdfDoc) {
      const target = Math.min(pdfDoc.numPages, Math.max(1, currentPageRef.current));
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        scrollToPage(target, 'auto');
        raf2 = window.requestAnimationFrame(() => {
          scrollToPage(target, 'auto');
        });
      });
      prevReflowModeRef.current = pdfReflowMode;
      return () => {
        window.cancelAnimationFrame(raf1);
        if (raf2) window.cancelAnimationFrame(raf2);
      };
    }
    prevReflowModeRef.current = pdfReflowMode;
  }, [pdfReflowMode, pdfDoc, scrollToPage]);

  useEffect(() => {
    if (!isPdfDoc && pdfReflowMode) setPdfReflowMode(false);
  }, [isPdfDoc, pdfReflowMode]);

  const rememberScroll = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    savedScrollRef.current = {
      top: scroller.scrollTop,
      height: scroller.scrollHeight,
      page: currentPageRef.current,
    };
  }, []);

  const flushInk = useCallback(() => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    const pending = pendingInkRef.current;
    if (!pending) return;
    pendingInkRef.current = null;
    api
      .saveDocInk(studySet.id, pending.docId, pending.data)
      .catch((err) => console.error('[PdfWorkspace] save ink failed', err));
  }, [studySet.id]);

  const scheduleInkPersist = useCallback(
    (docId: string, data: DocumentInkData) => {
      pendingInkRef.current = { docId, data };
      if (persistTimerRef.current !== null) window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = window.setTimeout(() => {
        persistTimerRef.current = null;
        const pending = pendingInkRef.current;
        if (!pending) return;
        pendingInkRef.current = null;
        api
          .saveDocInk(studySet.id, pending.docId, pending.data)
          .catch((err) => console.error('[PdfWorkspace] save ink failed', err));
      }, 500);
    },
    [studySet.id]
  );

  const computeScrollProgress = useCallback((): { page: number; frac: number } | null => {
    const scroller = scrollerRef.current;
    const layout = layoutRef.current;
    if (!scroller || layout.length === 0) return null;
    const curTop = scroller.scrollTop;
    const probe = curTop + Math.min(100, scroller.clientHeight * 0.25);
    let page = 1;
    for (let i = 0; i < layout.length; i++) {
      if (layout[i].y <= probe) page = i + 1;
      else break;
    }
    const item = layout[page - 1];
    const frac = item
      ? Math.min(1, Math.max(0, Math.round(((curTop - item.y) / Math.max(1, item.height)) * 1000) / 1000))
      : 0;
    return { page, frac };
  }, []);

  const flushReadingProgress = useCallback(
    (docIdOverride?: string | null) => {
      if (progressTimerRef.current !== null) {
        window.clearTimeout(progressTimerRef.current);
        progressTimerRef.current = null;
      }
      const targetDocId = docIdOverride ?? activeDocIdRef.current;
      if (!targetDocId || !didInitialScrollRef.current) return;
      const prog = computeScrollProgress();
      if (!prog) return;
      const last = lastPageSaveRef.current;
      if (
        last &&
        last.docId === targetDocId &&
        last.page === prog.page &&
        Math.abs(last.frac - prog.frac) < 0.015
      ) {
        return;
      }
      const now = Date.now();
      lastPageSaveRef.current = { docId: targetDocId, page: prog.page, frac: prog.frac, at: now };
      onDocMetaUpdate(targetDocId, {
        lastPage: prog.page,
        lastScrollFraction: prog.frac,
        lastReadAt: now,
        progressUpdatedAt: now,
      });
    },
    [computeScrollProgress, onDocMetaUpdate]
  );

  const scheduleReadingProgressSave = useCallback(
    (docId: string) => {
      if (progressTimerRef.current !== null) window.clearTimeout(progressTimerRef.current);
      progressTimerRef.current = window.setTimeout(() => {
        progressTimerRef.current = null;
        flushReadingProgress(docId);
      }, 450);
    },
    [flushReadingProgress]
  );

  // Flush pending ink & exact reading progress when leaving / closing the window.
  useEffect(() => {
    const onBeforeUnload = () => {
      flushInk();
      flushReadingProgress();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      flushInk();
      flushReadingProgress();
    };
  }, [flushInk, flushReadingProgress, studySet.id]);

  useEffect(() => {
    return () => {
      if (persistTimerRef.current !== null) window.clearTimeout(persistTimerRef.current);
    };
  }, []);

  // -------------------------------------------------------- doc metadata
  const readyPages = pdfDoc ? pageDims.length : 0;

  // Persist pageCount once the real document geometry is known.
  useEffect(() => {
    if (!pdfDoc || !activeDocId || readyPages <= 0) return;
    const doc = studySet.docs.find((d) => d.id === activeDocId);
    if (!doc) return;
    if (doc.pageCount !== pdfDoc.numPages) {
      onDocMetaUpdate(activeDocId, { pageCount: pdfDoc.numPages });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyPages, pdfDoc, activeDocId]);

  // ------------------------------------------------------- load PDF on switch
  useEffect(() => {
    // Persist outstanding ink & exact reading progress BEFORE leaving the previous document!
    flushInk();
    persistTimerRef.current = null;

    let cancelled = false;
    const prevDocId = loadedDocIdRef.current;
    if (prevDocId && prevDocId !== activeDocId) {
      flushReadingProgress(prevDocId);
    }
    savedScrollRef.current = null;

    loadedDocIdRef.current = activeDocId;
    didInitialScrollRef.current = false;
    setOutline([]);
    setOutlineFlat([]);
    setAiTocBusy(false);
    setAiTocStatus(null);
    setAiTocError(null);
    setUsingAiToc(false);
    nativeOutlineRef.current = [];
    setExpanded(new Set());
    setPreparedPages(0);
    setCurrentPage(1);
    setPageInput('1');
    setLoadError(null);
    setInkData({});
    setInkTouched(false);
    inkDirtyRef.current = false;

    const destroyCurrent = () => {
      pageCacheRef.current.clear();
      const cur = docRef.current;
      docRef.current = null;
      setPdfDoc(null);
      const task = loadingTaskRef.current;
      loadingTaskRef.current = null;
      if (task) {
        try {
          void task.destroy();
        } catch {
          /* noop */
        }
      } else if (cur) {
        try {
          void cur.destroy();
        } catch {
          /* noop */
        }
      }
      setPageDims([]);
    };

    if (!activeDocId) {
      destroyCurrent();
      setLoading(false);
      return;
    }

    if (!isPdfDoc) {
      destroyCurrent();
      setReflowChapters([]);
      setRequestedReflowChapter(null);
      setLoading(false);
      const docMeta = studySet.docs.find((d) => d.id === activeDocId);
      const startChap = Math.max(1, docMeta?.lastPage ?? 1);
      setCurrentPage(startChap);
      setPageInput(String(startChap));
      return;
    }

    destroyCurrent();
    setLoading(true);

    const load = async () => {
      try {
        api.pinPdfUrl(studySet.id, activeDocId);
        const resolvedUrl = await api.resolvePdfUrl(studySet.id, activeDocId);
        if (cancelled) return;
        if (!resolvedUrl) {
          throw new Error('未找到本地 PDF 文件数据，请重新导入或从云盘同步。');
        }
        const task = pdfjsLib.getDocument({
          url: resolvedUrl,
          rangeChunkSize: 65536 * 4,
          disableAutoFetch: true,
          disableStream: false,
          enableXfa: false,
        });
        loadingTaskRef.current = task;
        const doc = await task.promise;
        if (cancelled) {
          void doc.destroy().catch(() => undefined);
          return;
        }

        const n = doc.numPages;
        const docMeta = studySet.docs.find((d) => d.id === activeDocId);
        const targetPage = Math.min(n, Math.max(1, docMeta?.lastPage ?? 1));

        // Fast instant-open: read ONLY page 1 (and targetPage if different) instead of blocking on 25+ pages
        // or relentlessly scanning all 500-800 scanned pages in the background!
        let firstDim: Dim = { w: 612, h: 792 };
        try {
          const p1 = await doc.getPage(1);
          const vp1 = p1.getViewport({ scale: 1 });
          firstDim = { w: vp1.width, h: vp1.height };
        } catch {
          // keep fallback
        }
        const dims: Dim[] = new Array<Dim>(n).fill(firstDim);
        if (targetPage > 1) {
          try {
            const pt = await doc.getPage(targetPage);
            const vpt = pt.getViewport({ scale: 1 });
            dims[targetPage - 1] = { w: vpt.width, h: vpt.height };
          } catch {
            // keep firstDim
          }
        }
        if (cancelled) return;

        docRef.current = doc;
        dimsRef.current = dims;
        setFallbackDim(firstDim);
        setPageDims(dims);
        setPdfDoc(doc);
        setPreparedPages(n);
        setLoading(false);

        setCurrentPage(targetPage);
        setPageInput(String(targetPage));

        // Ink
        const inkPromise = api
          .getDocInk(studySet.id, activeDocId)
          .then((data) => {
            if (cancelled || inkDirtyRef.current) return;
            setInkData(normalizeInk(data));
          })
          .catch(() => {
            if (!cancelled) setInkData({});
          });

        // Defer outline parsing slightly so the first visible page paints instantly!
        const flattenOutlinePages = (list: OutlineItem[]): Array<{ page: number; title: string }> => {
          const out: Array<{ page: number; title: string }> = [];
          const walk = (nodes: OutlineItem[]) => {
            for (const it of nodes) {
              if (it.page) out.push({ page: it.page, title: it.title });
              walk(it.items);
            }
          };
          walk(list);
          return out;
        };
        const outlinePromise = new Promise<void>((resolve) => {
          window.setTimeout(() => resolve(), 250);
        })
          .then(() => (cancelled ? null : doc.getOutline()))
          .then(async (raw) => {
            if (cancelled) return;
            const cachedAi = loadCachedAiOutline(activeDocId);
            if (!raw || raw.length === 0) {
              nativeOutlineRef.current = [];
              if (cachedAi && cachedAi.length > 0) {
                setOutline(cachedAi);
                setOutlineFlat(flattenOutlinePages(cachedAi));
                setUsingAiToc(true);
              }
              return;
            }
            const items = normalizeOutline(raw, 'o');
            const flat: OutlineItem[] = [];
            const walk = (list: OutlineItem[]) => {
              for (const it of list) {
                flat.push(it);
                walk(it.items);
              }
            };
            walk(items);
            if (flat.length === 0) return;
            const resolved = await Promise.all(
              flat.slice(0, 300).map(async (it) => ({
                id: it.id,
                page: await resolveDestToPage(doc, it.dest),
              }))
            );
            if (cancelled) return;
            const byId = new Map(resolved.map((r) => [r.id, r.page]));
            const setPages = (list: OutlineItem[]): OutlineItem[] =>
              list.map((it) => ({ ...it, page: byId.get(it.id) ?? undefined, items: setPages(it.items) }));
            const withPages = setPages(items);
            nativeOutlineRef.current = withPages;
            if (cachedAi && cachedAi.length > 0) {
              setOutline(cachedAi);
              setOutlineFlat(flattenOutlinePages(cachedAi));
              setUsingAiToc(true);
            } else {
              setOutline(withPages);
              setOutlineFlat(flattenOutlinePages(withPages));
              setUsingAiToc(false);
            }
          })
          .catch(() => {
            if (cancelled) return;
            const cachedAi = loadCachedAiOutline(activeDocId);
            if (cachedAi && cachedAi.length > 0) {
              setOutline(cachedAi);
              setOutlineFlat(flattenOutlinePages(cachedAi));
              setUsingAiToc(true);
            } else {
              setOutline([]);
            }
          });

        await Promise.allSettled([inkPromise, outlinePromise]);
      } catch (err) {
        if (cancelled) return;
        const name = (err as { name?: string } | null)?.name;
        if (name === 'RenderingCancelledException' || name === 'AbortException') return;
        console.error('[PdfWorkspace] load PDF failed', err);
        setLoading(false);
        const errMsg = err instanceof Error ? err.message : '无法加载 PDF 文件';
        const friendly =
          name === 'InvalidPDFException' || /invalid pdf/i.test(errMsg)
            ? 'PDF 文件数据损坏或未下载完整，请返回云盘重新点击「导入」自动修复，或删除后重导。'
            : errMsg;
        setLoadError(friendly);
      }
    };

    void load();

    return () => {
      cancelled = true;
      api.unpinPdfUrl(studySet.id, activeDocId);
      pageCacheRef.current.clear();
      const task = loadingTaskRef.current;
      loadingTaskRef.current = null;
      const cur = docRef.current;
      docRef.current = null;
      if (task) {
        try {
          void task.destroy();
        } catch {
          /* noop */
        }
      } else if (cur) {
        try {
          void cur.destroy();
        } catch {
          /* noop */
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDocId, studySet.id]);

  // -------------------------------------------------- page count (no eager 800-page background scan!)
  const totalPages = pageDims.length;

  // ------------------------------------------------------ restore scroll
  const restoreScroll = useCallback((top: number, height: number, page: number) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const layout = layoutRef.current[page - 1];
    if (!layout) return;
    // Same document, same zoom: restore the exact position if the scroll
    // height is stable; otherwise anchor to the remembered page top.
    const target = Math.abs(scroller.scrollHeight - height) <= 2 ? top : layout.y + 10;
    scroller.scrollTop = Math.max(0, target);
  }, []);

  useEffect(() => {
    if (!pdfDoc || didInitialScrollRef.current) return;
    const scroller = scrollerRef.current;
    if (!scroller || !activeDocId) return;
    if (pageDims.length === 0 || layoutRef.current.length === 0) return;
    // Wait until auto-fit width has computed initial zoom so scroll coordinates match final layout!
    if (didAutoFitDocRef.current !== activeDocId) return;

    didInitialScrollRef.current = true;
    const docMeta = studySet.docs.find((d) => d.id === activeDocId);
    const targetPage = Math.min(pdfDoc.numPages, Math.max(1, docMeta?.lastPage ?? 1));
    const frac = Math.min(0.95, Math.max(0, docMeta?.lastScrollFraction ?? 0));
    setCurrentPage(targetPage);
    setPageInput(String(targetPage));

    requestAnimationFrame(() => {
      const item = layoutRef.current[targetPage - 1];
      if (!item || !scrollerRef.current) return;
      const targetTop = Math.max(0, item.y + frac * item.height);
      scrollerRef.current.scrollTo({ top: targetTop, behavior: 'auto' });
      setScrollTop(targetTop);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfDoc, pageDims.length, zoom, activeDocId]);

  const lastProgressAnchorRef = useRef<{ page: number; frac: number } | null>(null);
  const restoringAnchorRef = useRef(false);
  const restoreTimerRef = useRef<number | null>(null);
  const prevCleanReadRef = useRef(cleanReadMode);
  const prevToolRef = useRef<ReaderToolMode>('select');

  // ------------------------------------------------------ viewport size & dynamic auto fit-to-width
  useEffect(() => {
    if (pdfReflowMode || !isPdfDoc) return;
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let rafId = 0;
    const update = () => {
      setViewH(scroller.clientHeight || 800);
      if (!autoFitWidthRef.current || !activeDocIdRef.current) return;
      const dims = dimsRef.current;
      const pageW = dims[Math.max(0, currentPageRef.current - 1)]?.w ?? dims[0]?.w ?? 0;
      const avail = scroller.clientWidth - 8;
      if (avail > 120 && pageW > 10) {
        const fit = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round((avail / pageW) * 100) / 100));
        setZoom((prev) => {
          if (Math.abs(prev - fit) < 0.02) return prev;
          // Preserve exact reading sentence across width changes (cleanReadMode / sidebar / rotate)
          if (!anchorRef.current) {
            const p = lastProgressAnchorRef.current ?? computeScrollProgress();
            if (p) anchorRef.current = { page: p.page, fraction: p.frac };
          }
          return fit;
        });
      }
    };
    update();
    const ro = new ResizeObserver(() => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(update);
    });
    ro.observe(scroller);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [computeScrollProgress, pdfReflowMode, isPdfDoc, activeDocId]);

  // Keep reading progress 100% locked when toggling Clean Reading Mode on/off
  useEffect(() => {
    if (prevCleanReadRef.current === cleanReadMode) return;
    prevCleanReadRef.current = cleanReadMode;
    const scroller = scrollerRef.current;
    if (!scroller || layoutRef.current.length === 0) return;
    const saved = lastProgressAnchorRef.current ?? computeScrollProgress();
    if (!saved) return;

    restoringAnchorRef.current = true;
    anchorRef.current = { page: saved.page, fraction: saved.frac };
    if (restoreTimerRef.current !== null) window.clearTimeout(restoreTimerRef.current);

    const applyAnchor = () => {
      const sc = scrollerRef.current;
      const item = layoutRef.current[saved.page - 1];
      if (!sc || !item) return;
      const targetTop = Math.max(0, item.y + saved.frac * item.height);
      sc.scrollTop = targetTop;
      setScrollTop(targetTop);
      if (saved.page !== currentPageRef.current) {
        currentPageRef.current = saved.page;
        setCurrentPage(saved.page);
        setPageInput(String(saved.page));
      }
    };

    const raf1 = requestAnimationFrame(() => {
      applyAnchor();
      requestAnimationFrame(applyAnchor);
    });
    restoreTimerRef.current = window.setTimeout(() => {
      applyAnchor();
      restoringAnchorRef.current = false;
      restoreTimerRef.current = null;
    }, 260);

    return () => {
      cancelAnimationFrame(raf1);
    };
  }, [cleanReadMode, computeScrollProgress]);

  // Automatically fill the entire viewport width whenever a PDF opens
  useEffect(() => {
    if (pdfReflowMode || !isPdfDoc) return;
    const scroller = scrollerRef.current;
    if (!scroller || !activeDocId || pageDims.length === 0) return;
    if (didAutoFitDocRef.current === activeDocId) return;
    autoFitWidthRef.current = true;
    const avail = scroller.clientWidth - 8;
    const pageW = pageDims[0]?.w ?? fallbackDim.w;
    if (avail > 100 && pageW > 10) {
      didAutoFitDocRef.current = activeDocId;
      const fit = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round((avail / pageW) * 100) / 100));
      setZoom(fit);
    }
  }, [activeDocId, pageDims, fallbackDim.w, pdfReflowMode, isPdfDoc]);

  // Global window-level pointer tracking for smooth split-pane resizing (even over <webview>!)
  useEffect(() => {
    if (!draggingStudioSplit) return;
    const onMove = (e: PointerEvent) => {
      const rightRailW = rightRailOpen ? 42 : 0;
      const w = Math.max(
        280,
        Math.min(Math.round(window.innerWidth * 0.72), window.innerWidth - e.clientX - rightRailW)
      );
      setCustomStudioW(w);
      if (rightStudioTab === 'outline') {
        setMindmapWide(w >= 490);
      }
    };
    const onUp = () => {
      setDraggingStudioSplit(false);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    document.body.style.cursor = 'col-resize';
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.style.cursor = '';
    };
  }, [draggingStudioSplit, rightStudioTab, rightRailOpen]);

  // ------------------------------------------------------ tablet full-page touch axis-locked scrolling + pinch zoom
  const toolRef = useRef<ReaderToolMode>(tool);
  toolRef.current = tool;
  const stylusOnlyRef = useRef<boolean>(stylusOnly);
  stylusOnlyRef.current = stylusOnly;
  const zoomRef = useRef<number>(zoom);
  zoomRef.current = zoom;
  const activePenRef = useRef<boolean>(false);

  useEffect(() => {
    if (pdfReflowMode || !isPdfDoc) return;
    const scroller = scrollerRef.current;
    if (!scroller) return;
    delete scroller.dataset.srPenSelecting;
    scroller.style.touchAction = '';

    let panActive = false;
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;
    let lastX = 0;
    let lastY = 0;
    let lastTime = 0;
    let velX = 0;
    let velY = 0;
    let axisLock: 'x' | 'y' | null = null;
    let momentumRaf = 0;

    let pinchActive = false;
    let pinchStartDist = 0;
    let pinchStartZoom = 1;

    const stopMomentum = () => {
      if (momentumRaf) {
        cancelAnimationFrame(momentumRaf);
        momentumRaf = 0;
      }
    };

    const isStylusTouch = (t: Touch): boolean => {
      const ext = t as Touch & { touchType?: string };
      return ext.touchType === 'stylus' || activePenRef.current;
    };

    const isInteractiveTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof Element)) return false;
      return Boolean(
        target.closest(
          '[data-hover-bar], [data-sel-handle], [data-crop-bar], [data-excerpt-box], [data-recall-control], input, textarea, select, button, a'
        )
      );
    };

    const canFingerPanNow = (target: EventTarget | null): boolean => {
      if (target instanceof Element) {
        if (target.closest('[data-hover-bar], [data-sel-handle], [data-crop-bar], input, textarea, button')) {
          return false;
        }
      }
      const curTool = toolRef.current;
      // Crop & eraser need finger drag for cropping/erasing
      if (curTool === 'crop' || curTool === 'eraser') return false;
      // In pen/highlighter mode, allow finger pan when palm-rejection (stylusOnly) is enabled
      if ((curTool === 'pen' || curTool === 'highlighter') && !stylusOnlyRef.current) return false;
      // If user already highlighted text with native tablet selection handles, let them adjust handles
      const sel = window.getSelection();
      if (curTool === 'select' && sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
        return false;
      }
      return true;
    };

    // Stylus gesture state machine (select mode):
    // - Short drag -> smooth axis-locked scrolling (just like a finger!)
    // - Long-press (380ms) -> word/char selection + drag-to-extend + auto-scroll at edges
    const PEN_LONG_PRESS_MS = 380;
    const PEN_MOVE_TOLERANCE_PX = 8;
    let penMode: 'idle' | 'pending' | 'pan' | 'selecting' = 'idle';
    let penPointerId: number | null = null;
    let penStartX = 0;
    let penStartY = 0;
    let penStartLeft = 0;
    let penStartTop = 0;
    let penLastX = 0;
    let penLastY = 0;
    let penLastTime = 0;
    let penVelX = 0;
    let penVelY = 0;
    let penAxisLock: 'x' | 'y' | null = null;
    let penCaptured = false;
    let penLongPressTimer: number | null = null;
    let penSelectionAnchor: PenSelectionAnchor | null = null;
    let penEdgeScrollRaf = 0;
    let penCurClientX = 0;
    let penCurClientY = 0;

    const clearPenTimer = () => {
      if (penLongPressTimer !== null) {
        window.clearTimeout(penLongPressTimer);
        penLongPressTimer = null;
      }
    };

    const stopPenEdgeScroll = () => {
      if (penEdgeScrollRaf) {
        cancelAnimationFrame(penEdgeScrollRaf);
        penEdgeScrollRaf = 0;
      }
    };

    const tickPenEdgeScroll = () => {
      if (penMode !== 'selecting' || !penSelectionAnchor) {
        penEdgeScrollRaf = 0;
        return;
      }
      const rect = scroller.getBoundingClientRect();
      const edge = 48;
      let delta = 0;
      if (penCurClientY < rect.top + edge) {
        delta = -Math.ceil(((rect.top + edge - penCurClientY) / edge) * 9);
      } else if (penCurClientY > rect.bottom - edge) {
        delta = Math.ceil(((penCurClientY - (rect.bottom - edge)) / edge) * 9);
      }
      if (delta !== 0) {
        scroller.scrollTop += delta;
        extendPenSelectionToPoint(penSelectionAnchor, penCurClientX, penCurClientY);
        penEdgeScrollRaf = requestAnimationFrame(tickPenEdgeScroll);
      } else {
        penEdgeScrollRaf = 0;
      }
    };

    const releasePenCapture = () => {
      if (penCaptured && penPointerId !== null) {
        try {
          scroller.releasePointerCapture(penPointerId);
        } catch {
          /* noop */
        }
      }
      penCaptured = false;
    };

    const startAxisMomentum = (locked: 'x' | 'y', rawVx: number, rawVy: number) => {
      let vx = locked === 'x' ? rawVx : 0;
      let vy = locked === 'y' ? rawVy : 0;
      const step = () => {
        if (Math.abs(vx) < 0.45 && Math.abs(vy) < 0.45) {
          momentumRaf = 0;
          return;
        }
        if (locked === 'y') scroller.scrollTop += vy;
        else scroller.scrollLeft += vx;
        vx *= 0.93;
        vy *= 0.93;
        momentumRaf = requestAnimationFrame(step);
      };
      if (Math.abs(vx) > 1.2 || Math.abs(vy) > 1.2) {
        momentumRaf = requestAnimationFrame(step);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'pen') return;
      activePenRef.current = true;
      stopMomentum();

      // Ink, highlighter, eraser, crop and interactive controls keep native pen handling.
      if (toolRef.current !== 'select' || isInteractiveTarget(e.target)) return;

      // Prevent WebView from turning stylus drag immediately into native mouse-drag text selection.
      e.preventDefault();
      clearPenTimer();
      stopPenEdgeScroll();

      penMode = 'pending';
      penPointerId = e.pointerId;
      penStartX = e.clientX;
      penStartY = e.clientY;
      penCurClientX = e.clientX;
      penCurClientY = e.clientY;
      penLastX = e.clientX;
      penLastY = e.clientY;
      penLastTime = performance.now();
      penStartLeft = scroller.scrollLeft;
      penStartTop = scroller.scrollTop;
      penVelX = 0;
      penVelY = 0;
      penAxisLock = null;
      penSelectionAnchor = null;

      const startTarget = e.target instanceof Element ? e.target : null;
      penLongPressTimer = window.setTimeout(() => {
        penLongPressTimer = null;
        if (penMode !== 'pending') return;
        const pageEl = startTarget?.closest('[data-pdf-page]') as HTMLElement | null;
        if (!pageEl) return;
        const anchor = startPenSelectionAtPoint(penStartX, penStartY, pageEl);
        if (!anchor) return;
        penMode = 'selecting';
        penSelectionAnchor = anchor;
        scroller.dataset.srPenSelecting = '1';
        scroller.style.touchAction = 'none';
        try {
          navigator.vibrate?.(14);
        } catch {
          /* noop */
        }
        window.dispatchEvent(
          new CustomEvent('sr:pen-selection-live', { detail: { pageNumber: anchor.pageNumber } })
        );
      }, PEN_LONG_PRESS_MS);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'pen' || penPointerId === null || e.pointerId !== penPointerId) return;
      penCurClientX = e.clientX;
      penCurClientY = e.clientY;

      if (penMode === 'pending') {
        const dx = e.clientX - penStartX;
        const dy = e.clientY - penStartY;
        if (Math.hypot(dx, dy) < PEN_MOVE_TOLERANCE_PX) return;

        // Stylus moved before long-press -> enter smooth drag-to-scroll!
        clearPenTimer();
        penMode = 'pan';
        const hasHorizontalOverflow = scroller.scrollWidth > scroller.clientWidth + 4;
        penAxisLock = hasHorizontalOverflow && Math.abs(dx) > Math.abs(dy) * 1.45 ? 'x' : 'y';
        try {
          scroller.setPointerCapture(e.pointerId);
          penCaptured = true;
        } catch {
          /* noop */
        }
      }

      if (penMode === 'pan') {
        e.preventDefault();
        const dx = e.clientX - penStartX;
        const dy = e.clientY - penStartY;
        const now = performance.now();
        const dt = Math.max(1, now - penLastTime);
        penVelX = ((penLastX - e.clientX) / dt) * 16;
        penVelY = ((penLastY - e.clientY) / dt) * 16;
        penLastX = e.clientX;
        penLastY = e.clientY;
        penLastTime = now;

        if (penAxisLock === 'y') {
          scroller.scrollTop = penStartTop - dy;
          scroller.scrollLeft = penStartLeft;
        } else {
          scroller.scrollLeft = penStartLeft - dx;
          scroller.scrollTop = penStartTop;
        }
        return;
      }

      if (penMode === 'selecting' && penSelectionAnchor) {
        e.preventDefault();
        if (extendPenSelectionToPoint(penSelectionAnchor, e.clientX, e.clientY)) {
          window.dispatchEvent(
            new CustomEvent('sr:pen-selection-live', {
              detail: { pageNumber: penSelectionAnchor.pageNumber },
            })
          );
        }
        const rect = scroller.getBoundingClientRect();
        const edge = 48;
        if ((e.clientY < rect.top + edge || e.clientY > rect.bottom - edge) && !penEdgeScrollRaf) {
          penEdgeScrollRaf = requestAnimationFrame(tickPenEdgeScroll);
        }
      }
    };

    const onPointerEnd = (e: PointerEvent) => {
      if (e.pointerType !== 'pen') return;
      activePenRef.current = false;
      if (penPointerId !== null && e.pointerId !== penPointerId) return;

      clearPenTimer();
      stopPenEdgeScroll();
      releasePenCapture();

      const endedMode = penMode;
      const locked = penAxisLock;
      const anchor = penSelectionAnchor;
      const vx = penVelX;
      const vy = penVelY;

      penMode = 'idle';
      penPointerId = null;
      penAxisLock = null;
      penSelectionAnchor = null;
      delete scroller.dataset.srPenSelecting;
      scroller.style.touchAction = '';

      if (endedMode === 'pan' && locked && e.type !== 'pointercancel') {
        startAxisMomentum(locked, vx, vy);
      } else if (endedMode === 'pending' && e.type !== 'pointercancel') {
        // Short stylus tap on blank paper/another page clears any lingering text highlight
        if (!isInteractiveTarget(e.target)) {
          window.getSelection()?.removeAllRanges();
        }
      } else if (endedMode === 'selecting' && anchor) {
        // Even if Android WebView fired `pointercancel` on stylus release, still show our popover
        // + draggable handles as long as a valid selection exists in the text layer!
        const sel = window.getSelection();
        const hasText =
          Boolean(sel && !sel.isCollapsed && sel.toString().trim().length > 0) &&
          Boolean(sel && sel.rangeCount > 0 && anchor.textLayer.contains(sel.getRangeAt(0).commonAncestorContainer));
        if (hasText || e.type !== 'pointercancel') {
          window.dispatchEvent(
            new CustomEvent('sr:pen-selection-end', { detail: { pageNumber: anchor.pageNumber } })
          );
        }
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      stopMomentum();

      if (e.touches.length === 2) {
        panActive = false;
        axisLock = null;
        pinchActive = true;
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        pinchStartDist = Math.hypot(dx, dy) || 1;
        pinchStartZoom = zoomRef.current;
        return;
      }

      if (e.touches.length !== 1) {
        panActive = false;
        pinchActive = false;
        return;
      }

      const t = e.touches[0];
      if (isStylusTouch(t) || !canFingerPanNow(e.target)) {
        panActive = false;
        return;
      }

      pinchActive = false;
      panActive = true;
      axisLock = null;
      startX = t.clientX;
      startY = t.clientY;
      lastX = t.clientX;
      lastY = t.clientY;
      lastTime = performance.now();
      startLeft = scroller.scrollLeft;
      startTop = scroller.scrollTop;
      velX = 0;
      velY = 0;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (penMode === 'selecting' && penSelectionAnchor) {
        e.preventDefault();
        if (e.touches.length === 1) {
          const t = e.touches[0];
          penCurClientX = t.clientX;
          penCurClientY = t.clientY;
          if (extendPenSelectionToPoint(penSelectionAnchor, t.clientX, t.clientY)) {
            window.dispatchEvent(
              new CustomEvent('sr:pen-selection-live', {
                detail: { pageNumber: penSelectionAnchor.pageNumber },
              })
            );
          }
        }
        return;
      }
      if (pinchActive && e.touches.length === 2) {
        e.preventDefault();
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        if (pinchStartDist > 10 && dist > 10) {
          const next = Math.min(
            MAX_ZOOM,
            Math.max(MIN_ZOOM, Math.round((pinchStartZoom * (dist / pinchStartDist)) * 100) / 100)
          );
          if (Math.abs(next - zoomRef.current) >= 0.03) {
            setZoom(next);
          }
        }
        return;
      }

      if (!panActive || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (isStylusTouch(t)) {
        panActive = false;
        return;
      }

      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);

      if (!axisLock) {
        if (absX < 6 && absY < 6) return;
        const hasHorizontalOverflow = scroller.scrollWidth > scroller.clientWidth + 4;
        // Strong vertical bias: diagonal drags stay strictly straight up/down;
        // only a deliberate horizontal swipe (on a zoomed page) locks to horizontal!
        if (hasHorizontalOverflow && absX > absY * 1.45) {
          axisLock = 'x';
        } else {
          axisLock = 'y';
        }
      }

      e.preventDefault();

      const now = performance.now();
      const dt = Math.max(1, now - lastTime);
      velX = ((lastX - t.clientX) / dt) * 16;
      velY = ((lastY - t.clientY) / dt) * 16;
      lastX = t.clientX;
      lastY = t.clientY;
      lastTime = now;

      if (axisLock === 'y') {
        scroller.scrollTop = startTop - dy;
        scroller.scrollLeft = startLeft; // Strictly locked — zero sideways drift!
      } else {
        scroller.scrollLeft = startLeft - dx;
        scroller.scrollTop = startTop; // Strictly locked — zero vertical drift!
      }
    };

    const onTouchEnd = () => {
      if (pinchActive) {
        pinchActive = false;
        return;
      }
      if (!panActive) return;
      const locked = axisLock;
      panActive = false;
      axisLock = null;
      if (!locked) return;
      startAxisMomentum(locked, velX, velY);
    };

    scroller.addEventListener('pointerdown', onPointerDown, { capture: true, passive: false });
    window.addEventListener('pointermove', onPointerMove, { capture: true, passive: false });
    window.addEventListener('pointerup', onPointerEnd, { passive: true });
    window.addEventListener('pointercancel', onPointerEnd, { passive: true });
    scroller.addEventListener('touchstart', onTouchStart, { passive: true });
    scroller.addEventListener('touchmove', onTouchMove, { passive: false });
    scroller.addEventListener('touchend', onTouchEnd, { passive: true });
    scroller.addEventListener('touchcancel', onTouchEnd, { passive: true });

    return () => {
      stopMomentum();
      clearPenTimer();
      stopPenEdgeScroll();
      releasePenCapture();
      delete scroller.dataset.srPenSelecting;
      scroller.style.touchAction = '';
      scroller.removeEventListener('pointerdown', onPointerDown, { capture: true });
      window.removeEventListener('pointermove', onPointerMove, { capture: true });
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
      scroller.removeEventListener('touchstart', onTouchStart);
      scroller.removeEventListener('touchmove', onTouchMove);
      scroller.removeEventListener('touchend', onTouchEnd);
      scroller.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [isPdfDoc, activeDocId, pdfReflowMode]);

  // ------------------------------------------------------- page in view
  useEffect(() => {
    if (pdfReflowMode || !isPdfDoc) return;
    const scroller = scrollerRef.current;
    if (!scroller || !pdfDoc) return;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const curScroll = scroller.scrollTop;
        setScrollTop((prev) => (Math.abs(prev - curScroll) >= 40 ? curScroll : prev));
        if (restoringAnchorRef.current) return;
        const progress = computeScrollProgress();
        if (progress) {
          lastProgressAnchorRef.current = progress;
          if (progress.page !== currentPageRef.current) {
            currentPageRef.current = progress.page;
            setCurrentPage(progress.page);
            setPageInput(String(progress.page));
            setScrollTop(curScroll);
          }
        }
        if (activeDocIdRef.current && didInitialScrollRef.current) {
          scheduleReadingProgressSave(activeDocIdRef.current);
        }
      });
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [pdfDoc, isPdfDoc, pdfReflowMode, activeDocId, scheduleReadingProgressSave]);

  // ------------------------------------------------- activeJumpTarget jump
  useEffect(() => {
    const jump = activeJumpTarget;
    if (!jump || !pdfDoc || jump.docId !== activeDocId) return;
    if (jump.nonce === lastJumpNonceRef.current) return;
    lastJumpNonceRef.current = jump.nonce;
    const targetPage = Math.min(pdfDoc.numPages, Math.max(1, jump.page));
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const layout = layoutRef.current[targetPage - 1];
    if (!didInitialScrollRef.current && savedScrollRef.current) {
      didInitialScrollRef.current = true;
    }
    const pageTop = layout ? layout.y : 0;
    const pageHeight = layout ? layout.height : 0;
    let desired = pageTop + 10;
    if (jump.rect && layout) {
      const rectCenter = pageTop + (jump.rect.y + jump.rect.h / 2) * pageHeight;
      desired = rectCenter - scroller.clientHeight / 2;
    }
    scroller.scrollTo({ top: Math.max(0, desired), behavior: 'smooth' });
    setCurrentPage(targetPage);
    setPageInput(String(targetPage));
  }, [activeJumpTarget, pdfDoc, activeDocId]);

  // ------------------------------------------------------- zoom anchoring
  const anchorRef = useRef<{ page: number; fraction: number } | null>(null);
  const prevZoomRef = useRef(zoom);
  const prevViewHRef = useRef(viewH);

  useEffect(() => {
    const prevZoom = prevZoomRef.current;
    prevZoomRef.current = zoom;
    const scroller = scrollerRef.current;
    const anchor = anchorRef.current;
    anchorRef.current = null;
    if (!scroller || !anchor || prevZoom === zoom) return;
    // Re-anchor after the reflow so the page under the viewport center stays put.
    const top = scroller.scrollTop + scroller.clientHeight / 2;
    const old = layoutRef.current[anchor.page - 1];
    if (!old) return;
    const fraction = Math.min(1, Math.max(0, (top - old.y) / Math.max(1, old.height)));
    requestAnimationFrame(() => {
      const next = layoutRef.current[anchor.page - 1];
      if (!next) return;
      const desiredCenter = next.y + fraction * next.height;
      scroller.scrollTop = Math.max(0, desiredCenter - scroller.clientHeight / 2);
    });
  }, [zoom]);

  useEffect(() => {
    const prevH = prevViewHRef.current;
    prevViewHRef.current = viewH;
    if (prevH === viewH) return;
    const scroller = scrollerRef.current;
    const anchor = anchorRef.current;
    if (!scroller || !anchor) return;
    anchorRef.current = null;
    requestAnimationFrame(() => {
      const next = layoutRef.current[anchor.page - 1];
      if (!next) return;
      scroller.scrollTop = Math.max(0, next.y - 10);
    });
  }, [viewH]);

  const prepareZoom = useCallback((newZoom: number) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const top = scroller.scrollTop + scroller.clientHeight / 2;
    const layout = layoutRef.current;
    let page = currentPageRef.current;
    for (let i = 0; i < layout.length; i++) {
      if (layout[i].y <= top) page = i + 1;
      else break;
    }
    const item = layout[page - 1];
    const fraction = item ? Math.min(1, Math.max(0, (top - item.y) / Math.max(1, item.height))) : 0;
    anchorRef.current = { page, fraction };
    setZoom(newZoom);
  }, []);

  const zoomIn = () => {
    autoFitWidthRef.current = false;
    prepareZoom(Math.min(MAX_ZOOM, Math.round((zoom + 0.12) * 100) / 100));
  };
  const zoomOut = () => {
    autoFitWidthRef.current = false;
    prepareZoom(Math.max(MIN_ZOOM, Math.round((zoom - 0.12) * 100) / 100));
  };
  const zoomActual = () => {
    autoFitWidthRef.current = false;
    prepareZoom(1.25);
  };

  const fitToWidth = () => {
    const scroller = scrollerRef.current;
    if (!scroller || pageDims.length === 0) return;
    autoFitWidthRef.current = true;
    const width = pageDims[currentPageRef.current - 1]?.w ?? pageDims[0]?.w ?? fallbackDim.w;
    const avail = scroller.clientWidth - 8;
    prepareZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round((avail / Math.max(1, width)) * 100) / 100)));
  };

  const fitToPage = () => {
    const scroller = scrollerRef.current;
    if (!scroller || pageDims.length === 0) return;
    autoFitWidthRef.current = false;
    const dim = pageDims[currentPageRef.current - 1] ?? pageDims[0] ?? fallbackDim;
    const availW = scroller.clientWidth - 24;
    const availH = scroller.clientHeight - 24;
    const factor = Math.min(availW / Math.max(1, dim.w), availH / Math.max(1, dim.h));
    prepareZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(factor * 100) / 100)));
  };

  // -------------------------------------------------------------- layout
  const layout = useMemo(
    () => computeLayout(pageDims, fallbackDim, zoom),
    // viewH change re-evaluates the render window
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pageDims, fallbackDim, zoom, viewH]
  );
  layoutRef.current = layout;

  const contentWidth = layout.reduce((m, l) => Math.max(m, l.width), 0);
  const contentHeight = layout.length > 0 ? layout[layout.length - 1].y + layout[layout.length - 1].height : 0;

  // -------------------------------------------------------------- actions
  const changeTool = (next: ReaderToolMode) => {
    if (next !== toolRef.current) {
      prevToolRef.current = toolRef.current;
    }
    setTool(next);
    savePrefs({
      tool: next,
      color,
      widthLevel,
      stylusOnly,
      filter,
      tocOpen: next === 'pen' || next === 'highlighter' ? tocOpen : tocOpen,
    });
  };

  // vivo Pencil / Android stylus dual hardware shortcut listener
  const uiPrefsRef = useRef(uiPrefs);
  uiPrefsRef.current = uiPrefs;
  const runStylusActionRef = useRef<(action: StylusShortcutAction) => void>(() => {});
  runStylusActionRef.current = (action: StylusShortcutAction) => {
    const cur = toolRef.current;
    switch (action) {
      case 'none':
        return;
      case 'toggle-select-pen':
        changeTool(cur === 'select' ? 'pen' : 'select');
        break;
      case 'toggle-pen-eraser':
        changeTool(cur === 'eraser' ? (prevToolRef.current === 'eraser' ? 'pen' : prevToolRef.current) : 'eraser');
        break;
      case 'toggle-prev-tool':
        changeTool(prevToolRef.current && prevToolRef.current !== cur ? prevToolRef.current : 'select');
        break;
      case 'tool-select':
        changeTool('select');
        break;
      case 'tool-pen':
        changeTool('pen');
        break;
      case 'tool-highlighter':
        changeTool('highlighter');
        break;
      case 'tool-eraser':
        changeTool('eraser');
        break;
      case 'tool-crop':
        changeTool('crop');
        break;
      case 'undo-stroke':
        undoLastStroke();
        break;
      case 'toggle-clean-read':
        setCleanReadMode((v) => !v);
        break;
      case 'toggle-toc':
        toggleLeftTab('toc');
        break;
      case 'prev-page':
        goToPage(Math.max(1, currentPageRef.current - 1));
        break;
      case 'next-page':
        goToPage(Math.min(Math.max(1, totalPagesRef.current), currentPageRef.current + 1));
        break;
      default:
        break;
    }
  };

  useEffect(() => {
    let lastTs = 0;
    let lastSig = '';
    const handleDetail = (detail: StylusButtonEventDetail) => {
      const now = Date.now();
      const sig = `${detail.kind}:${detail.code}`;
      if (sig === lastSig && now - lastTs < 180) return;
      lastSig = sig;
      lastTs = now;

      const prefs = uiPrefsRef.current;
      const t1 = prefs?.stylusBtn1Trigger ?? DEFAULT_STYLUS_BTN1_TRIGGER;
      const a1 = prefs?.stylusBtn1Action ?? 'toggle-select-pen';
      const t2 = prefs?.stylusBtn2Trigger ?? DEFAULT_STYLUS_BTN2_TRIGGER;
      const a2 = prefs?.stylusBtn2Action ?? 'toggle-pen-eraser';

      if (matchesStylusTrigger(t1, detail)) {
        runStylusActionRef.current(a1);
      } else if (matchesStylusTrigger(t2, detail)) {
        runStylusActionRef.current(a2);
      }
    };

    const onNativeStylus = (ev: Event) => {
      const detail = (ev as CustomEvent<StylusButtonEventDetail>).detail;
      if (detail) handleDetail(detail);
    };

    // Fallback for Windows/Wacom/WebView pointer barrel button events
    let lastBtnMask = 0;
    const onPointerButtons = (e: PointerEvent) => {
      if (e.pointerType !== 'pen') return;
      const cur = e.buttons || 0;
      const pressed = cur & ~lastBtnMask;
      lastBtnMask = cur;
      if (pressed & 32) handleDetail({ kind: 'button', code: 32, label: 'BUTTON_STYLUS_PRIMARY' });
      else if (pressed & 64) handleDetail({ kind: 'button', code: 64, label: 'BUTTON_STYLUS_SECONDARY' });
      else if (pressed & 2) handleDetail({ kind: 'button', code: 2, label: 'BUTTON_SECONDARY' });
      else if (pressed & 4) handleDetail({ kind: 'button', code: 4, label: 'BUTTON_TERTIARY' });
    };

    window.addEventListener('sr:stylus-button', onNativeStylus);
    window.addEventListener('pointerdown', onPointerButtons, true);
    window.addEventListener('pointermove', onPointerButtons, true);
    return () => {
      window.removeEventListener('sr:stylus-button', onNativeStylus);
      window.removeEventListener('pointerdown', onPointerButtons, true);
      window.removeEventListener('pointermove', onPointerButtons, true);
    };
  }, []);

  const changeColor = (hex: string) => {
    setColor(hex);
    savePrefs({ tool, color: hex, widthLevel, stylusOnly, filter, tocOpen });
  };

  const changeWidthLevel = (level: number) => {
    setWidthLevel(level);
    savePrefs({ tool, color, widthLevel: level, stylusOnly, filter, tocOpen });
  };

  const toggleStylusOnly = () => {
    const next = !stylusOnly;
    setStylusOnly(next);
    savePrefs({ tool, color, widthLevel, stylusOnly: next, filter, tocOpen });
  };

  const changeFilter = (mode: ReaderFilterMode) => {
    if (mode !== 'dark') {
      dayFilterRef.current = mode;
    }
    setFilter(mode);
    savePrefs({ tool, color, widthLevel, stylusOnly, filter: mode, tocOpen });
  };

  const toggleToc = () => {
    const next = !tocOpen;
    setTocOpen(next);
    savePrefs({ tool, color, widthLevel, stylusOnly, filter, tocOpen: next });
  };

  const goToPage = (page: number, behavior: ScrollBehavior = 'smooth') => {
    if (!pdfDoc) return;
    const target = Math.min(pdfDoc.numPages, Math.max(1, Math.trunc(page)));
    setCurrentPage(target);
    setPageInput(String(target));
    if (pdfReflowMode) {
      reflowNonceRef.current += 1;
      setReflowReqPage({ page: target, nonce: reflowNonceRef.current });
      return;
    }
    scrollToPage(target, behavior);
  };

  const commitPageInput = () => {
    const n = parseInt(pageInput, 10);
    if (Number.isFinite(n)) {
      goToPage(n, 'smooth');
    } else {
      setPageInput(String(currentPage));
    }
  };

  const handleInkChange = useCallback(
    (pageNumber: number, updater: (strokes: InkStroke[]) => InkStroke[]) => {
      const docId = activeDocIdRef.current;
      if (!docId) return;
      const key = String(pageNumber);
      const prev = inkDataRef.current;
      const nextStrokes = updater(prev[key] ?? []);
      const next: DocumentInkData = { ...prev, [key]: nextStrokes };
      inkDataRef.current = next;
      inkDirtyRef.current = true;
      setInkData(next);
      setInkTouched(true);
      scheduleInkPersist(docId, next);
    },
    [scheduleInkPersist]
  );

  const undoLastStroke = () => {
    const key = String(currentPage);
    const strokes = inkData[key] ?? [];
    if (strokes.length === 0) return;
    handleInkChange(currentPage, (list) => list.slice(0, -1));
  };

  const clearPageInk = () => {
    const key = String(currentPage);
    if ((inkData[key] ?? []).length === 0) return;
    if (typeof window !== 'undefined' && !window.confirm(`清空第 ${currentPage} 页的全部手写笔迹？`)) return;
    handleInkChange(currentPage, () => []);
  };

  const pageHasStrokes = (inkData[String(currentPage)] ?? []).length > 0;

  // ---------------------------------------------------------- outline action
  const jumpToOutline = async (item: OutlineItem) => {
    if (!pdfDoc) return;
    if (item.page) {
      goToPage(item.page);
      return;
    }
    const resolved = await resolveDestToPage(pdfDoc, item.dest);
    if (resolved) {
      goToPage(resolved);
    }
  };

  const toggleExpanded = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleGenerateAiToc = async () => {
    if (!pdfDoc || !activeDocId || aiTocBusy) return;
    setAiTocBusy(true);
    setAiTocError(null);
    setAiTocStatus('正在扫描书页结构…');
    try {
      const generated = await generateAiPdfOutline({
        studySetId: studySet.id,
        docId: activeDocId,
        docTitle: activeDocTitle,
        pdfDoc,
        currentPage,
        onStatus: (s) => setAiTocStatus(s),
      });
      setOutline(generated);
      const flatPages: Array<{ page: number; title: string }> = [];
      const topExpandIds = new Set<string>();
      const walk = (list: OutlineItem[], depth: number) => {
        for (const it of list) {
          if (it.page) flatPages.push({ page: it.page, title: it.title });
          if (depth === 0 && it.items.length > 0) topExpandIds.add(it.id);
          walk(it.items, depth + 1);
        }
      };
      walk(generated, 0);
      setOutlineFlat(flatPages);
      setExpanded(topExpandIds);
      setUsingAiToc(true);
      saveCachedAiOutline(activeDocId, generated, pdfDoc.numPages);
    } catch (err) {
      setAiTocError(err instanceof Error ? err.message : '生成目录失败，请重试');
    } finally {
      setAiTocBusy(false);
      setAiTocStatus(null);
    }
  };

  const handleClearAiToc = () => {
    if (!activeDocId) return;
    clearCachedAiOutline(activeDocId);
    const native = nativeOutlineRef.current;
    setOutline(native);
    const flatPages: Array<{ page: number; title: string }> = [];
    const walk = (list: OutlineItem[]) => {
      for (const it of list) {
        if (it.page) flatPages.push({ page: it.page, title: it.title });
        walk(it.items);
      }
    };
    walk(native);
    setOutlineFlat(flatPages);
    setUsingAiToc(false);
    setAiTocError(null);
  };

  // ---------------------------------------------------------- upload / drag
  const pickFile = () => {
    fileInputRef.current?.click();
  };

  const pickFolder = async () => {
    const native = await pickNativeDirectory();
    if (native.supported) {
      if (native.dirPath && onImportFolder) {
        await onImportFolder({ dirPath: native.dirPath });
      }
      return;
    }
    folderInputRef.current?.click();
  };

  const handleFileInput = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    await uploadFiles(files);
  };

  const handleFolderInput = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length === 0) return;
    if (onImportFolder) {
      await onImportFolder({ files });
    } else {
      await uploadFiles(files);
    }
  };

  const uploadFiles = async (files: File[]) => {
    const supported = files.filter(
      (f) =>
        f.type === 'application/pdf' ||
        /\.(pdf|epub|docx|md|markdown|txt|html|htm)$/i.test(f.name)
    );
    for (const f of supported) {
      try {
        await onUploadPdf(f);
      } catch (err) {
        console.error('[PdfWorkspace] upload failed', err);
      }
    }
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragOver(true);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragOver(false);
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragOver(false);
    const { files, folderName } = await extractDroppedFiles(e.dataTransfer);
    if (files.length === 0) return;
    if ((folderName || files.length > 1) && onImportFolder) {
      await onImportFolder({ files, folderName });
    } else {
      await uploadFiles(files);
    }
  };

  const handleDeleteDoc = async (doc: StudyDoc, ev: React.MouseEvent) => {
    ev.stopPropagation();
    if (busyDocId) return;
    const ok = window.confirm(`移除文档「${doc.title || doc.filename}」？`);
    if (!ok) return;
    setBusyDocId(doc.id);
    try {
      await onDeleteDoc(doc.id);
    } catch (err) {
      console.error('[PdfWorkspace] delete doc failed', err);
    } finally {
      setBusyDocId(null);
    }
  };

  // ------------------------------------------------------------- styling (Pure White + Crisp Black Lines + Subtle 3D)
  const topTabBg = isDark ? 'bg-[#111113] border-white/[0.08]' : 'bg-white border-[#e6e6eb]';
  const toolbarBg = isDark ? 'bg-[#161619] border-white/[0.08]' : 'bg-white border-[#e6e6eb]';
  const railBg = isDark ? 'bg-[#111113] border-white/[0.08]' : 'bg-white border-[#e6e6eb]';
  const drawerBg = isDark ? 'bg-[#161619] border-white/[0.08]' : 'bg-white border-[#e6e6eb]';
  const bgCanvas = isDark ? 'updf-canvas-dark' : 'updf-canvas-light';
  const glassPill = isDark ? 'updf-glass-pill-dark text-[#f2f2f5]' : 'updf-glass-pill-light text-[#111114]';
  const borderColor = isDark ? 'border-white/[0.08]' : 'border-[#e6e6eb]';
  const textMain = isDark ? 'text-[#f2f2f5]' : 'text-[#111114]';
  const textSub = isDark ? 'text-[#8e8e98]' : 'text-[#71717a]';
  const iconBtn = `inline-flex h-[32px] min-w-[32px] shrink-0 items-center justify-center gap-1.5 rounded-[8px] px-1.5 text-[12px] transition-colors ${
    isDark
      ? 'text-[#9e9ea8] hover:bg-white/[0.07] hover:text-white'
      : 'text-[#6e6e78] hover:bg-[#f4f4f6] hover:text-[#111114]'
  }`;
  const iconBtnActive = isDark
    ? 'bg-white/[0.12] text-white'
    : 'bg-[#f4f4f6] text-[#111114] font-semibold';
  const railBtn = `relative flex h-[32px] w-[32px] items-center justify-center rounded-[8px] transition-all ${
    isDark
      ? 'text-[#7a7a84] hover:bg-white/[0.06] hover:text-[#f2f2f5]'
      : 'text-[#94949e] hover:bg-[#f4f4f6] hover:text-[#111114]'
  }`;
  const railBtnActive = isDark
    ? 'bg-white/[0.09] text-white before:absolute before:left-[-6px] before:top-[7px] before:bottom-[7px] before:w-[2px] before:rounded-full before:bg-white'
    : 'bg-[#f4f4f6] text-[#111114] before:absolute before:left-[-6px] before:top-[7px] before:bottom-[7px] before:w-[2px] before:rounded-full before:bg-[#111114]';
  const sepCls = `mx-1 h-4 w-px shrink-0 ${isDark ? 'bg-white/[0.1]' : 'bg-black/[0.1]'}`;
  const activeDoc: StudyDoc | undefined = studySet.docs.find((d) => d.id === activeDocId);
  const activeDocTitle = activeDoc?.title || activeDoc?.filename || '未选择文档';
  const docExcerptCount = useMemo(
    () => excerpts.filter((e) => !activeDocId || e.anchor.docId === activeDocId).length,
    [excerpts, activeDocId]
  );

  const inkColorChoices = useMemo(() => {
    const base = ZOTERO_COLORS.map((c) => ({ hex: c.hex, name: c.name, meaning: c.meaning }));
    if (tool === 'pen' || tool === 'highlighter') {
      return [...base, { hex: ZOTERO_INK_BLACK, name: '深墨黑', meaning: '钢笔手写墨色' }];
    }
    return base;
  }, [tool]);

  // Clicking a highlight on the PDF opens the Right Studio directly on Highlights
  const handleSelectExcerptReadest = useCallback(
    (excerptId: string) => {
      onSelectExcerpt(excerptId);
      setRightStudioTab('notes');
    },
    [onSelectExcerpt]
  );

  const handleAskAiWithCrop = useCallback(
    (payload: { imageDataUrl: string; text: string; page: number }) => {
      setPendingCropForAi({ ...payload, nonce: Date.now() });
      setRightStudioTab('chat');
    },
    []
  );

  const handleJumpInternal = useCallback(
    (anchor: BacklinkAnchor, excerptId?: string) => {
      if (onJumpToAnchor) {
        onJumpToAnchor(anchor, excerptId);
        return;
      }
      if (anchor.docId && anchor.docId !== activeDocId) {
        onSelectDoc(anchor.docId);
      }
      goToPage(anchor.page || 1);
    },
    [activeDocId, goToPage, onJumpToAnchor, onSelectDoc]
  );

  // ------------------------------------------------------------------ Page Read-Aloud TTS (Real Audio Stream)
  const stopTts = useCallback(() => {
    ttsSessionRef.current += 1;
    if (ttsAudioRef.current) {
      try {
        ttsAudioRef.current.onended = null;
        ttsAudioRef.current.onerror = null;
        ttsAudioRef.current.pause();
        ttsAudioRef.current.removeAttribute('src');
      } catch {
        // ignore
      }
      ttsAudioRef.current = null;
    }
    stopAllSpeech();
    setTtsPlaying(false);
    setTtsLoading(false);
    setTtsOpen(false);
    setTtsSentences([]);
    setTtsIndex(0);
  }, []);

  useEffect(() => {
    // Stop speech cleanly when switching document or unmounting
    return () => {
      ttsSessionRef.current += 1;
      if (ttsAudioRef.current) {
        try {
          ttsAudioRef.current.pause();
        } catch {
          // ignore
        }
        ttsAudioRef.current = null;
      }
      stopAllSpeech();
    };
  }, [activeDocId]);

  const extractCurrentPageText = useCallback(
    async (pageNum: number): Promise<string> => {
      if (isPdfDoc && pdfDoc) {
        try {
          const p = await pdfDoc.getPage(Math.min(pdfDoc.numPages, Math.max(1, pageNum)));
          const tc = await p.getTextContent();
          const joined = tc.items
            .map((it) => ('str' in it && typeof it.str === 'string' ? it.str : ''))
            .join(' ');
          return joined.replace(/\s+/g, ' ').trim();
        } catch {
          return '';
        }
      }
      const proseEl = document.querySelector<HTMLElement>('.reflow-prose');
      return proseEl?.innerText?.trim() || '';
    },
    [isPdfDoc, pdfDoc]
  );

  const speakSentenceAt = useCallback(
    (list: string[], idx: number, sessionId: number, pageNumForNext: number) => {
      if (sessionId !== ttsSessionRef.current) return;
      if (idx < 0 || idx >= list.length) {
        if (ttsContinuousRef.current) {
          const maxPages = isPdfDoc ? pdfDoc?.numPages ?? 0 : reflowChapters.length;
          if (pageNumForNext < maxPages) {
            const nextPage = pageNumForNext + 1;
            if (isPdfDoc) {
              goToPage(nextPage);
            } else {
              setRequestedReflowChapter(nextPage);
            }
            window.setTimeout(() => {
              if (sessionId !== ttsSessionRef.current) return;
              void extractCurrentPageText(nextPage).then((nextText) => {
                if (sessionId !== ttsSessionRef.current) return;
                const nextSents = splitIntoSpeakableSentences(nextText);
                if (nextSents.length > 0) {
                  setTtsSentences(nextSents);
                  setTtsIndex(0);
                  speakSentenceAt(nextSents, 0, sessionId, nextPage);
                } else {
                  setTtsPlaying(false);
                  setTtsLoading(false);
                }
              });
            }, 450);
            return;
          }
        }
        setTtsPlaying(false);
        setTtsLoading(false);
        return;
      }

      if (ttsAudioRef.current) {
        try {
          ttsAudioRef.current.onended = null;
          ttsAudioRef.current.onerror = null;
          ttsAudioRef.current.pause();
        } catch {
          // ignore
        }
        ttsAudioRef.current = null;
      }
      stopAllSpeech();

      setTtsIndex(idx);
      setTtsLoading(true);
      setTtsPlaying(true);

      const sentence = list[idx];
      const lang = detectSpeechLang(sentence);
      const url = buildTtsAudioUrl(sentence, lang);

      // Pre-warm next sentence audio in background so playback transitions with zero gap
      if (idx + 1 < list.length) {
        prefetchTtsSentence(list[idx + 1], detectSpeechLang(list[idx + 1]));
      }

      const audio = new Audio(url);
      audio.preload = 'auto';
      audio.playbackRate = ttsRateRef.current;
      ttsAudioRef.current = audio;

      audio.onplaying = () => {
        if (sessionId !== ttsSessionRef.current) return;
        setTtsLoading(false);
        setTtsPlaying(true);
      };
      audio.onended = () => {
        if (sessionId !== ttsSessionRef.current) return;
        if (ttsAudioRef.current === audio) ttsAudioRef.current = null;
        speakSentenceAt(list, idx + 1, sessionId, pageNumForNext);
      };
      audio.onerror = () => {
        if (sessionId !== ttsSessionRef.current) return;
        if (ttsAudioRef.current === audio) ttsAudioRef.current = null;
        setTtsLoading(false);
        setTtsPlaying(false);
      };

      void audio.play().catch(() => {
        if (sessionId !== ttsSessionRef.current) return;
        setTtsLoading(false);
        setTtsPlaying(false);
      });
    },
    [isPdfDoc, pdfDoc, reflowChapters.length, goToPage, extractCurrentPageText]
  );

  const handleToggleReadAloud = useCallback(async () => {
    if (ttsOpen) {
      stopTts();
      return;
    }
    const pageNum = currentPageRef.current || 1;
    setTtsOpen(true);
    setTtsLoading(true);
    const text = await extractCurrentPageText(pageNum);
    const sentences = splitIntoSpeakableSentences(text);
    if (sentences.length === 0) {
      setTtsLoading(false);
      setTtsSentences(['当前页无可选文字层（如为扫描件，可用「框选截图」OCR 识字后朗读）']);
      setTtsIndex(0);
      setTtsPlaying(false);
      return;
    }
    const sid = ++ttsSessionRef.current;
    setTtsSentences(sentences);
    setTtsIndex(0);
    speakSentenceAt(sentences, 0, sid, pageNum);
  }, [ttsOpen, stopTts, extractCurrentPageText, speakSentenceAt]);

  const handleTtsPlayPause = () => {
    if (ttsSentencesRef.current.length === 0) return;
    const curAudio = ttsAudioRef.current || getActiveAudioElement();
    if (ttsPlaying) {
      if (curAudio && !curAudio.paused) {
        curAudio.pause();
      } else {
        ttsSessionRef.current += 1;
        stopAllSpeech();
      }
      setTtsPlaying(false);
      setTtsLoading(false);
    } else if (curAudio && curAudio.paused && curAudio.src && !curAudio.ended) {
      curAudio.playbackRate = ttsRateRef.current;
      void curAudio
        .play()
        .then(() => setTtsPlaying(true))
        .catch(() => {
          const sid = ++ttsSessionRef.current;
          speakSentenceAt(ttsSentencesRef.current, ttsIndex, sid, currentPageRef.current || 1);
        });
    } else {
      const sid = ++ttsSessionRef.current;
      speakSentenceAt(ttsSentencesRef.current, ttsIndex, sid, currentPageRef.current || 1);
    }
  };

  const handleTtsStep = (delta: number) => {
    const list = ttsSentencesRef.current;
    if (list.length === 0) return;
    const nextIdx = Math.max(0, Math.min(list.length - 1, ttsIndex + delta));
    const sid = ++ttsSessionRef.current;
    speakSentenceAt(list, nextIdx, sid, currentPageRef.current || 1);
  };

  const handleCycleTtsRate = () => {
    const rates = [0.75, 1, 1.25, 1.5, 2];
    const next = rates[(rates.indexOf(ttsRate) + 1) % rates.length];
    setTtsRate(next);
    ttsRateRef.current = next;
    if (ttsAudioRef.current) {
      ttsAudioRef.current.playbackRate = next;
    }
  };

  const toggleLeftTab = (tab: 'pages' | 'toc' | 'notes' | 'options') => {
    setLeftPopover(null);
    setLeftDrawerTab((cur) => (cur === tab ? null : tab));
  };

  const toggleLeftPopover = (kind: Exclude<LeftPopoverKind, null>) => {
    setLeftDrawerTab(null);
    setLeftPopover((cur) => (cur === kind ? null : kind));
  };

  const toggleRightTab = (tab: RightStudioTab) => {
    setRightStudioTab((cur) => (cur === tab ? null : tab));
  };

  const toggleRightRail = () => {
    setRightRailOpen((open) => {
      if (open) {
        setRightStudioTab(null);
        return false;
      }
      return true;
    });
  };

  const currentFilterLabel =
    FILTER_MODES.find((f) => f.id === filter)?.label ?? '原版';

  // ------------------------------------------------------------------ UI (Exact UPDF Desktop Reading Studio!)
  return (
    <div
      className={`relative flex h-full min-w-0 flex-1 flex-col overflow-hidden ${bgCanvas} ${textMain}`}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.epub,.docx,.md,.markdown,.txt,.html,.htm,application/pdf,application/epub+zip"
        multiple
        className="hidden"
        onChange={(e) => void handleFileInput(e)}
      />
      <input
        ref={folderInputRef}
        type="file"
        {...FOLDER_INPUT_ATTRS}
        multiple
        className="hidden"
        onChange={(e) => void handleFolderInput(e)}
      />

      {/* ============ ZONE A: Top Document Tab Bar (38px, hidden in Clean Reading Mode) ============ */}
      {!cleanReadMode && (
      <header
        style={{ touchAction: 'none' }}
        className={`relative z-30 flex h-[38px] shrink-0 select-none items-center gap-1.5 overflow-visible border-b px-2 ${topTabBg}`}
      >
        {/* Far-left Back to Home + Brand mark */}
        {onBack && (
          <button
            type="button"
            onClick={() => {
              flushInk();
              flushReadingProgress();
              onBack();
            }}
            data-tip="返回主页"
            aria-label={backLabel ? `返回${backLabel}` : '返回主页'}
            className={`flex h-[28px] shrink-0 items-center gap-1 rounded-[7px] px-1.5 text-[12px] font-medium transition-colors ${
              isDark
                ? 'text-[#c7c7cc] hover:bg-white/[0.08] hover:text-white'
                : 'text-[#3a3a3c] hover:bg-black/[0.06] hover:text-black'
            }`}
          >
            <span
              className={`flex h-[18px] w-[18px] items-center justify-center rounded-[5px] font-serif text-[11px] italic ${
                isDark ? 'bg-[#f4f4f6] text-[#0c0c0e]' : 'bg-[#111114] text-white'
              }`}
            >
              φ
            </span>
            <Home size={13.5} strokeWidth={1.7} />
          </button>
        )}

        {/* Horizontal Document Tabs (closing × appears ONLY on the active tab; strictly pan-x, cannot drag vertically!) */}
        <div className="no-scrollbar sr-tab-strip flex h-full min-w-0 flex-1 items-center gap-1">
          {visibleTabs.map((doc) => {
            const active = doc.id === activeDocId;
            return (
              <div
                key={doc.id}
                draggable={false}
                onDragStart={(ev) => ev.preventDefault()}
                onClick={() => onSelectDoc(doc.id)}
                className={`group flex h-[28px] max-w-[168px] sm:max-w-[196px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[8px] border px-2.5 text-[12px] transition-all ${
                  active
                    ? isDark
                      ? 'border-white/[0.14] bg-[#1e1e23] font-semibold text-white shadow-[0_3px_10px_rgba(0,0,0,0.35)]'
                      : 'border-[#d8d8e0] bg-white font-semibold text-[#111114] shadow-[0_3px_10px_-4px_rgba(0,0,0,0.12)]'
                    : isDark
                      ? 'border-transparent text-[#8e8e98] hover:bg-white/[0.05] hover:text-[#d4d4dc]'
                      : 'border-transparent text-[#71717a] hover:bg-[#f4f4f6] hover:text-[#111114]'
                }`}
              >
                {active && (
                  <span
                    className={`h-[5px] w-[5px] shrink-0 rounded-full ${
                      isDark ? 'bg-[#f4f4f6]' : 'bg-[#111114]'
                    }`}
                  />
                )}
                <span className="min-w-0 flex-1 truncate">{doc.title || doc.filename}</span>
                {active && (
                  <button
                    type="button"
                    aria-label="关闭该文档标签页"
                    onClick={(ev) => handleCloseTab(doc, ev)}
                    className="flex h-4 w-4 shrink-0 items-center justify-center rounded opacity-65 transition-opacity hover:bg-black/15 hover:opacity-100 dark:hover:bg-white/15"
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            onClick={pickFile}
            aria-label="导入新文档到当前学习集"
            className={`flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[7px] transition-colors ${
              isDark
                ? 'text-[#8e8e93] hover:bg-white/[0.08] hover:text-white'
                : 'text-[#6e6e73] hover:bg-black/[0.06] hover:text-black'
            }`}
          >
            <Plus size={14} strokeWidth={1.9} />
          </button>
        </div>

        {/* Far-right compact cluster: Icon-Only Mode Pill (原版/重排/纯净) + Mindmap + AI + More Menu */}
        <div className="relative flex shrink-0 items-center gap-1.5">
          {/* Compact 3D RubberSegment Icon-Only Mode Switch right in the top bar */}
          <div
            className={`hidden items-center gap-0.5 rounded-full p-[2.5px] sm:inline-flex ${
              isDark
                ? 'bg-white/[0.07] shadow-[inset_0_1px_2px_rgba(0,0,0,0.4)]'
                : 'bg-[#f4f4f6] shadow-[inset_0_1px_2px_rgba(0,0,0,0.06)]'
            }`}
          >
            {isPdfDoc && Boolean(pdfDoc) && (
              <>
                <button
                  type="button"
                  data-tip="原版排版"
                  aria-label="原版 PDF 排版"
                  onClick={() => {
                    if (pdfReflowMode) {
                      flushReadingProgress();
                      setPdfReflowMode(false);
                    }
                  }}
                  className={`flex h-[22px] w-[28px] items-center justify-center rounded-full transition-all ${
                    !pdfReflowMode
                      ? isDark
                        ? 'bg-[#f4f4f6] text-[#0c0c0e] shadow-sm'
                        : 'bg-[#111114] text-white shadow-[0_2px_6px_rgba(0,0,0,0.22)]'
                      : isDark
                        ? 'text-[#9e9ea8] hover:text-white'
                        : 'text-[#71717a] hover:text-[#111114]'
                  }`}
                >
                  <FileText size={13} strokeWidth={1.9} />
                </button>
                <button
                  type="button"
                  data-tip="流式重排"
                  aria-label="流式重排阅读"
                  onClick={() => {
                    if (!pdfReflowMode) {
                      flushReadingProgress();
                      setPdfReflowMode(true);
                    }
                  }}
                  className={`flex h-[22px] w-[28px] items-center justify-center rounded-full transition-all ${
                    pdfReflowMode
                      ? isDark
                        ? 'bg-[#f4f4f6] text-[#0c0c0e] shadow-sm'
                        : 'bg-[#111114] text-white shadow-[0_2px_6px_rgba(0,0,0,0.22)]'
                      : isDark
                        ? 'text-[#9e9ea8] hover:text-white'
                        : 'text-[#71717a] hover:text-[#111114]'
                  }`}
                >
                  <AlignLeft size={13} strokeWidth={1.9} />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setCleanReadMode(true)}
              data-tip="纯净阅读"
              aria-label="纯净全屏阅读"
              className={`flex h-[22px] w-[28px] items-center justify-center rounded-full transition-all ${
                isDark ? 'text-[#9e9ea8] hover:text-white' : 'text-[#71717a] hover:text-[#111114]'
              }`}
            >
              <Maximize2 size={12.5} strokeWidth={1.9} />
            </button>
          </div>

          {pomodoro && (pomodoro.running || pomodoro.remainingSec < pomodoro.totalSec) && (
            <button
              type="button"
              onClick={() => setPomodoroOpen((v) => !v)}
              aria-label="番茄专注钟"
              className={`flex h-[27px] items-center gap-1 rounded-[7px] px-1.5 text-[11px] font-medium tabular-nums transition-colors ${
                pomodoro.running
                  ? pomodoro.mode === 'focus'
                    ? isDark
                      ? 'bg-white/[0.12] text-white'
                      : 'bg-[#111114]/[0.08] text-[#111114]'
                    : isDark
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-emerald-500/12 text-emerald-700'
                  : isDark
                    ? 'text-[#a1a1a6] hover:bg-white/[0.08] hover:text-white'
                    : 'text-[#555558] hover:bg-black/[0.06] hover:text-black'
              }`}
            >
              <Timer size={13} strokeWidth={1.8} />
              <span className="font-mono">{formatMmSs(pomodoro.remainingSec)}</span>
            </button>
          )}
          {pomodoro && pomodoroOpen && (
            <>
              <div className="fixed inset-0 z-40" onMouseDown={() => setPomodoroOpen(false)} />
              <div className="absolute right-0 top-[34px] z-50">
                <PomodoroPopover
                  pomodoro={pomodoro}
                  theme={theme}
                  boundTitle={activeDocTitle || studySet.name}
                  onClose={() => setPomodoroOpen(false)}
                />
              </div>
            </>
          )}
          <button
            type="button"
            onClick={() => toggleRightTab('outline')}
            data-tip={docExcerptCount > 0 ? `思维导图 (${docExcerptCount})` : '思维导图'}
            aria-label={rightStudioTab === 'outline' ? '收起脑图' : '打开脑图'}
            className={`relative flex h-[27px] w-[27px] items-center justify-center rounded-[7px] transition-all ${
              rightStudioTab === 'outline'
                ? 'updf-ai-btn'
                : isDark
                  ? 'bg-white/[0.07] text-[#c7c7cc] hover:bg-white/[0.12] hover:text-white'
                  : 'bg-black/[0.06] text-[#3a3a3c] hover:bg-black/[0.1]'
            }`}
          >
            <Network size={13.5} strokeWidth={1.9} />
            {docExcerptCount > 0 && (
              <span
                className={`absolute -right-1 -top-1 flex h-[13px] min-w-[13px] items-center justify-center rounded-full px-0.5 text-[8.5px] font-bold leading-none tabular-nums ${
                  rightStudioTab === 'outline'
                    ? isDark
                      ? 'bg-[#0c0c0e] text-[#f4f4f6] ring-1 ring-white/25'
                      : 'bg-white text-[#111114] ring-1 ring-[#111114]/20'
                    : isDark
                      ? 'bg-[#f4f4f6] text-[#0c0c0e]'
                      : 'bg-[#111114] text-white'
                }`}
              >
                {docExcerptCount > 99 ? '99+' : docExcerptCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => toggleRightTab('chat')}
            data-tip="PDF 问答"
            aria-label={rightStudioTab === 'chat' ? '收起 PDF 问答' : '打开 PDF 问答 AI'}
            className={`flex h-[27px] w-[27px] items-center justify-center rounded-[7px] transition-all ${
              rightStudioTab === 'chat'
                ? 'updf-ai-btn'
                : isDark
                  ? 'bg-white/[0.07] text-[#c7c7cc] hover:bg-white/[0.12] hover:text-white'
                  : 'bg-black/[0.06] text-[#3a3a3c] hover:bg-black/[0.1]'
            }`}
          >
            <Sparkles size={13.5} strokeWidth={1.9} />
          </button>
          <button
            type="button"
            onClick={toggleRightRail}
            data-tip={rightRailOpen ? '收纳右侧栏' : '展开右侧栏'}
            aria-label={rightRailOpen ? '收纳右侧工具栏' : '展开右侧工具栏'}
            className={`flex h-[27px] w-[27px] items-center justify-center rounded-[7px] transition-all ${
              rightRailOpen
                ? 'updf-ai-btn'
                : isDark
                  ? 'bg-white/[0.07] text-[#c7c7cc] hover:bg-white/[0.12] hover:text-white'
                  : 'bg-black/[0.06] text-[#3a3a3c] hover:bg-black/[0.1]'
            }`}
          >
            <PanelRight size={13.5} strokeWidth={1.9} />
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setHeaderMenuOpen((v) => !v)}
              aria-label="更多操作"
              className={`flex h-[27px] w-[27px] items-center justify-center rounded-[7px] transition-colors ${
                headerMenuOpen
                  ? 'updf-ai-btn'
                  : isDark
                    ? 'text-[#a1a1a6] hover:bg-white/[0.08] hover:text-white'
                    : 'text-[#555558] hover:bg-black/[0.06] hover:text-black'
              }`}
            >
              <MoreHorizontal size={15} strokeWidth={1.9} />
            </button>
            {headerMenuOpen && (
              <>
                <div className="fixed inset-0 z-40" onMouseDown={() => setHeaderMenuOpen(false)} />
                <div
                  className={`absolute right-0 top-[34px] z-50 w-[176px] overflow-hidden rounded-[13px] border p-1 text-[12px] shadow-2xl backdrop-blur-xl ${
                    isDark
                      ? 'border-white/12 bg-[#232329]/96 text-[#f2f2f7]'
                      : 'border-black/10 bg-white/96 text-[#1c1c1e]'
                  }`}
                >
                  {onImportFolder && (
                    <button
                      type="button"
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        void pickFolder();
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-left transition-colors ${
                        isDark ? 'hover:bg-white/[0.08]' : 'hover:bg-black/[0.05]'
                      }`}
                    >
                      <FolderUp size={14} className="opacity-75" />
                      <span>导入文件夹</span>
                    </button>
                  )}
                  {studySet.docs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        setDocManagerOpen((v) => !v);
                        setDocMgrSelectedIds(new Set());
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-left transition-colors ${
                        isDark ? 'hover:bg-white/[0.08]' : 'hover:bg-black/[0.05]'
                      }`}
                    >
                      <ListChecks size={14} className="opacity-75" />
                      <span>批量管理文档</span>
                    </button>
                  )}
                  {pomodoro && (
                    <button
                      type="button"
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        setPomodoroOpen(true);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-[9px] px-2.5 py-2 text-left transition-colors ${
                        isDark ? 'hover:bg-white/[0.08]' : 'hover:bg-black/[0.05]'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Timer size={14} className="opacity-75" />
                        <span>番茄专注钟</span>
                      </span>
                      <span className="font-mono text-[10.5px] opacity-60">
                        {formatMmSs(pomodoro.remainingSec)}
                      </span>
                    </button>
                  )}
                  {onTriggerSync && (
                    <button
                      type="button"
                      disabled={syncing}
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        onTriggerSync();
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-left transition-colors disabled:opacity-45 ${
                        isDark ? 'hover:bg-white/[0.08]' : 'hover:bg-black/[0.05]'
                      }`}
                    >
                      {syncing ? (
                        <Loader2 size={14} className="animate-spin text-[#7463ff]" />
                      ) : (
                        <Cloud size={14} className="opacity-75" />
                      )}
                      <span>{syncing ? '正在同步…' : '云端同步'}</span>
                    </button>
                  )}
                  {onToggleTheme && (
                    <button
                      type="button"
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        onToggleTheme();
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-[9px] px-2.5 py-2 text-left transition-colors ${
                        isDark ? 'hover:bg-white/[0.08]' : 'hover:bg-black/[0.05]'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        {themePref === 'system' ? (
                          <Monitor size={14} className="opacity-75" />
                        ) : isDark ? (
                          <Moon size={14} className="opacity-75" />
                        ) : (
                          <Sun size={14} className="opacity-75" />
                        )}
                        <span>切换外观</span>
                      </span>
                      <span className="text-[10.5px] opacity-55">
                        {themePref === 'system' ? '系统' : isDark ? '深色' : '浅色'}
                      </span>
                    </button>
                  )}
                  {onOpenSettings && (
                    <button
                      type="button"
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        onOpenSettings();
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-left transition-colors ${
                        isDark ? 'hover:bg-white/[0.08]' : 'hover:bg-black/[0.05]'
                      }`}
                    >
                      <Settings2 size={14} className="opacity-75" />
                      <span>偏好设置</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </header>
      )}

      {/* ============ MAIN 4-COLUMN STUDIO WORKSPACE (Floating MarginNote 4 Glass UI) ============ */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* ZONE C: Far-Left 44px Flat Monochrome Pure-Icon Rail (TOC / Pen / Excerpt / Pages / Cards / TTS) */}
        {!cleanReadMode && (
        <nav
          className={`flex w-[44px] shrink-0 flex-col items-center justify-between border-r py-2.5 ${railBg}`}
          aria-label="左侧阅读工具与目录"
        >
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              data-nav-sheet-toggle="true"
              data-tip="目录"
              data-tip-pos="right"
              aria-label="文档目录"
              onClick={() => toggleLeftTab('toc')}
              className={`${railBtn} ${leftDrawerTab === 'toc' ? railBtnActive : ''}`}
            >
              <ListTree size={16} strokeWidth={leftDrawerTab === 'toc' ? 2 : 1.55} />
            </button>

            <button
              type="button"
              data-left-pop-toggle="true"
              data-tip="画笔与标色"
              data-tip-pos="right"
              aria-label="画笔与标色小窗"
              onClick={() => toggleLeftPopover('pen')}
              className={`${railBtn} ${leftPopover === 'pen' || tool === 'pen' || tool === 'highlighter' || tool === 'eraser' ? railBtnActive : ''}`}
            >
              <PenLine size={16} strokeWidth={leftPopover === 'pen' ? 2 : 1.55} />
              {(tool === 'pen' || tool === 'highlighter') && (
                <span
                  className="absolute bottom-1 right-1 h-[5.5px] w-[5.5px] rounded-full ring-1 ring-white dark:ring-[#111113]"
                  style={{ backgroundColor: color }}
                />
              )}
            </button>

            <button
              type="button"
              data-left-pop-toggle="true"
              data-tip="摘录与回忆"
              data-tip-pos="right"
              aria-label="摘录与挖空回忆小窗"
              onClick={() => toggleLeftPopover('excerpt')}
              className={`${railBtn} ${leftPopover === 'excerpt' || recallMode || tool === 'crop' ? railBtnActive : ''}`}
            >
              <Highlighter size={16} strokeWidth={leftPopover === 'excerpt' ? 2 : 1.55} />
              {recallMode && (
                <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[#52a675]" />
              )}
            </button>

            <button
              type="button"
              data-nav-sheet-toggle="true"
              data-tip="页面"
              data-tip-pos="right"
              aria-label="页面速览与跳转"
              onClick={() => toggleLeftTab('pages')}
              className={`${railBtn} ${leftDrawerTab === 'pages' ? railBtnActive : ''}`}
            >
              <LayoutGrid size={16} strokeWidth={leftDrawerTab === 'pages' ? 2 : 1.55} />
            </button>

            <button
              type="button"
              data-nav-sheet-toggle="true"
              data-tip="卡片"
              data-tip-pos="right"
              aria-label={`本篇卡片 (${docExcerptCount})`}
              onClick={() => toggleLeftTab('notes')}
              className={`${railBtn} ${leftDrawerTab === 'notes' ? railBtnActive : ''}`}
            >
              <NotebookPen size={16} strokeWidth={leftDrawerTab === 'notes' ? 2 : 1.55} />
              {docExcerptCount > 0 && (
                <span className={`absolute right-1 top-1 h-1.5 w-1.5 rounded-full ${isDark ? 'bg-[#f4f4f6]' : 'bg-[#111114]'}`} />
              )}
            </button>
          </div>

          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              data-tip={ttsPlaying ? '暂停朗读' : '语音朗读'}
              data-tip-pos="right"
              aria-label="语音朗读"
              onClick={() => void handleToggleReadAloud()}
              className={`${railBtn} ${ttsOpen || ttsPlaying ? railBtnActive : ''}`}
            >
              <Volume2 size={16} strokeWidth={ttsPlaying ? 2 : 1.55} />
            </button>
            <button
              type="button"
              data-tip="导入"
              data-tip-pos="right"
              aria-label="导入文档"
              onClick={pickFile}
              className={railBtn}
            >
              <FileUp size={15.5} strokeWidth={1.55} />
            </button>
          </div>
        </nav>
        )}

        {/* ZONE D: Center Stage — PDF Canvas OR Reflowable Book View + Floating MarginNote Glass Sheets */}
        <div className={`relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${bgCanvas}`}>
          {/* MarginNote 4 Floating Frosted Document Navigator Sheet (also usable in Pure Clean Reading Mode!) */}
          <FloatingDocNavSheet
              open={leftDrawerTab !== null}
              activeTab={
                leftDrawerTab === 'pages'
                  ? 'pages'
                  : leftDrawerTab === 'notes'
                    ? 'cards'
                    : 'toc'
              }
              onChangeTab={(t: FloatingNavTab) =>
                setLeftDrawerTab(t === 'pages' ? 'pages' : t === 'cards' ? 'notes' : 'toc')
              }
              onClose={() => setLeftDrawerTab(null)}
              studySet={studySet}
              activeDocId={activeDocId}
              activeDocTitle={activeDocTitle}
              currentPage={currentPage}
              totalPages={totalPages}
              currentChapterLabel={
                outlineFlat.reduce<string | undefined>(
                  (acc, item) => (item.page <= currentPage ? item.title : acc),
                  undefined
                ) || studySet.name
              }
              isPdfDoc={isPdfDoc}
              loadingOutline={loading}
              outline={outline}
              reflowChapters={reflowChapters}
              expandedIds={expanded}
              onToggleExpand={toggleExpanded}
              onExpandAll={(expand) => {
                if (!expand) {
                  setExpanded(new Set());
                  return;
                }
                const all = new Set<string>();
                const walk = (list: OutlineItem[]) => {
                  for (const it of list) {
                    if (it.items.length > 0) {
                      all.add(it.id);
                      walk(it.items);
                    }
                  }
                };
                walk(outline);
                setExpanded(all);
              }}
              onJumpOutline={(it) => void jumpToOutline(it)}
              onJumpPage={goToPage}
              onJumpReflowChapter={(chIdx) => {
                setCurrentPage(chIdx);
                setPageInput(String(chIdx));
                setRequestedReflowChapter(chIdx);
              }}
              onSelectDoc={onSelectDoc}
              onImportDoc={pickFile}
              onDeleteDocs={
                onDeleteDocs
                  ? async (ids) => {
                      flushInk();
                      flushReadingProgress();
                      await onDeleteDocs(ids);
                    }
                  : async (ids) => {
                      flushInk();
                      flushReadingProgress();
                      for (const id of ids) await onDeleteDoc(id);
                    }
              }
              excerpts={excerpts}
              selectedExcerptId={selectedExcerptId}
              onJumpToAnchor={(a, id) => handleJumpInternal(a, id)}
              onQuickTitleCard={onQuickTitleCard ? (ex) => onQuickTitleCard(ex) : undefined}
              aiTocBusy={aiTocBusy}
              aiTocStatus={aiTocStatus}
              aiTocError={aiTocError}
              usingAiToc={usingAiToc}
              onGenerateAiToc={isPdfDoc && pdfDoc ? () => void handleGenerateAiToc() : undefined}
              onClearAiToc={usingAiToc ? handleClearAiToc : undefined}
              theme={theme}
            />

          {/* In-Reader Batch Document Manager Popover (文档内批量删除/切换文件) */}
          {docManagerOpen && (
            <>
              <div
                className="fixed inset-0 z-40"
                onMouseDown={() => setDocManagerOpen(false)}
              />
              <div
                className={`absolute left-3 top-3 z-50 flex max-h-[72vh] w-[340px] max-w-[calc(100%-24px)] flex-col overflow-hidden rounded-[18px] border shadow-2xl backdrop-blur-xl ${
                  isDark
                    ? 'border-white/14 bg-[#202026]/95 text-[#f2f2f7]'
                    : 'border-black/10 bg-white/95 text-[#1c1c1e]'
                }`}
              >
                <div
                  className={`flex items-center justify-between border-b px-3.5 py-2.5 ${
                    isDark ? 'border-white/10' : 'border-black/[0.07]'
                  }`}
                >
                  <div>
                    <div className="text-[13px] font-semibold">文档批量管理</div>
                    <div className="text-[11px] opacity-60">
                      {studySet.name} · 共 {studySet.docs.length} 份文件
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        docMgrSelectedIds.size === studySet.docs.length
                          ? setDocMgrSelectedIds(new Set())
                          : setDocMgrSelectedIds(new Set(studySet.docs.map((d) => d.id)))
                      }
                      className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${
                        isDark
                          ? 'bg-white/10 hover:bg-white/16'
                          : 'bg-black/[0.06] hover:bg-black/[0.1]'
                      }`}
                    >
                      {docMgrSelectedIds.size === studySet.docs.length ? '取消全选' : '全选'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDocManagerOpen(false)}
                      aria-label="关闭文档管理"
                      className="rounded-full p-1 opacity-65 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>

                <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2.5">
                  {studySet.docs.map((d) => {
                    const checked = docMgrSelectedIds.has(d.id);
                    const isCur = d.id === activeDocId;
                    return (
                      <div
                        key={d.id}
                        onClick={() =>
                          setDocMgrSelectedIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(d.id)) next.delete(d.id);
                            else next.add(d.id);
                            return next;
                          })
                        }
                        className={`flex cursor-pointer items-center gap-2.5 rounded-[11px] px-2.5 py-2 transition-colors ${
                          checked
                            ? 'bg-rose-500/14'
                            : isDark
                              ? 'hover:bg-white/[0.06]'
                              : 'hover:bg-black/[0.04]'
                        }`}
                      >
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-all ${
                            checked
                              ? 'border-rose-500 bg-rose-500 text-white'
                              : isDark
                                ? 'border-white/30 text-transparent'
                                : 'border-black/25 text-transparent'
                          }`}
                        >
                          <Check size={11} strokeWidth={3} />
                        </span>
                        <div className="w-[26px] shrink-0">
                          <PdfCoverThumb
                            studySetId={studySet.id}
                            docId={d.id}
                            docSize={d.size}
                            title={d.title || d.filename}
                            format={d.format}
                            hasCover={d.hasCover}
                            theme={theme}
                            className="rounded-[3px]"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[12px] font-medium">
                              {d.title || d.filename}
                            </span>
                            {isCur && (
                              <span className="shrink-0 rounded bg-[var(--sr-accent)]/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-[var(--sr-accent)]">
                                当前
                              </span>
                            )}
                          </div>
                          <div className="text-[10.5px] opacity-55 tabular-nums">
                            {d.lastPage && d.lastPage > 1
                              ? `读至 P.${d.lastPage}${d.pageCount ? `/${d.pageCount}` : ''}`
                              : d.pageCount
                                ? `${d.pageCount} 页`
                                : `${Math.max(1, Math.round((d.size || 0) / 1024))} KB`}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectDoc(d.id);
                            setDocManagerOpen(false);
                          }}
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                            isDark
                              ? 'bg-white/10 text-[#d1d1d6] hover:bg-white/16'
                              : 'bg-black/[0.06] text-[#3a3a3c] hover:bg-black/[0.1]'
                          }`}
                        >
                          打开
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div
                  className={`flex flex-wrap items-center justify-between gap-2 border-t px-3.5 py-2.5 ${
                    isDark ? 'border-white/10' : 'border-black/[0.07]'
                  }`}
                >
                  {onDeleteStudySet ? (
                    <button
                      type="button"
                      disabled={docMgrDeleting}
                      onClick={async () => {
                        if (
                          !window.confirm(
                            `确定删除学习集「${studySet.name}」？（里面的 PDF 与文档会自动保留在「PDF」书架中，不会被删除）`
                          )
                        ) {
                          return;
                        }
                        setDocMgrDeleting(true);
                        try {
                          flushInk();
                          flushReadingProgress();
                          setDocManagerOpen(false);
                          await onDeleteStudySet(studySet.id);
                        } finally {
                          setDocMgrDeleting(false);
                        }
                      }}
                      className={`inline-flex h-[30px] items-center gap-1 rounded-full px-2.5 text-[11.5px] font-medium transition-colors ${
                        isDark
                          ? 'bg-rose-500/15 text-rose-300 hover:bg-rose-500 hover:text-white'
                          : 'bg-rose-50 text-rose-600 hover:bg-rose-500 hover:text-white'
                      }`}
                    >
                      <Trash2 size={12} />
                      <span>删除此学习集</span>
                    </button>
                  ) : (
                    <span className="text-[11.5px] opacity-65 tabular-nums">
                      已勾选 {docMgrSelectedIds.size} 份
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={docMgrSelectedIds.size === 0 || docMgrDeleting}
                    onClick={async () => {
                      const ids = Array.from(docMgrSelectedIds);
                      if (ids.length === 0) return;
                      if (
                        !window.confirm(
                          `确定永久删除选中的 ${ids.length} 份文档？此操作不可撤销。`
                        )
                      ) {
                        return;
                      }
                      setDocMgrDeleting(true);
                      try {
                        flushInk();
                        flushReadingProgress();
                        if (onDeleteDocs) {
                          await onDeleteDocs(ids);
                        } else {
                          for (const id of ids) await onDeleteDoc(id);
                        }
                        setDocMgrSelectedIds(new Set());
                        setDocManagerOpen(false);
                      } finally {
                        setDocMgrDeleting(false);
                      }
                    }}
                    className="inline-flex h-[30px] items-center gap-1.5 rounded-full bg-rose-500 px-3.5 text-[12px] font-medium text-white transition-colors hover:bg-rose-600 disabled:opacity-40"
                  >
                    <Trash2 size={12.5} />
                    <span>
                      {docMgrDeleting ? '删除中…' : `批量删除 (${docMgrSelectedIds.size})`}
                    </span>
                  </button>
                </div>
              </div>
            </>
          )}

          {/* Compact Floating Popovers directly beside the 44px Left Icon Rail (Pen / Excerpt+Recall — ZERO bottom obstruction!) */}
          {!cleanReadMode && (
            <LeftReaderPopovers
              openKind={leftPopover}
              onClose={() => setLeftPopover(null)}
              theme={theme}
              tool={tool}
              onSelectTool={changeTool}
              annotationStyle={annotationStyle}
              onToggleAnnotationStyle={() => {
                const next = annotationStyle === 'underline' ? 'highlight' : 'underline';
                setAnnotationStyle(next);
                savePrefs({ tool, annotationStyle: next, color, widthLevel, stylusOnly, filter, tocOpen });
              }}
              color={color}
              onChangeColor={changeColor}
              inkColorChoices={inkColorChoices}
              widthLevel={widthLevel}
              onChangeWidthLevel={changeWidthLevel}
              stylusOnly={stylusOnly}
              onToggleStylusOnly={toggleStylusOnly}
              pageHasStrokes={pageHasStrokes}
              onUndoStroke={undoLastStroke}
              onClearPageInk={clearPageInk}
              filter={filter}
              onSelectFilter={changeFilter}
              recallMode={recallMode}
              onSetRecallMode={setRecallMode}
              recallConfig={recallConfig}
              onChangeRecallConfig={updateRecallConfig}
              revealedCount={revealedRecallCount}
              totalRecallCount={recallCandidates.length}
              onRevealAll={() => {
                setRevealedExcerptIds(new Set(recallCandidates.map((e) => e.id)));
                setRevealedBranchIds(new Set(excerpts.map((e) => e.id)));
              }}
              onResetAllRecall={handleResetAllRecall}
              onLaunchRandomFeynman={launchRandomFeynman}
              hasExcerpts={excerpts.length > 0}
              pageExcerpts={excerpts.filter(
                (e) => (!activeDocId || e.anchor.docId === activeDocId) && e.anchor.page === currentPage
              )}
              onSelectExcerpt={onSelectExcerpt}
            />
          )}

          {activeDocId && isPdfDoc && pdfDoc && pdfReflowMode ? (
            <PdfReflowView
              pdfDoc={pdfDoc}
              docId={activeDocId}
              docTitle={activeDocTitle}
              initialPage={currentPage}
              initialScrollFraction={activeDocMeta?.lastScrollFraction ?? 0}
              requestedPage={reflowReqPage}
              filter={filter}
              onSelectFilter={changeFilter}
              annotationStyle={annotationStyle}
              theme={theme}
              cleanReadMode={cleanReadMode}
              uiPrefs={uiPrefs}
              onUpdateUiPrefs={onUpdateUiPrefs}
              excerpts={excerpts}
              selectedExcerptId={selectedExcerptId}
              activeJumpTarget={activeJumpTarget}
              onProgressChange={(page, frac) => {
                setCurrentPage(page);
                setPageInput(String(page));
                if (activeDocId) {
                  const now = Date.now();
                  onDocMetaUpdate(activeDocId, {
                    lastPage: page,
                    lastScrollFraction: frac,
                    lastReadAt: now,
                    progressUpdatedAt: now,
                  });
                }
              }}
              onSelectExcerpt={handleSelectExcerptReadest}
              onCreateExcerpt={onCreateExcerpt}
              onSaveVocabCard={onSaveVocabCard}
              onExitReflow={() => setPdfReflowMode(false)}
              recallMode={recallMode}
              recallColorFilter={recallColorFilter}
              recallConfig={recallConfig}
              revealedExcerptIds={revealedExcerptIds}
              activeRevealedExcerptId={activeRevealedExcerptId}
              onToggleRevealExcerpt={toggleRevealExcerpt}
              onOpenRecallHint={(ex) =>
                setRecallHintTarget({
                  excerpt: ex,
                  children: collectExcerptDescendants(ex.id),
                  kind: 'excerpt',
                })
              }
              onOpenFeynman={(ex) =>
                setFeynmanTarget({
                  excerpt: ex,
                  children: collectExcerptDescendants(ex.id),
                })
              }
              onRateExcerptFsrs={onRateExcerptFsrs}
            />
          ) : activeDocId && !isPdfDoc ? (
            <ReflowableDocView
              studySetId={studySet.id}
              docId={activeDocId}
              docTitle={activeDocTitle}
              initialChapter={activeDocMeta?.lastPage ?? 1}
              initialScrollFraction={activeDocMeta?.lastScrollFraction ?? 0}
              zoom={zoom}
              filter={filter}
              annotationStyle={annotationStyle}
              theme={theme}
              excerpts={excerpts}
              selectedExcerptId={selectedExcerptId}
              activeJumpTarget={activeJumpTarget}
              requestedChapter={requestedReflowChapter}
              onChaptersLoaded={(chaps) => {
                setReflowChapters(chaps);
                if (activeDocId && activeDocMeta?.pageCount !== chaps.length) {
                  onDocMetaUpdate(activeDocId, { pageCount: chaps.length });
                }
              }}
              onProgressChange={(chap, frac) => {
                setCurrentPage(chap);
                setPageInput(String(chap));
                if (activeDocId) {
                  const now = Date.now();
                  onDocMetaUpdate(activeDocId, {
                    lastPage: chap,
                    lastScrollFraction: frac,
                    lastReadAt: now,
                    progressUpdatedAt: now,
                  });
                }
              }}
              onSelectExcerpt={handleSelectExcerptReadest}
              onCreateExcerpt={onCreateExcerpt}
              onUpdateExcerpt={onUpdateExcerpt}
              onSaveVocabCard={onSaveVocabCard}
              recallMode={recallMode}
              recallColorFilter={recallColorFilter}
              recallConfig={recallConfig}
              recallResetNonce={recallResetNonce}
              revealedExcerptIds={revealedExcerptIds}
              activeRevealedExcerptId={activeRevealedExcerptId}
              onToggleRevealExcerpt={toggleRevealExcerpt}
              onOpenRecallHint={(ex) =>
                setRecallHintTarget({
                  excerpt: ex,
                  children: collectExcerptDescendants(ex.id),
                  kind: 'excerpt',
                })
              }
              onOpenFeynman={(ex) =>
                setFeynmanTarget({
                  excerpt: ex,
                  children: collectExcerptDescendants(ex.id),
                })
              }
              onRateExcerptFsrs={onRateExcerptFsrs}
              readFontFamily={uiPrefs ? READ_FONT_STACKS[uiPrefs.readFont].stack : undefined}
              baseFontSizePx={uiPrefs?.readFontSize ?? 17}
              baseLineHeight={uiPrefs?.readLineHeight ?? 1.85}
            />
          ) : (
            <div
              ref={scrollerRef}
              data-pdf-scroller
              className="relative h-full min-h-0 flex-1 overflow-auto"
            >
            {!activeDocId && (
              <EmptyState
                isDark={isDark}
                icon="doc"
                title="选择或导入 PDF 开始阅读"
                hint="将本地 PDF 拖入此区域即可导入"
                action={{ label: '导入 PDF', onClick: pickFile }}
              />
            )}

            {activeDocId && loading && (
              <EmptyState isDark={isDark} icon="loading" title="正在打开文档…" hint={activeDocTitle} />
            )}

            {activeDocId && !loading && loadError && (
              <EmptyState
                isDark={isDark}
                icon="error"
                title="PDF 加载失败"
                hint={loadError}
                action={{ label: '重新导入 PDF', onClick: pickFile }}
              />
            )}

            {activeDocId && pdfDoc && pageDims.length > 0 && (
              <div
                className="relative mx-auto"
                style={{
                  width: Math.max(contentWidth + 8, 1),
                  height: contentHeight + 80,
                }}
              >
                {(() => {
                  const isMobile = isStandaloneMobileRuntime();
                  const buffer = isMobile ? Math.max(viewH * 0.55, 560) : Math.max(viewH * 0.9, 950);
                  const winTop = scrollTop - buffer;
                  const winBottom = scrollTop + viewH + buffer;
                  return layout.map((l, idx) => {
                    const pageNumber = idx + 1;
                    const inScrollWindow = l.y + l.height >= winTop && l.y <= winBottom;
                    const nearCurrentPage = Math.abs(pageNumber - currentPage) <= 1;
                    if (!inScrollWindow && !nearCurrentPage) return null;
                    return (
                      <div
                        key={`${activeDocId}-${pageNumber}`}
                        className="absolute"
                        style={{ left: 4, top: l.y + 6, width: l.width, height: l.height }}
                      >
                        <PdfPageLayer
                          pdfDoc={pdfDoc}
                          pageNumber={pageNumber}
                          width={l.width}
                          height={l.height}
                          zoom={l.width / Math.max(1, pageDims[idx]?.w ?? fallbackDim.w)}
                          filter={filter}
                          pdfDarkStyle={uiPrefs?.pdfDarkStyle ?? 'crisp-mono'}
                          tool={tool}
                          inkColor={color}
                          inkWidth={
                            tool === 'highlighter'
                              ? WIDTH_LEVELS[widthLevel].highlighter
                              : WIDTH_LEVELS[widthLevel].pen
                          }
                          stylusOnly={stylusOnly}
                          annotationStyle={annotationStyle}
                          theme={theme}
                          docId={activeDocId}
                          docTitle={activeDocTitle}
                          excerpts={excerpts}
                          selectedExcerptId={selectedExcerptId}
                          activeJumpTarget={activeJumpTarget}
                          inkStrokes={inkData[String(pageNumber)] ?? []}
                          onInkChange={handleInkChange}
                          onSelectExcerpt={handleSelectExcerptReadest}
                          onCreateExcerpt={onCreateExcerpt}
                          onUpdateExcerpt={onUpdateExcerpt}
                          onDeleteExcerpt={onDeleteExcerpt}
                          onQuickTitleCard={onQuickTitleCard ? (ex) => onQuickTitleCard(ex) : undefined}
                          onAskAiWithCrop={handleAskAiWithCrop}
                          onSaveVocabCard={onSaveVocabCard}
                          recallMode={recallMode}
                          recallColorFilter={recallColorFilter}
                          recallConfig={recallConfig}
                          recallResetNonce={recallResetNonce}
                          revealedExcerptIds={revealedExcerptIds}
                          activeRevealedExcerptId={activeRevealedExcerptId}
                          onToggleRevealExcerpt={toggleRevealExcerpt}
                          onOpenRecallHint={(ex) =>
                            setRecallHintTarget({
                              excerpt: ex,
                              children: collectExcerptDescendants(ex.id),
                              kind: 'excerpt',
                            })
                          }
                          onOpenFeynman={(ex) =>
                            setFeynmanTarget({
                              excerpt: ex,
                              children: collectExcerptDescendants(ex.id),
                            })
                          }
                          onRateExcerptFsrs={onRateExcerptFsrs}
                        />
                      </div>
                    );
                  });
                })()}
              </div>
            )}
            </div>
          )}

          {/* Floating Read-Aloud TTS Control Bar */}
          {ttsOpen && (
            <div className="pointer-events-none absolute inset-x-4 bottom-14 z-30 flex justify-center">
              <div
                className={`pointer-events-auto flex max-w-[560px] items-center gap-2 rounded-full border px-3 py-1.5 shadow-xl ${
                  isDark
                    ? 'updf-glass-sheet-dark border-white/12 text-[#ececf0]'
                    : 'updf-glass-sheet-light border-black/10 text-[#1c1c1e]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleTtsStep(-1)}
                  disabled={ttsIndex <= 0}
                  data-tip="上一句"
                  data-tip-pos="top"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full opacity-75 hover:bg-black/[0.08] disabled:opacity-25 dark:hover:bg-white/10"
                >
                  <SkipBack size={13.5} />
                </button>
                <button
                  type="button"
                  onClick={handleTtsPlayPause}
                  data-tip={ttsPlaying ? '暂停' : '继续朗读'}
                  data-tip-pos="top"
                  className="updf-ai-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
                >
                  {ttsLoading ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : ttsPlaying ? (
                    <Pause size={13} />
                  ) : (
                    <Play size={13} className="translate-x-[0.5px]" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleTtsStep(1)}
                  disabled={ttsIndex >= ttsSentences.length - 1}
                  data-tip="下一句"
                  data-tip-pos="top"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full opacity-75 hover:bg-black/[0.08] disabled:opacity-25 dark:hover:bg-white/10"
                >
                  <SkipForward size={13.5} />
                </button>

                <div className="min-w-[110px] max-w-[230px] flex-1 truncate px-1 text-[11.5px]">
                  <span className="mr-1.5 text-[10px] tabular-nums opacity-55">
                    {ttsSentences.length > 0 ? `${ttsIndex + 1}/${ttsSentences.length}` : ''}
                  </span>
                  <span>{ttsSentences[ttsIndex] || '准备朗读…'}</span>
                </div>

                <button
                  type="button"
                  onClick={handleCycleTtsRate}
                  data-tip="切换语速"
                  data-tip-pos="top"
                  className={`h-6 shrink-0 rounded-full px-2 text-[11px] font-medium tabular-nums ${
                    isDark ? 'bg-white/[0.08] hover:bg-white/[0.15]' : 'bg-black/[0.06] hover:bg-black/[0.11]'
                  }`}
                >
                  {ttsRate}x
                </button>

                <button
                  type="button"
                  onClick={() => setTtsContinuous((v) => !v)}
                  data-tip={ttsContinuous ? '已开启自动连读下一页' : '仅读当前页'}
                  data-tip-pos="top"
                  className={`h-6 shrink-0 rounded-full px-2 text-[10.5px] font-medium ${
                    ttsContinuous
                      ? isDark
                        ? 'bg-[#7463ff]/25 text-[#c8c0ff]'
                        : 'bg-[#6d5dfc]/12 text-[#5b4ce8]'
                      : isDark
                        ? 'bg-white/[0.06] text-[#8e8e93]'
                        : 'bg-black/[0.05] text-[#7a7a80]'
                  }`}
                >
                  连读
                </button>

                <button
                  type="button"
                  onClick={stopTts}
                  data-tip="关闭朗读"
                  data-tip-pos="top"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full opacity-60 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
                >
                  <Square size={11} fill="currentColor" />
                </button>
              </div>
            </div>
          )}

          {/* Subtle Icon-Only Reflow, TOC & Exit Pills in Pure Clean Reading Mode */}
          {cleanReadMode && (
            <div className="pointer-events-none absolute right-4 top-3.5 z-40 flex items-center gap-1.5">
              {isPdfDoc && pdfDoc && (
                <button
                  type="button"
                  onClick={() => {
                    flushReadingProgress();
                    setPdfReflowMode((v) => !v);
                  }}
                  data-tip={pdfReflowMode ? '切回原版' : '流式重排'}
                  className={`pointer-events-auto inline-flex h-[32px] w-[32px] items-center justify-center rounded-full transition-opacity duration-200 hover:opacity-100 focus:opacity-100 ${
                    pdfReflowMode ? 'updf-ai-btn opacity-95' : 'opacity-40 ' + glassPill
                  }`}
                  aria-label={pdfReflowMode ? '切回原版 PDF' : '切换到流式重排阅读'}
                >
                  {pdfReflowMode ? <FileText size={14} strokeWidth={1.85} /> : <AlignLeft size={14} strokeWidth={1.85} />}
                </button>
              )}
              <button
                type="button"
                data-nav-sheet-toggle="true"
                data-tip="目录"
                onClick={() => toggleLeftTab('toc')}
                className={`pointer-events-auto inline-flex h-[32px] w-[32px] items-center justify-center rounded-full transition-opacity duration-200 hover:opacity-100 focus:opacity-100 ${
                  leftDrawerTab === 'toc' ? 'opacity-95' : 'opacity-40'
                } ${glassPill}`}
                aria-label="打开或关闭目录"
              >
                <ListTree size={14} strokeWidth={1.85} />
              </button>
              <button
                type="button"
                data-tip={totalPages > 0 ? `退出纯净 · ${currentPage}/${totalPages}` : '退出纯净'}
                data-tip-pos="left"
                onClick={() => setCleanReadMode(false)}
                className={`pointer-events-auto inline-flex h-[32px] w-[32px] items-center justify-center rounded-full opacity-35 transition-opacity duration-200 hover:opacity-100 focus:opacity-100 ${glassPill}`}
                aria-label="退出纯净阅读模式"
              >
                <Minimize2 size={14} strokeWidth={1.85} />
              </button>
            </div>
          )}

          {/* Page Step & Zoom Capsules — quietly tucked at bottom corners (unobstructed!) */}
          {!cleanReadMode && pdfDoc && !pdfReflowMode && (
            <div className="pointer-events-none absolute inset-x-4 bottom-3.5 z-20 flex items-center justify-between">
              <div className={`pointer-events-auto flex h-[32px] items-center gap-0.5 rounded-full px-1 ${glassPill}`}>
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => goToPage(currentPage - 1)}
                  className="flex h-6 w-6 items-center justify-center rounded-full opacity-75 hover:bg-black/[0.08] disabled:opacity-25 dark:hover:bg-white/10"
                  aria-label="上一页"
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => goToPage(currentPage + 1)}
                  className="flex h-6 w-6 items-center justify-center rounded-full opacity-75 hover:bg-black/[0.08] disabled:opacity-25 dark:hover:bg-white/10"
                  aria-label="下一页"
                >
                  <ChevronRight size={14} />
                </button>
              </div>

              {/* Bottom-Right Floating Frosted Page & Zoom Capsule (Exact UPDF Desktop!) */}
              <div
                className={`pointer-events-auto flex h-[32px] items-center gap-1 rounded-full px-2.5 text-[11.5px] tabular-nums ${glassPill}`}
              >
                {editingPageFooter ? (
                  <input
                    ref={pageInputRef}
                    autoFocus
                    value={pageInput}
                    inputMode="numeric"
                    onChange={(e) => setPageInput(e.target.value.replace(/[^\d]/g, '').slice(0, 5))}
                    onFocus={(e) => e.currentTarget.select()}
                    onBlur={() => {
                      commitPageInput();
                      setEditingPageFooter(false);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        commitPageInput();
                        setEditingPageFooter(false);
                      } else if (e.key === 'Escape') {
                        setPageInput(String(currentPage));
                        setEditingPageFooter(false);
                      }
                    }}
                    className={`h-5 w-10 rounded-full border text-center text-[11px] outline-none ${
                      isDark
                        ? 'border-white/25 bg-[#1c1c1e] text-white'
                        : 'border-black/20 bg-white text-[#1c1c1e]'
                    }`}
                  />
                ) : (
                  <button
                    type="button"
                    aria-label="点击输入页码跳转"
                    onClick={() => setEditingPageFooter(true)}
                    className="rounded-full px-1.5 py-0.5 font-medium hover:bg-black/[0.06] dark:hover:bg-white/10"
                  >
                    {currentPage} <span className="opacity-45">/ {totalPages}</span>
                  </button>
                )}

                <span className={`mx-0.5 h-3.5 w-px ${isDark ? 'bg-white/12' : 'bg-black/12'}`} />

                <button
                  type="button"
                  onClick={zoomOut}
                  aria-label="缩小"
                  className="flex h-6 w-6 items-center justify-center rounded-full opacity-75 hover:bg-black/[0.08] dark:hover:bg-white/10"
                >
                  <Minus size={13} />
                </button>
                <button
                  type="button"
                  onClick={zoomActual}
                  aria-label="恢复 100%"
                  className="min-w-[38px] rounded-full px-1 py-0.5 text-center opacity-85 hover:bg-black/[0.06] dark:hover:bg-white/10"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={zoomIn}
                  aria-label="放大"
                  className="flex h-6 w-6 items-center justify-center rounded-full opacity-75 hover:bg-black/[0.08] dark:hover:bg-white/10"
                >
                  <Plus size={13} />
                </button>
                <button
                  type="button"
                  onClick={fitToWidth}
                  aria-label="适应页面宽度"
                  className="flex h-6 w-6 items-center justify-center rounded-full opacity-75 hover:bg-black/[0.08] dark:hover:bg-white/10"
                >
                  <Maximize2 size={12.5} className="rotate-90" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* ZONE E: Right Collapsible & Resizable Split-Screen Studio Panel (hidden in Clean Reading Mode) */}
        {!cleanReadMode && rightStudioTab && (
          <div
            className={`relative z-30 flex max-w-[calc(100%-44px)] shrink-0 max-lg:absolute max-lg:inset-y-0 max-lg:shadow-2xl ${
              rightRailOpen ? 'max-lg:right-[42px]' : 'max-lg:right-0'
            }`}
            style={{
              width:
                customStudioW ??
                (rightStudioTab === 'outline'
                  ? mindmapWide
                    ? '50vw'
                    : 380
                  : rightStudioTab === 'browser'
                    ? 440
                    : rightStudioTab === 'mdnote'
                      ? 400
                      : 350),
            }}
          >
            {/* Wide-hit draggable vertical divider on the left edge (double-click resets width) */}
            <div
              role="separator"
              aria-orientation="vertical"
              title="拖动调整分屏比例（双击恢复默认）"
              onPointerDown={(e) => {
                e.preventDefault();
                setDraggingStudioSplit(true);
              }}
              onDoubleClick={() => {
                setCustomStudioW(null);
                setMindmapWide(false);
              }}
              className="group/split absolute inset-y-0 -left-[5px] z-50 hidden w-[10px] cursor-col-resize items-center justify-center lg:flex"
            >
              <span
                className={`h-full w-[3px] rounded-full transition-colors ${
                  draggingStudioSplit
                    ? 'bg-[#7463ff]'
                    : 'bg-transparent group-hover/split:bg-[#7463ff]/55'
                }`}
              />
            </div>
            <div
              className={`flex min-h-0 min-w-0 flex-1 ${
                draggingStudioSplit ? 'pointer-events-none select-none' : ''
              }`}
            >
              <ReaderRightStudio
              studySet={studySet}
              studySets={studySets}
              onSelectStudySet={onSelectStudySet}
              activeDocId={activeDocId}
              activeDocTitle={activeDocTitle}
              currentPage={currentPage}
              totalPages={totalPages}
              theme={theme}
              activeTab={rightStudioTab}
              excerpts={excerpts}
              selectedExcerptId={selectedExcerptId}
              pendingCrop={pendingCropForAi}
              onClearPendingCrop={() => setPendingCropForAi(null)}
              onClose={() => setRightStudioTab(null)}
              onJumpToAnchor={handleJumpInternal}
              onUpdateExcerpt={onUpdateExcerpt ?? (async () => {})}
              onDeleteExcerpt={onDeleteExcerpt ?? (async () => {})}
              onOcrExcerpt={onOcrExcerpt ?? (async () => {})}
              onMakeCardFromExcerpt={onMakeCardFromExcerpt ?? (() => {})}
              onCreateExcerpt={onCreateExcerpt}
              onQuickTitleCard={onQuickTitleCard}
              onImportMindmapNodes={onImportMindmapNodes}
              onSwitchTab={(tab) => setRightStudioTab(tab)}
              annotationStyle={annotationStyle}
              onChangeAnnotationStyle={(next) => {
                setAnnotationStyle(next);
                savePrefs({ tool, annotationStyle: next, color, widthLevel, stylusOnly, filter, tocOpen });
              }}
              activeParentId={activeMindmapParentId}
              onSetActiveParent={onSetActiveMindmapParent}
              mindmapWide={mindmapWide}
              onToggleMindmapWide={() => {
                setCustomStudioW(null);
                setMindmapWide((v) => !v);
              }}
              onCardsGenerated={onCardsGenerated}
              onOpenSettings={onOpenSettings}
              recallMode={recallMode}
              onToggleRecallMode={() => setRecallMode((v) => !v)}
              recallConfig={recallConfig}
              onChangeRecallConfig={updateRecallConfig}
              revealedCardIds={revealedExcerptIds}
              revealedBranchIds={revealedBranchIds}
              onToggleRevealCard={toggleRevealExcerpt}
              onToggleRevealBranch={toggleRevealBranch}
              onResetAllRecall={handleResetAllRecall}
              onOpenRecallHint={(t) => setRecallHintTarget(t)}
              onOpenFeynman={(t) => setFeynmanTarget(t)}
              onRateExcerptFsrs={onRateExcerptFsrs}
            />
            </div>
          </div>
        )}

        {/* Far-Right Slim Vertical Icon Rail (42px, collapsed by default; toggled via top-right PanelRight icon) */}
        {!cleanReadMode && rightRailOpen && (
        <nav
          className={`flex w-[42px] shrink-0 flex-col items-center gap-2 border-l py-2.5 ${railBg}`}
          aria-label="右侧研学工具条"
        >
          <button
            type="button"
            data-tip="PDF 问答"
            data-tip-pos="left"
            aria-label="PDF 问答 AI"
            onClick={() => toggleRightTab('chat')}
            className={`flex h-[34px] w-[34px] items-center justify-center rounded-[10px] transition-all ${
              rightStudioTab === 'chat'
                ? 'updf-ai-btn'
                : isDark
                  ? 'text-[#a1a1a6] hover:bg-white/[0.08] hover:text-white'
                  : 'text-[#555558] hover:bg-black/[0.06] hover:text-[#1c1c1e]'
            }`}
          >
            <BookOpen size={16} strokeWidth={1.8} />
          </button>
          <button
            type="button"
            data-tip="Gemini / NotebookLM"
            data-tip-pos="left"
            aria-label="内置浏览器 · Gemini 与 NotebookLM"
            onClick={() => toggleRightTab('browser')}
            className={`${railBtn} ${rightStudioTab === 'browser' ? railBtnActive : ''}`}
          >
            <Globe size={16} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            data-tip="脑图"
            data-tip-pos="left"
            aria-label="思维导图与大纲"
            onClick={() => toggleRightTab('outline')}
            className={`${railBtn} ${rightStudioTab === 'outline' ? railBtnActive : ''}`}
          >
            <Network size={16} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            data-tip="Markdown 笔记"
            data-tip-pos="left"
            aria-label="Markdown 随手笔记"
            onClick={() => toggleRightTab('mdnote')}
            className={`${railBtn} ${rightStudioTab === 'mdnote' ? railBtnActive : ''}`}
          >
            <FilePenLine size={16} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            data-tip="批注"
            data-tip-pos="left"
            aria-label={`批注与摘录 (${docExcerptCount})`}
            onClick={() => toggleRightTab('notes')}
            className={`${railBtn} ${rightStudioTab === 'notes' ? railBtnActive : ''}`}
          >
            <NotebookPen size={16} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            data-tip="闪卡"
            data-tip-pos="left"
            aria-label="闪卡快捷制卡"
            onClick={() => toggleRightTab('cards')}
            className={`${railBtn} ${rightStudioTab === 'cards' ? railBtnActive : ''}`}
          >
            <Layers size={16} strokeWidth={1.7} />
          </button>
        </nav>
        )}
      </div>

      {/* Drop overlay */}
      {dragOver && (
        <div
          className={`pointer-events-none absolute inset-0 z-40 flex items-center justify-center backdrop-blur-sm ${
            isDark ? 'bg-black/55' : 'bg-white/75'
          }`}
        >
          <div className="flex flex-col items-center gap-2 rounded-[16px] border border-dashed border-[#7463ff] px-8 py-6 text-[#7463ff]">
            <FileUp className="h-7 w-7" />
            <div className="text-[13px] font-medium">松开即可导入 PDF</div>
          </div>
        </div>
      )}

      {/* Multi-Angle Recall AI Progressive Hint Popover & Feynman Self-Test Modal */}
      <RecallHintPopover
        target={recallHintTarget}
        isDark={isDark}
        onClose={() => setRecallHintTarget(null)}
        onRevealTarget={
          recallHintTarget
            ? () => {
                if (recallHintTarget.kind === 'branch') {
                  toggleRevealBranch(recallHintTarget.excerpt.id);
                } else {
                  toggleRevealExcerpt(recallHintTarget.excerpt.id);
                }
              }
            : undefined
        }
        onLaunchFeynman={
          recallHintTarget
            ? () =>
                setFeynmanTarget({
                  excerpt: recallHintTarget.excerpt,
                  children: recallHintTarget.children,
                })
            : undefined
        }
      />

      <FeynmanTestModal
        target={feynmanTarget}
        isDark={isDark}
        onClose={() => setFeynmanTarget(null)}
        onNextRandom={launchRandomFeynman}
        onRateFsrs={onRateExcerptFsrs}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// TOC tree
// ---------------------------------------------------------------------------
function OutlineTree(props: {
  items: OutlineItem[];
  depth: number;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  onJump: (item: OutlineItem) => void;
  currentPage: number;
  isDark: boolean;
}) {
  const { items, depth, expanded, onToggle, onJump, currentPage, isDark } = props;
  return (
    <ul className="space-y-0.5">
      {items.map((item) => {
        const hasChildren = item.items.length > 0;
        const isOpen = expanded.has(item.id);
        const isCurrent = item.page === currentPage;
        return (
          <li key={item.id}>
            <div
              className={`group flex items-center gap-1 rounded-[8px] px-2 py-1.5 text-[12px] leading-snug transition-colors ${
                isCurrent
                  ? isDark
                    ? 'bg-white/[0.12] font-medium text-white'
                    : 'bg-black/[0.07] font-medium text-[#1d1d1f]'
                  : isDark
                    ? 'text-[#c7c7cc] hover:bg-white/[0.06]'
                    : 'text-[#3a3a3c] hover:bg-black/[0.04]'
              }`}
              style={{ paddingLeft: 8 + depth * 12 }}
            >
              <button
                type="button"
                onClick={() => (hasChildren ? onToggle(item.id) : onJump(item))}
                className="min-w-0 flex-1 truncate text-left"
                title={item.title}
              >
                {item.title}
              </button>
              {typeof item.page === 'number' && (
                <span className={`shrink-0 text-[10px] tabular-nums ${isDark ? 'text-slate-500' : 'text-neutral-400'}`}>
                  {item.page}
                </span>
              )}
              {hasChildren && (
                <button
                  type="button"
                  aria-label={isOpen ? '折叠' : '展开'}
                  onClick={() => onToggle(item.id)}
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded ${
                    isDark ? 'hover:bg-slate-700' : 'hover:bg-neutral-300/60'
                  }`}
                >
                  <ChevronRight
                    className={`h-3 w-3 transition-transform ${isOpen ? 'rotate-90' : ''}`}
                  />
                </button>
              )}
            </div>
            {hasChildren && isOpen && (
              <OutlineTree
                items={item.items}
                depth={depth + 1}
                expanded={expanded}
                onToggle={onToggle}
                onJump={onJump}
                currentPage={currentPage}
                isDark={isDark}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Empty / loading / error state
// ---------------------------------------------------------------------------
function EmptyState(props: {
  isDark: boolean;
  icon: 'doc' | 'loading' | 'error';
  title: string;
  hint?: string;
  action?: { label: string; onClick: () => void };
}) {
  const { isDark, icon, title, hint, action } = props;
  return (
    <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-3 px-6 text-center">
      {icon === 'loading' ? (
        <Loader2 className={`h-9 w-9 animate-spin ${isDark ? 'text-slate-500' : 'text-neutral-400'}`} />
      ) : icon === 'error' ? (
        <FileText className={`h-10 w-10 ${isDark ? 'text-red-400/80' : 'text-red-400'}`} />
      ) : (
        <FileText className={`h-10 w-10 ${isDark ? 'text-slate-600' : 'text-neutral-400'}`} />
      )}
      <div className={`text-[13px] font-medium ${isDark ? 'text-slate-300' : 'text-neutral-700'}`}>{title}</div>
      {hint && <div className={`max-w-sm text-[12px] ${isDark ? 'text-slate-500' : 'text-neutral-500'}`}>{hint}</div>}
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className={`mt-1 flex h-8 items-center gap-1.5 rounded-[4px] border px-3 text-[12px] font-medium transition-colors ${
            isDark
              ? 'border-[#444448] bg-[#2c2c2e] text-[#e5e5e7] hover:bg-[#3a3a3d]'
              : 'border-[#c8c8cc] bg-white text-[#1d1d1f] hover:bg-[#f5f5f5]'
          }`}
        >
          <FileUp className="h-3.5 w-3.5" />
          {action.label}
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
function normalizeInk(data: unknown): DocumentInkData {
  if (!data || typeof data !== 'object') return {};
  const out: DocumentInkData = {};
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (!Array.isArray(v)) continue;
    const strokes: InkStroke[] = [];
    for (const raw of v) {
      if (!raw || typeof raw !== 'object') continue;
      const s = raw as Partial<InkStroke>;
      if (!Array.isArray(s.points)) continue;
      const points = s.points
        .filter((p) => p && typeof p === 'object')
        .map((p) => ({
          x: Number(p.x) || 0,
          y: Number(p.y) || 0,
          p: typeof p.p === 'number' ? p.p : 0.5,
        }));
      if (points.length === 0) continue;
      strokes.push({
        id: typeof s.id === 'string' ? s.id : `s-${strokes.length}`,
        tool: s.tool === 'highlighter' ? 'highlighter' : 'pen',
        color: typeof s.color === 'string' ? s.color : '#1c1917',
        width: typeof s.width === 'number' && s.width > 0 ? s.width : 0.0038,
        opacity: typeof s.opacity === 'number' ? s.opacity : s.tool === 'highlighter' ? 0.34 : 1,
        points,
        createdAt: typeof s.createdAt === 'number' ? s.createdAt : Date.now(),
      });
    }
    if (strokes.length > 0) out[k] = strokes;
  }
  return out;
}
