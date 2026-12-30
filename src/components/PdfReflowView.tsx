import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  EyeOff,
  FileText,
  Highlighter,
  Languages,
  Layers,
  Lightbulb,
  Loader2,
  Minus,
  PenLine,
  PenTool,
  Plus,
  Type,
  Underline,
  Volume2,
  X,
} from 'lucide-react';
import {
  ZOTERO_COLORS,
  findColorPreset,
  type ActiveJumpTarget,
  type BacklinkAnchor,
  type Excerpt,
  type ReaderFilterMode,
  type RecallConfig,
  type TranslateLookupResult,
  type UiTheme,
} from '../../shared/types';
import { extractPdfPageReflow, type ReflowPageData } from '../utils/pdfReflow';
import { READ_FONT_STACKS, type ReadFontId, type UiPreferences } from '../utils/uiPreferences';
import { DEFAULT_RECALL_CONFIG, shouldOccludeExcerptInDoc } from '../utils/recallConfig';
import type { ReviewRating } from '../utils/sm2';
import LookupPopoverCard from './LookupPopoverCard';
import {
  isForeignLanguageText,
  loadAutoTranslatePref,
  speakSingleText,
} from '../utils/speechTts';

export interface PdfReflowViewProps {
  pdfDoc: PDFDocumentProxy;
  docId: string;
  docTitle: string;
  initialPage: number;
  initialScrollFraction: number;
  requestedPage: { page: number; nonce: number } | null;
  filter: ReaderFilterMode;
  onSelectFilter: (mode: ReaderFilterMode) => void;
  annotationStyle: 'highlight' | 'underline';
  theme: UiTheme;
  cleanReadMode: boolean;
  uiPrefs?: UiPreferences;
  onUpdateUiPrefs?: (patch: Partial<UiPreferences>) => void;
  excerpts: Excerpt[];
  selectedExcerptId: string | null;
  activeJumpTarget: ActiveJumpTarget | null;
  onProgressChange: (page: number, scrollFraction: number) => void;
  onSelectExcerpt: (excerptId: string) => void;
  onCreateExcerpt: (payload: {
    anchor: BacklinkAnchor;
    kind: 'crop' | 'text';
    text: string;
    title?: string;
    isTitleOnly?: boolean;
    comment?: string;
    color: string;
    style?: 'highlight' | 'underline';
    createCardImmediately?: boolean;
  }) => Promise<void>;
  onSaveVocabCard?: (
    result: TranslateLookupResult,
    anchor: { docId: string; docTitle: string; page: number }
  ) => Promise<void>;
  onExitReflow: () => void;
  recallMode?: boolean;
  recallColorFilter?: string | null;
  recallConfig?: RecallConfig;
  revealedExcerptIds?: Set<string>;
  activeRevealedExcerptId?: string | null;
  onToggleRevealExcerpt?: (excerptId: string) => void;
  onOpenRecallHint?: (excerpt: Excerpt) => void;
  onOpenFeynman?: (excerpt: Excerpt) => void;
  onRateExcerptFsrs?: (excerpt: Excerpt, rating: ReviewRating) => Promise<void>;
}

interface SelectionPopover {
  text: string;
  pageNumber: number;
  left: number;
  top: number;
}

const REFLOW_WIDTH_KEY = 'philosophique.pdfReflowWidth.v2';
const REFLOW_INDENT_KEY = 'philosophique.pdfReflowIndent.v1';

type ReflowWidthId = 'full' | 'wide' | 'normal' | 'narrow';

const WIDTH_MAP: Record<ReflowWidthId, { label: string; maxW: string }> = {
  full: { label: '满屏', maxW: 'none' },
  wide: { label: '宽版', maxW: '960px' },
  normal: { label: '适中', maxW: '760px' },
  narrow: { label: '窄版', maxW: '640px' },
};

const FONT_OPTIONS: Array<{ id: ReadFontId; label: string }> = [
  { id: 'serif', label: '宋体' },
  { id: 'sans', label: '黑体' },
  { id: 'kaiti', label: '楷体' },
  { id: 'fangsong', label: '仿宋' },
];

const LINE_HEIGHT_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 1.6, label: '紧凑' },
  { value: 1.85, label: '适中' },
  { value: 2.15, label: '宽松' },
];

function applyPageHighlights(
  container: HTMLElement,
  pageExcerpts: Excerpt[],
  selectedExcerptId: string | null,
  onClickExcerpt: (ex: Excerpt) => void,
  recallOpts: {
    enabled: boolean;
    config: RecallConfig;
    revealedIds?: Set<string>;
    isDarkPaper: boolean;
    onOpenHint?: (ex: Excerpt) => void;
  }
) {
  const existing = container.querySelectorAll('mark[data-sr-excerpt]');
  existing.forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  });

  if (pageExcerpts.length === 0) return;

  for (const ex of pageExcerpts) {
    const rawNeedle = (ex.text || '').replace(/\s+/g, ' ').trim();
    if (rawNeedle.length < 2) continue;
    const compactNeedle = rawNeedle.replace(/\s+/g, '');

    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    let cur = walker.nextNode();
    while (cur) {
      if (cur.nodeValue && cur.nodeValue.trim().length > 0) {
        nodes.push(cur as Text);
      }
      cur = walker.nextNode();
    }

    const snippet = rawNeedle.slice(0, 64);
    for (const textNode of nodes) {
      const val = textNode.nodeValue || '';
      let idx = val.indexOf(snippet);
      let matchLen = Math.min(rawNeedle.length, Math.max(0, val.length - idx));

      if (idx === -1 && compactNeedle.length >= 2) {
        const probe = compactNeedle.slice(0, Math.min(20, compactNeedle.length));
        const valCompact = val.replace(/\s+/g, '');
        if (valCompact.includes(probe)) {
          // Map compact match start back into original string
          let ci = 0;
          const targetStart = valCompact.indexOf(probe);
          let origStart = 0;
          for (let i = 0; i < val.length; i++) {
            if (!/\s/.test(val[i])) {
              if (ci === targetStart) {
                origStart = i;
                break;
              }
              ci += 1;
            }
          }
          let origEnd = origStart;
          let matchedChars = 0;
          while (origEnd < val.length && matchedChars < compactNeedle.length) {
            if (!/\s/.test(val[origEnd])) matchedChars += 1;
            origEnd += 1;
          }
          idx = origStart;
          matchLen = Math.max(1, origEnd - origStart);
        }
      }

      if (idx === -1 || matchLen <= 0) continue;
      const range = document.createRange();
      range.setStart(textNode, idx);
      range.setEnd(textNode, Math.min(val.length, idx + matchLen));

      const mark = document.createElement('mark');
      mark.dataset.srExcerpt = ex.id;
      const isSel = ex.id === selectedExcerptId;
      const preset = findColorPreset(ex.color);
      const matchesRecall = Boolean(
        recallOpts.enabled && shouldOccludeExcerptInDoc(ex, recallOpts.config)
      );
      const isRevealed = Boolean(recallOpts.revealedIds?.has(ex.id));

      mark.style.cursor = 'pointer';
      mark.style.borderRadius = '3px';
      if (matchesRecall && !isRevealed) {
        mark.className = 'recall-reflow-hidden';
        mark.style.backgroundColor = recallOpts.isDarkPaper
          ? `color-mix(in srgb, ${preset.hex} 34%, #2d2d34)`
          : `color-mix(in srgb, ${preset.hex} 36%, #e5e5ea)`;
        mark.style.boxShadow = `inset 0 0 0 1px color-mix(in srgb, ${preset.hex} 55%, transparent)`;
        if (recallOpts.config.aiHintEnabled && recallOpts.onOpenHint) {
          mark.addEventListener('contextmenu', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            recallOpts.onOpenHint?.(ex);
          });
        }
      } else {
        mark.style.color = 'inherit';
        if (ex.style === 'underline') {
          mark.style.backgroundColor = 'transparent';
          mark.style.borderBottom = `${isSel ? '2.2px' : '1.8px'} solid color-mix(in srgb, ${preset.hex} ${isSel ? '68%' : '50%'}, transparent)`;
          mark.style.paddingBottom = '1px';
        } else {
          mark.style.backgroundColor = `color-mix(in srgb, ${preset.hex} ${isSel ? '28%' : '18%'}, transparent)`;
        }
        if (matchesRecall) {
          mark.style.borderBottom = `1.5px dashed color-mix(in srgb, ${preset.hex} 65%, transparent)`;
        }
      }
      mark.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onClickExcerpt(ex);
      });

      try {
        range.surroundContents(mark);
      } catch {
        // Ignore cross-element boundary edge case
      }
      break;
    }
  }
}

function PdfReflowPageBlock({
  data,
  pageExcerpts,
  selectedExcerptId,
  onClickExcerpt,
  recallOpts,
  firstLineIndent,
  totalPages,
  isDarkPaper,
  onExitReflow,
}: {
  data: ReflowPageData;
  pageExcerpts: Excerpt[];
  selectedExcerptId: string | null;
  onClickExcerpt: (ex: Excerpt) => void;
  recallOpts: {
    enabled: boolean;
    config: RecallConfig;
    revealedIds?: Set<string>;
    isDarkPaper: boolean;
    onOpenHint?: (ex: Excerpt) => void;
  };
  firstLineIndent: boolean;
  totalPages: number;
  isDarkPaper: boolean;
  onExitReflow: () => void;
}) {
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el || data.isScanned) return;
    applyPageHighlights(el, pageExcerpts, selectedExcerptId, onClickExcerpt, recallOpts);
  }, [data, pageExcerpts, selectedExcerptId, onClickExcerpt, recallOpts]);

  const pct = totalPages > 0 ? ((data.pageNumber / totalPages) * 100).toFixed(1) : '0';

  return (
    <section
      data-reflow-page={data.pageNumber}
      className="scroll-mt-14 pt-2"
    >
      {/* Subtle Page Marker Divider */}
      <div className="mb-5 flex items-center gap-2.5 text-[10.5px] tabular-nums opacity-45">
        <span className="h-px flex-1 bg-current opacity-20" />
        <span className="shrink-0 font-medium">
          P.{data.pageNumber} · {pct}%
        </span>
        <span className="h-px flex-1 bg-current opacity-20" />
      </div>

      {data.isScanned ? (
        <div
          className={`my-4 flex flex-col items-center justify-center gap-2 rounded-[12px] border border-dashed px-5 py-7 text-center text-[12.5px] ${
            isDarkPaper
              ? 'border-white/15 bg-white/[0.03] text-[#a1a1a8]'
              : 'border-black/12 bg-black/[0.025] text-[#6e6e73]'
          }`}
        >
          <FileText size={18} className="opacity-60" />
          <div>第 {data.pageNumber} 页为扫描图像页，暂无内嵌可重排文字</div>
          <button
            type="button"
            onClick={onExitReflow}
            className="mt-1 rounded-full bg-[var(--sr-accent)]/15 px-3 py-1 text-[11.5px] font-medium text-[var(--sr-accent)] hover:bg-[var(--sr-accent)]/25"
          >
            切回原版查看此页
          </button>
        </div>
      ) : (
        <div ref={bodyRef} className="space-y-3.5">
          {data.blocks.map((block, i) => {
            if (block.kind === 'h2') {
              return (
                <h2
                  key={i}
                  className="pt-4 pb-1 text-[1.28em] font-bold leading-snug tracking-tight"
                >
                  {block.text}
                </h2>
              );
            }
            if (block.kind === 'h3') {
              return (
                <h3
                  key={i}
                  className="pt-3 pb-0.5 text-[1.12em] font-semibold leading-snug"
                >
                  {block.text}
                </h3>
              );
            }
            if (block.kind === 'li') {
              return (
                <p
                  key={i}
                  className="pl-4 text-justify leading-[inherit]"
                >
                  {block.text}
                </p>
              );
            }
            return (
              <p
                key={i}
                className="text-justify leading-[inherit]"
                style={firstLineIndent ? { textIndent: '2em' } : undefined}
              >
                {block.text}
              </p>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default function PdfReflowView({
  pdfDoc,
  docId,
  docTitle,
  initialPage,
  initialScrollFraction,
  requestedPage,
  filter,
  onSelectFilter,
  annotationStyle,
  theme,
  cleanReadMode,
  uiPrefs,
  onUpdateUiPrefs,
  excerpts,
  selectedExcerptId,
  activeJumpTarget,
  onProgressChange,
  onSelectExcerpt,
  onCreateExcerpt,
  onSaveVocabCard,
  onExitReflow,
  recallMode = false,
  recallColorFilter = null,
  recallConfig,
  revealedExcerptIds,
  activeRevealedExcerptId = null,
  onToggleRevealExcerpt,
  onOpenRecallHint,
  onOpenFeynman,
  onRateExcerptFsrs,
}: PdfReflowViewProps) {
  const isDark = theme === 'dark';
  const totalPages = pdfDoc.numPages;

  // Typography state (synced to global uiPrefs + localStorage for width/indent)
  const [aaOpen, setAaOpen] = useState(false);
  const [localFontSize, setLocalFontSize] = useState<number>(uiPrefs?.readFontSize ?? 18);
  const [localLineHeight, setLocalLineHeight] = useState<number>(uiPrefs?.readLineHeight ?? 1.85);
  const [localFont, setLocalFont] = useState<ReadFontId>(uiPrefs?.readFont ?? 'serif');
  const [widthId, setWidthId] = useState<ReflowWidthId>(() => {
    try {
      const v = localStorage.getItem(REFLOW_WIDTH_KEY);
      if (v === 'full' || v === 'narrow' || v === 'normal' || v === 'wide') return v;
    } catch {
      // ignore
    }
    return 'full';
  });
  const [firstLineIndent, setFirstLineIndent] = useState<boolean>(() => {
    try {
      const v = localStorage.getItem(REFLOW_INDENT_KEY);
      if (v === '0') return false;
    } catch {
      // ignore
    }
    return true;
  });

  useEffect(() => {
    if (!uiPrefs) return;
    setLocalFontSize(uiPrefs.readFontSize);
    setLocalLineHeight(uiPrefs.readLineHeight);
    setLocalFont(uiPrefs.readFont);
  }, [uiPrefs?.readFontSize, uiPrefs?.readLineHeight, uiPrefs?.readFont]);

  const setFontSize = (next: number) => {
    const clamped = Math.min(30, Math.max(13, Math.round(next)));
    setLocalFontSize(clamped);
    onUpdateUiPrefs?.({ readFontSize: clamped });
  };

  const setLineHeight = (next: number) => {
    setLocalLineHeight(next);
    onUpdateUiPrefs?.({ readLineHeight: next });
  };

  const setReadFont = (next: ReadFontId) => {
    setLocalFont(next);
    onUpdateUiPrefs?.({ readFont: next });
  };

  const updateWidth = (next: ReflowWidthId) => {
    setWidthId(next);
    try {
      localStorage.setItem(REFLOW_WIDTH_KEY, next);
    } catch {
      // ignore
    }
  };

  const toggleIndent = () => {
    setFirstLineIndent((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(REFLOW_INDENT_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  // Sliding lazy page window centered around active reading page
  const clampedInit = Math.min(totalPages, Math.max(1, initialPage || 1));
  const [rangeStart, setRangeStart] = useState(() => Math.max(1, clampedInit - 1));
  const [rangeEnd, setRangeEnd] = useState(() => Math.min(totalPages, clampedInit + 4));
  const [pageMap, setPageMap] = useState<Map<number, ReflowPageData>>(() => new Map());
  const [activePage, setActivePage] = useState<number>(clampedInit);
  const [overallPct, setOverallPct] = useState<number>(() =>
    totalPages > 0 ? Math.round((clampedInit / totalPages) * 1000) / 10 : 0
  );
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const cacheRef = useRef<Map<number, ReflowPageData>>(new Map());
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const articleRef = useRef<HTMLElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const pendingScrollRef = useRef<{ page: number; frac: number } | null>({
    page: clampedInit,
    frac: Math.min(1, Math.max(0, initialScrollFraction || 0)),
  });
  const activePageRef = useRef<number>(clampedInit);
  const activeFracRef = useRef<number>(Math.min(1, Math.max(0, initialScrollFraction || 0)));
  const lastSavedRef = useRef<{ page: number; frac: number } | null>(null);
  const lastJumpNonceRef = useRef<number>(-1);
  const lastReqNonceRef = useRef<number>(-1);

  // Reset cache when switching documents
  useEffect(() => {
    cacheRef.current = new Map();
    setPageMap(new Map());
    setLoadingInitial(true);
    const p = Math.min(totalPages, Math.max(1, initialPage || 1));
    setRangeStart(Math.max(1, p - 1));
    setRangeEnd(Math.min(totalPages, p + 4));
    setActivePage(p);
    activePageRef.current = p;
    pendingScrollRef.current = {
      page: p,
      frac: Math.min(1, Math.max(0, initialScrollFraction || 0)),
    };
  }, [docId, pdfDoc]);

  // Extract pages inside [rangeStart, rangeEnd] lazily
  useEffect(() => {
    let cancelled = false;
    const needed: number[] = [];
    for (let p = rangeStart; p <= rangeEnd; p++) {
      if (!cacheRef.current.has(p)) needed.push(p);
    }
    if (needed.length === 0) {
      setLoadingInitial(false);
      setLoadingMore(false);
      return;
    }

    if (cacheRef.current.size === 0) setLoadingInitial(true);
    else setLoadingMore(true);

    const run = async () => {
      for (const p of needed) {
        if (cancelled) return;
        try {
          const data = await extractPdfPageReflow(pdfDoc, p);
          cacheRef.current.set(p, data);
          if (!cancelled) {
            setPageMap(new Map(cacheRef.current));
            if (p === pendingScrollRef.current?.page) {
              setLoadingInitial(false);
            }
          }
        } catch {
          cacheRef.current.set(p, {
            pageNumber: p,
            blocks: [],
            isScanned: true,
            charCount: 0,
          });
          if (!cancelled) setPageMap(new Map(cacheRef.current));
        }
      }
      if (!cancelled) {
        setLoadingInitial(false);
        setLoadingMore(false);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, rangeStart, rangeEnd]);

  // Restore exact target page & scroll fraction after target page renders
  useEffect(() => {
    const target = pendingScrollRef.current;
    if (!target) return;
    if (!pageMap.has(target.page)) return;
    const scroller = scrollerRef.current;
    if (!scroller) return;

    const raf = window.requestAnimationFrame(() => {
      const sec = scroller.querySelector(`[data-reflow-page="${target.page}"]`) as HTMLElement | null;
      if (!sec) return;
      const top = Math.max(0, sec.offsetTop + target.frac * sec.offsetHeight - 28);
      scroller.scrollTop = top;
      pendingScrollRef.current = null;
      activePageRef.current = target.page;
      activeFracRef.current = target.frac;
      setActivePage(target.page);
      setOverallPct(
        totalPages > 0 ? Math.min(100, Math.round(((target.page - 1 + target.frac) / totalPages) * 1000) / 10) : 0
      );
    });
    return () => window.cancelAnimationFrame(raf);
  }, [pageMap, totalPages]);

  const jumpToPdfPage = useCallback(
    (targetPage: number, frac = 0) => {
      const p = Math.min(totalPages, Math.max(1, Math.trunc(targetPage)));
      activePageRef.current = p;
      activeFracRef.current = frac;
      setActivePage(p);

      const scroller = scrollerRef.current;
      const existingSec = scroller?.querySelector(`[data-reflow-page="${p}"]`) as HTMLElement | null;
      if (existingSec && scroller && pageMap.has(p)) {
        const top = Math.max(0, existingSec.offsetTop + frac * existingSec.offsetHeight - 28);
        scroller.scrollTo({ top, behavior: 'smooth' });
        pendingScrollRef.current = null;
        return;
      }

      pendingScrollRef.current = { page: p, frac };
      if (p < rangeStart || p > rangeEnd) {
        setRangeStart(Math.max(1, p - 1));
        setRangeEnd(Math.min(totalPages, p + 4));
      } else {
        setRangeStart((prev) => Math.min(prev, Math.max(1, p - 1)));
        setRangeEnd((prev) => Math.max(prev, Math.min(totalPages, p + 4)));
      }
    },
    [totalPages, pageMap, rangeStart, rangeEnd]
  );

  // Handle external TOC / page-input jumps
  useEffect(() => {
    if (!requestedPage || requestedPage.nonce === lastReqNonceRef.current) return;
    lastReqNonceRef.current = requestedPage.nonce;
    jumpToPdfPage(requestedPage.page, 0);
  }, [requestedPage, jumpToPdfPage]);

  // Handle backlink jumps from Mindmap / Cards
  useEffect(() => {
    if (!activeJumpTarget || activeJumpTarget.nonce === lastJumpNonceRef.current) return;
    if (activeJumpTarget.docId !== docId) return;
    lastJumpNonceRef.current = activeJumpTarget.nonce;
    jumpToPdfPage(activeJumpTarget.page || 1, 0);
  }, [activeJumpTarget, docId, jumpToPdfPage]);

  // Compute exact visible page + fraction inside scroller
  const computeProgress = useCallback((): { page: number; frac: number } | null => {
    const scroller = scrollerRef.current;
    if (!scroller) return null;
    const sections = scroller.querySelectorAll<HTMLElement>('[data-reflow-page]');
    if (sections.length === 0) return null;

    const probeY = scroller.scrollTop + Math.min(90, scroller.clientHeight * 0.22);
    let chosen: HTMLElement = sections[0];
    for (const sec of sections) {
      if (sec.offsetTop <= probeY) chosen = sec;
      else break;
    }
    const pageNum = Number(chosen.dataset.reflowPage) || activePageRef.current;
    const h = Math.max(1, chosen.offsetHeight);
    const frac = Math.min(1, Math.max(0, Math.round(((probeY - chosen.offsetTop) / h) * 1000) / 1000));
    return { page: pageNum, frac };
  }, []);

  const flushProgress = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (pendingScrollRef.current) return;
    const prog = computeProgress();
    if (!prog) return;
    const prev = lastSavedRef.current;
    if (prev && prev.page === prog.page && Math.abs(prev.frac - prog.frac) < 0.015) return;
    lastSavedRef.current = prog;
    activePageRef.current = prog.page;
    activeFracRef.current = prog.frac;
    setActivePage(prog.page);
    setOverallPct(
      totalPages > 0 ? Math.min(100, Math.round(((prog.page - 1 + prog.frac) / totalPages) * 1000) / 10) : 0
    );
    onProgressChange(prog.page, prog.frac);
  }, [computeProgress, onProgressChange, totalPages]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      flushProgress();
    };
  }, [flushProgress]);

  const handleScroll = () => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    // Auto-extend sliding window smoothly as reader approaches bottom
    const distToBottom = scroller.scrollHeight - (scroller.scrollTop + scroller.clientHeight);
    if (distToBottom < 900 && rangeEnd < totalPages && !loadingMore) {
      setRangeEnd((prev) => Math.min(totalPages, prev + 4));
    }

    const prog = computeProgress();
    if (prog && !pendingScrollRef.current) {
      activePageRef.current = prog.page;
      activeFracRef.current = prog.frac;
      setActivePage(prog.page);
      setOverallPct(
        totalPages > 0 ? Math.min(100, Math.round(((prog.page - 1 + prog.frac) / totalPages) * 1000) / 10) : 0
      );
    }

    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      flushProgress();
    }, 450);
  };

  // Text selection popover state
  const [popover, setPopover] = useState<SelectionPopover | null>(null);
  const [pickedColor, setPickedColor] = useState<string>(ZOTERO_COLORS[0].hex);
  const [pickedStyle, setPickedStyle] = useState<'highlight' | 'underline'>(annotationStyle);
  const [asTitle, setAsTitle] = useState(false);
  const [expandNote, setExpandNote] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [commentDraft, setCommentDraft] = useState('');
  const [showLookup, setShowLookup] = useState(false);
  const [copiedSel, setCopiedSel] = useState(false);

  const inspectSelection = useCallback(() => {
    const sel = window.getSelection();
    const article = articleRef.current;
    const scroller = scrollerRef.current;
    if (!sel || sel.isCollapsed || !article || !scroller || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (!article.contains(range.commonAncestorContainer)) return;
    const text = sel.toString().replace(/\s+/g, ' ').trim();
    if (!text) return;

    const anchorNode =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as Element)
        : range.startContainer.parentElement;
    const pageSec = anchorNode?.closest?.('[data-reflow-page]') as HTMLElement | null;
    const pageNumber = Number(pageSec?.dataset.reflowPage) || activePageRef.current || 1;

    const rect = range.getBoundingClientRect();
    const sRect = scroller.getBoundingClientRect();
    const left = Math.min(
      Math.max(168, rect.left - sRect.left + rect.width / 2),
      Math.max(168, sRect.width - 168)
    );
    const top = Math.max(60, rect.top - sRect.top + scroller.scrollTop - 10);

    setAsTitle(false);
    setExpandNote(false);
    setTitleDraft('');
    setCommentDraft('');
    setPickedStyle(annotationStyle);
    setShowLookup(loadAutoTranslatePref() && isForeignLanguageText(text));
    setPopover({ text, pageNumber, left, top });
  }, [annotationStyle]);

  useEffect(() => {
    let timer: number | null = null;
    const onSelectionChange = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        inspectSelection();
      }, 170);
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('selectionchange', onSelectionChange);
    };
  }, [inspectSelection]);

  const commitExcerpt = async (colorHex: string, createCard = false) => {
    if (!popover) return;
    const { text, pageNumber } = popover;
    setPopover(null);
    window.getSelection()?.removeAllRanges();
    await onCreateExcerpt({
      anchor: { docId, docTitle, page: pageNumber },
      kind: 'text',
      text,
      color: colorHex,
      style: pickedStyle,
      title: asTitle ? text : titleDraft.trim() || undefined,
      isTitleOnly: asTitle || undefined,
      comment: commentDraft.trim() || undefined,
      createCardImmediately: createCard,
    });
  };

  // Group excerpts for current document by page
  const excerptsByPage = useMemo(() => {
    const map = new Map<number, Excerpt[]>();
    for (const ex of excerpts) {
      if (ex.anchor.docId !== docId) continue;
      if (ex.kind === 'crop') continue;
      if (recallMode && recallColorFilter && ex.color.toLowerCase() !== recallColorFilter.toLowerCase()) {
        continue;
      }
      const p = ex.anchor.page || 1;
      const list = map.get(p) ?? [];
      list.push(ex);
      map.set(p, list);
    }
    return map;
  }, [excerpts, docId, recallMode, recallColorFilter]);

  const effectiveRecallConfig = recallConfig ?? DEFAULT_RECALL_CONFIG;
  const isDarkPaper = filter === 'dark' || (filter !== 'warm' && filter !== 'normal' && isDark);
  const paperStyle =
    filter === 'warm'
      ? 'bg-[#f6efe2] text-[#2b261e] border-[#e6dcc8]'
      : isDarkPaper
        ? 'bg-[#1b1b1f] text-[#e6e6eb] border-white/[0.07]'
        : 'bg-white text-[#1f1f23] border-black/[0.06]';

  const recallOpts = useMemo(
    () => ({
      enabled: recallMode,
      config: effectiveRecallConfig,
      revealedIds: revealedExcerptIds,
      isDarkPaper,
      onOpenHint: onOpenRecallHint,
    }),
    [recallMode, effectiveRecallConfig, revealedExcerptIds, isDarkPaper, onOpenRecallHint]
  );

  const handleClickExcerpt = useCallback(
    (ex: Excerpt) => {
      if (recallMode && shouldOccludeExcerptInDoc(ex, effectiveRecallConfig) && onToggleRevealExcerpt) {
        onToggleRevealExcerpt(ex.id);
        return;
      }
      onSelectExcerpt(ex.id);
    },
    [recallMode, effectiveRecallConfig, onToggleRevealExcerpt, onSelectExcerpt]
  );

  const visiblePages = useMemo(() => {
    const arr: ReflowPageData[] = [];
    for (let p = rangeStart; p <= rangeEnd; p++) {
      const d = pageMap.get(p);
      if (d) arr.push(d);
    }
    return arr;
  }, [rangeStart, rangeEnd, pageMap]);

  const activePreset = findColorPreset(pickedColor);
  const activeRevEx = activeRevealedExcerptId
    ? excerpts.find((e) => e.id === activeRevealedExcerptId) ?? null
    : null;

  const paperBgOnly =
    filter === 'warm'
      ? 'bg-[#f6efe2] text-[#2b261e]'
      : isDarkPaper
        ? 'bg-[#1b1b1f] text-[#e6e6eb]'
        : 'bg-white text-[#1f1f23]';

  return (
    <div
      ref={scrollerRef}
      data-reflow-reader
      onScroll={handleScroll}
      onMouseDown={(e) => {
        if ((e.target as Element).closest('[data-reflow-bar],[data-aa-panel]')) return;
        setPopover(null);
        setAaOpen(false);
      }}
      onMouseUp={() => window.setTimeout(inspectSelection, 10)}
      className={`relative h-full min-h-0 flex-1 overflow-y-auto pb-24 transition-colors ${paperBgOnly}`}
    >
      {/* Subtle flush top reading progress hairline */}
      <div className="pointer-events-none sticky top-0 z-20 h-[2.5px] w-full overflow-hidden bg-black/[0.05] dark:bg-white/[0.06]">
        <div
          className="h-full bg-[var(--sr-accent)] transition-all duration-200"
          style={{ width: `${Math.min(100, Math.max(0, overallPct))}%` }}
        />
      </div>

      {/* Full-Viewport Seamless WeRead / EPUB Editorial Sheet */}
      <div
        className={`mx-auto w-full px-5 py-6 transition-all sm:px-10 lg:px-14 ${paperStyle.replace(/\bborder\b/, '').replace(/\brounded-\[.*?\]/, '')}`}
        style={widthId === 'full' ? undefined : { maxWidth: WIDTH_MAP[widthId].maxW }}
      >
        {/* Top Book Header + Aa Typography Controls */}
        <div className="relative mb-4 flex items-center justify-between gap-2 border-b border-current/10 pb-3 text-[11.5px]">
          <div className="flex min-w-0 items-center gap-2 opacity-70">
            <span className="shrink-0 rounded-full bg-[var(--sr-accent)]/14 px-2 py-0.5 text-[10px] font-semibold text-[var(--sr-accent)]">
              流式重排
            </span>
            <span className="truncate font-medium">{docTitle}</span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <span className="hidden tabular-nums opacity-60 sm:inline">
              P.{activePage}/{totalPages} · {overallPct.toFixed(1)}%
            </span>
            <button
              type="button"
              data-aa-panel
              onClick={() => setAaOpen((v) => !v)}
              className={`inline-flex h-[26px] items-center gap-1 rounded-full border px-2.5 text-[11.5px] font-semibold transition-colors ${
                aaOpen
                  ? 'updf-ai-btn border-transparent'
                  : isDarkPaper
                    ? 'border-white/15 bg-white/[0.06] hover:bg-white/[0.12]'
                    : 'border-black/10 bg-black/[0.04] hover:bg-black/[0.08]'
              }`}
              title="排版设置（字号 / 字体 / 行距 / 主题）"
            >
              <Type size={12.5} />
              <span>Aa</span>
            </button>
            {!cleanReadMode && (
              <button
                type="button"
                onClick={onExitReflow}
                className={`inline-flex h-[26px] items-center rounded-full border px-2.5 text-[11px] font-medium transition-colors ${
                  isDarkPaper
                    ? 'border-white/15 bg-white/[0.06] hover:bg-white/[0.12]'
                    : 'border-black/10 bg-black/[0.04] hover:bg-black/[0.08]'
                }`}
              >
                原版
              </button>
            )}
          </div>

          {/* WeRead-style Aa Typography Popover */}
          {aaOpen && (
            <div
              data-aa-panel
              onMouseDown={(e) => e.stopPropagation()}
              className={`absolute right-0 top-[38px] z-30 w-[290px] max-w-[calc(100vw-48px)] space-y-3 rounded-[16px] border p-4 text-[12px] shadow-2xl ${
                isDark
                  ? 'updf-glass-sheet-dark border-white/12 text-[#ececf0]'
                  : 'updf-glass-sheet-light border-black/10 text-[#1c1c1e]'
              }`}
            >
              {/* Font Size A- / Slider / A+ */}
              <div>
                <div className="mb-1.5 flex items-center justify-between text-[11px] opacity-70">
                  <span>字号大小</span>
                  <span className="font-semibold tabular-nums">{localFontSize} px</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFontSize(localFontSize - 1)}
                    className={`flex h-7 w-9 shrink-0 items-center justify-center rounded-[8px] border text-[12px] font-medium ${
                      isDark ? 'border-white/12 bg-white/[0.07] hover:bg-white/[0.14]' : 'border-black/10 bg-black/[0.04] hover:bg-black/[0.09]'
                    }`}
                  >
                    <Minus size={13} />
                  </button>
                  <input
                    type="range"
                    min={13}
                    max={30}
                    step={1}
                    value={localFontSize}
                    onChange={(e) => setFontSize(Number(e.target.value))}
                    className="h-1.5 flex-1 cursor-pointer accent-[var(--sr-accent)]"
                  />
                  <button
                    type="button"
                    onClick={() => setFontSize(localFontSize + 1)}
                    className={`flex h-7 w-9 shrink-0 items-center justify-center rounded-[8px] border text-[12px] font-medium ${
                      isDark ? 'border-white/12 bg-white/[0.07] hover:bg-white/[0.14]' : 'border-black/10 bg-black/[0.04] hover:bg-black/[0.09]'
                    }`}
                  >
                    <Plus size={13} />
                  </button>
                </div>
              </div>

              {/* Font Family */}
              <div>
                <div className="mb-1.5 text-[11px] opacity-70">字体</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {FONT_OPTIONS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setReadFont(f.id)}
                      className={`h-7 rounded-[8px] border text-[11.5px] font-medium transition-colors ${
                        localFont === f.id
                          ? 'updf-ai-btn border-transparent'
                          : isDark
                            ? 'border-white/10 bg-white/[0.05] hover:bg-white/[0.1]'
                            : 'border-black/10 bg-black/[0.03] hover:bg-black/[0.07]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Line Height */}
              <div>
                <div className="mb-1.5 text-[11px] opacity-70">行距</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {LINE_HEIGHT_OPTIONS.map((lh) => {
                    const active = Math.abs(localLineHeight - lh.value) < 0.08;
                    return (
                      <button
                        key={lh.value}
                        type="button"
                        onClick={() => setLineHeight(lh.value)}
                        className={`h-7 rounded-[8px] border text-[11.5px] font-medium transition-colors ${
                          active
                            ? 'updf-ai-btn border-transparent'
                            : isDark
                              ? 'border-white/10 bg-white/[0.05] hover:bg-white/[0.1]'
                              : 'border-black/10 bg-black/[0.03] hover:bg-black/[0.07]'
                        }`}
                      >
                        {lh.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Paper Theme */}
              <div>
                <div className="mb-1.5 text-[11px] opacity-70">纸张色调</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'normal' as ReaderFilterMode, label: '宣白', swatch: '#ffffff' },
                      { id: 'warm' as ReaderFilterMode, label: '暖纸', swatch: '#f6efe2' },
                      { id: 'dark' as ReaderFilterMode, label: '夜间', swatch: '#1b1b1f' },
                    ]
                  ).map((t) => {
                    const active = filter === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => onSelectFilter(t.id)}
                        className={`flex h-7 items-center justify-center gap-1.5 rounded-[8px] border text-[11.5px] font-medium transition-colors ${
                          active
                            ? 'border-[var(--sr-accent)] ring-1 ring-[var(--sr-accent)]/50'
                            : isDark
                              ? 'border-white/10 bg-white/[0.05]'
                              : 'border-black/10 bg-black/[0.03]'
                        }`}
                      >
                        <span
                          className="h-3 w-3 rounded-full border border-black/20"
                          style={{ backgroundColor: t.swatch }}
                        />
                        <span>{t.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Width & First-line Indent */}
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="flex items-center gap-1">
                  {(['full', 'wide', 'normal', 'narrow'] as ReflowWidthId[]).map((wid) => (
                    <button
                      key={wid}
                      type="button"
                      onClick={() => updateWidth(wid)}
                      className={`h-6 rounded-[7px] border px-2 text-[11px] font-medium ${
                        widthId === wid
                          ? 'updf-ai-btn border-transparent'
                          : isDark
                            ? 'border-white/10 bg-white/[0.05]'
                            : 'border-black/10 bg-black/[0.03]'
                      }`}
                    >
                      {WIDTH_MAP[wid].label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={toggleIndent}
                  className={`h-6 rounded-[7px] border px-2 text-[11px] font-medium ${
                    firstLineIndent
                      ? 'border-[var(--sr-accent)]/50 bg-[var(--sr-accent)]/12 text-[var(--sr-accent)]'
                      : isDark
                        ? 'border-white/10 bg-white/[0.05] opacity-70'
                        : 'border-black/10 bg-black/[0.03] opacity-70'
                  }`}
                >
                  首行缩进
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Floating Quick FSRS & Feynman Bar for revealed Recall excerpt */}
        {recallMode && activeRevEx && (
          <div
            className={`sticky top-3 z-20 mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border px-3 py-2 text-[11.5px] shadow-md ${
              isDark
                ? 'updf-glass-sheet-dark border-white/12 text-[#ececf0]'
                : 'updf-glass-sheet-light border-black/10 text-[#1c1c1e]'
            }`}
          >
            <span className="truncate font-medium opacity-80">
              已揭开：「{(activeRevEx.title || activeRevEx.text).slice(0, 26)}…」
            </span>
            <div className="flex flex-wrap items-center gap-1">
              {onRateExcerptFsrs &&
                ([
                  { r: 1 as ReviewRating, label: '重来', cls: 'text-rose-500 hover:bg-rose-500/15' },
                  { r: 2 as ReviewRating, label: '模糊', cls: 'text-amber-500 hover:bg-amber-500/15' },
                  { r: 3 as ReviewRating, label: '记住', cls: 'text-emerald-500 hover:bg-emerald-500/15' },
                  { r: 4 as ReviewRating, label: '秒懂', cls: 'text-sky-500 hover:bg-sky-500/15' },
                ]).map((b) => (
                  <button
                    key={b.r}
                    type="button"
                    onClick={() => void onRateExcerptFsrs(activeRevEx, b.r)}
                    className={`rounded-full px-2 py-0.5 font-medium ${b.cls}`}
                  >
                    {b.label}
                  </button>
                ))}
              {effectiveRecallConfig.aiHintEnabled && onOpenRecallHint && (
                <button
                  type="button"
                  onClick={() => onOpenRecallHint(activeRevEx)}
                  className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 font-medium text-amber-500 hover:bg-amber-500/15"
                >
                  <Lightbulb size={11} />
                  <span>提示</span>
                </button>
              )}
              {onOpenFeynman && (
                <button
                  type="button"
                  onClick={() => onOpenFeynman(activeRevEx)}
                  className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 font-medium text-[#7463ff] hover:bg-[#7463ff]/15"
                >
                  <PenTool size={11} />
                  <span>费曼抽考</span>
                </button>
              )}
              {onToggleRevealExcerpt && (
                <button
                  type="button"
                  onClick={() => onToggleRevealExcerpt(activeRevEx.id)}
                  className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 opacity-70 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
                >
                  <EyeOff size={11} />
                  <span>盖回</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Load Earlier Pages Button */}
        {rangeStart > 1 && (
          <div className="mb-4 flex justify-center">
            <button
              type="button"
              onClick={() => {
                const nextStart = Math.max(1, rangeStart - 3);
                pendingScrollRef.current = { page: rangeStart, frac: 0 };
                setRangeStart(nextStart);
              }}
              className={`inline-flex items-center gap-1 rounded-full border px-3.5 py-1 text-[11.5px] font-medium transition-colors ${
                isDarkPaper
                  ? 'border-white/12 bg-white/[0.05] hover:bg-white/[0.1]'
                  : 'border-black/10 bg-black/[0.03] hover:bg-black/[0.07]'
              }`}
            >
              <ChevronLeft size={13} />
              <span>加载前几页（当前从 P.{rangeStart} 起）</span>
            </button>
          </div>
        )}

        {/* Semantic Reflowed Prose */}
        {loadingInitial && visiblePages.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-24 text-[13px] opacity-65">
            <Loader2 size={16} className="animate-spin" />
            <span>正在提取并重排第 {activePage} 页…</span>
          </div>
        ) : (
          <article
            ref={articleRef}
            className="select-text space-y-6"
            style={{
              fontFamily: READ_FONT_STACKS[localFont].stack,
              fontSize: `${localFontSize}px`,
              lineHeight: localLineHeight,
            }}
          >
            {visiblePages.map((data) => (
              <PdfReflowPageBlock
                key={`${docId}-${data.pageNumber}`}
                data={data}
                pageExcerpts={excerptsByPage.get(data.pageNumber) ?? []}
                selectedExcerptId={selectedExcerptId}
                onClickExcerpt={handleClickExcerpt}
                recallOpts={recallOpts}
                firstLineIndent={firstLineIndent}
                totalPages={totalPages}
                isDarkPaper={isDarkPaper}
                onExitReflow={onExitReflow}
              />
            ))}
          </article>
        )}

        {/* Bottom Progress & Load More */}
        <div className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-current/10 pt-5 text-[12px]">
          <button
            type="button"
            disabled={activePage <= 1}
            onClick={() => jumpToPdfPage(Math.max(1, activePage - 1), 0)}
            className="inline-flex items-center gap-1 rounded-[8px] px-3 py-1.5 font-medium hover:bg-black/[0.06] disabled:opacity-30 dark:hover:bg-white/[0.08]"
          >
            <ChevronLeft size={14} />
            <span>上一页</span>
          </button>

          <div className="flex items-center gap-2 tabular-nums opacity-65">
            {loadingMore && <Loader2 size={13} className="animate-spin" />}
            <span>
              已读 {overallPct.toFixed(1)}% · 第 {activePage} / {totalPages} 页
            </span>
          </div>

          {rangeEnd < totalPages ? (
            <button
              type="button"
              onClick={() => setRangeEnd((prev) => Math.min(totalPages, prev + 5))}
              className="inline-flex items-center gap-1 rounded-[8px] px-3 py-1.5 font-medium hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
            >
              <span>继续加载</span>
              <ChevronRight size={14} />
            </button>
          ) : (
            <span className="px-3 text-[11.5px] opacity-50">已到全书末尾</span>
          )}
        </div>
      </div>

      {/* Zotero × MarginNote Floating Selection Bar */}
      {popover && (
        <div
          data-reflow-bar
          onMouseDown={(e) => e.stopPropagation()}
          className={`absolute z-30 -translate-x-1/2 -translate-y-full rounded-[14px] border p-2 ${
            isDark ? 'updf-glass-sheet-dark text-[#ececf0]' : 'updf-glass-sheet-light text-[#1c1c1e]'
          }`}
          style={{
            left: popover.left,
            top: popover.top,
            minWidth: expandNote ? 280 : undefined,
          }}
        >
          <div className="flex flex-wrap items-center gap-1">
            <div
              className={`inline-flex h-6 shrink-0 items-center rounded-[7px] p-0.5 text-[10.5px] font-medium ${
                isDark ? 'bg-white/[0.07]' : 'bg-black/[0.06]'
              }`}
            >
              <button
                type="button"
                onClick={() => setAsTitle(false)}
                className={`h-5 rounded-[5px] px-1.5 ${
                  !asTitle
                    ? isDark
                      ? 'bg-white/[0.18] text-white'
                      : 'bg-white text-[#1c1c1e] shadow-xs'
                    : 'opacity-65'
                }`}
              >
                正文
              </button>
              <button
                type="button"
                onClick={() => setAsTitle(true)}
                className={`h-5 rounded-[5px] px-1.5 ${asTitle ? 'updf-ai-btn' : 'opacity-65'}`}
              >
                标题
              </button>
            </div>

            <span className="px-1 text-[10px] tabular-nums opacity-55">
              P.{popover.pageNumber}
            </span>

            {ZOTERO_COLORS.map((c) => (
              <button
                key={c.hex}
                type="button"
                data-tip={c.meaning}
                data-tip-pos="top"
                onClick={() => {
                  setPickedColor(c.hex);
                  if (!expandNote) void commitExcerpt(c.hex, false);
                }}
                className={`flex h-6 w-6 items-center justify-center rounded-full hover:scale-110 ${
                  expandNote && pickedColor === c.hex
                    ? isDark
                      ? 'ring-1 ring-white/85'
                      : 'ring-1 ring-black/70'
                    : ''
                }`}
              >
                <span
                  className="h-4 w-4 rounded-full border border-black/15"
                  style={{ backgroundColor: c.hex }}
                />
              </button>
            ))}

            <button
              type="button"
              data-tip={copiedSel ? '已复制' : '复制文本'}
              data-tip-pos="top"
              onClick={() => {
                void navigator.clipboard?.writeText(popover.text);
                setCopiedSel(true);
                window.setTimeout(() => setCopiedSel(false), 1200);
              }}
              className={`flex h-6 w-6 items-center justify-center rounded-[7px] ${
                isDark ? 'bg-white/[0.08] hover:bg-white/[0.15]' : 'bg-black/[0.06] hover:bg-black/[0.11]'
              }`}
            >
              {copiedSel ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
            </button>

            <button
              type="button"
              data-tip="查词翻译"
              data-tip-pos="top"
              onClick={() => setShowLookup((v) => !v)}
              className={`flex h-6 w-6 items-center justify-center rounded-[7px] ${
                showLookup
                  ? 'updf-ai-btn'
                  : isDark
                    ? 'bg-white/[0.08] hover:bg-white/[0.15]'
                    : 'bg-black/[0.06] hover:bg-black/[0.11]'
              }`}
            >
              <Languages size={12} />
            </button>

            <button
              type="button"
              data-tip="朗读选中"
              data-tip-pos="top"
              onClick={() => speakSingleText(popover.text)}
              className={`flex h-6 w-6 items-center justify-center rounded-[7px] ${
                isDark ? 'bg-white/[0.08] hover:bg-white/[0.15]' : 'bg-black/[0.06] hover:bg-black/[0.11]'
              }`}
            >
              <Volume2 size={12} />
            </button>

            <button
              type="button"
              data-tip={pickedStyle === 'underline' ? '切换高亮' : '切换下划线'}
              data-tip-pos="top"
              onClick={() => setPickedStyle((s) => (s === 'underline' ? 'highlight' : 'underline'))}
              className={`flex h-6 w-6 items-center justify-center rounded-[7px] ${
                pickedStyle === 'underline'
                  ? 'updf-ai-btn'
                  : isDark
                    ? 'bg-white/[0.08] hover:bg-white/[0.15]'
                    : 'bg-black/[0.06] hover:bg-black/[0.11]'
              }`}
            >
              {pickedStyle === 'underline' ? <Underline size={12} /> : <Highlighter size={12} />}
            </button>

            <button
              type="button"
              onClick={() => setExpandNote((v) => !v)}
              className={`flex h-6 items-center gap-1 rounded-[7px] px-2 text-[11px] font-medium ${
                isDark ? 'bg-white/[0.08] hover:bg-white/[0.15]' : 'bg-black/[0.06] hover:bg-black/[0.11]'
              }`}
            >
              <PenLine size={11.5} />
              <span>批注</span>
            </button>

            <button
              type="button"
              onClick={() => void commitExcerpt(pickedColor, true)}
              className={`flex h-6 items-center gap-1 rounded-[7px] px-2 text-[11px] font-medium ${
                isDark ? 'bg-white/[0.08] hover:bg-white/[0.15]' : 'bg-black/[0.06] hover:bg-black/[0.11]'
              }`}
            >
              <Layers size={11.5} />
              <span>制卡</span>
            </button>

            <button
              type="button"
              onClick={() => setPopover(null)}
              className="flex h-6 w-6 items-center justify-center rounded-full opacity-60 hover:opacity-100"
            >
              <X size={13} />
            </button>
          </div>

          {showLookup && (
            <LookupPopoverCard
              sourceText={popover.text}
              isDark={isDark}
              onSaveAsNote={(summary) => {
                void onCreateExcerpt({
                  anchor: { docId, docTitle, page: popover.pageNumber },
                  kind: 'text',
                  text: popover.text,
                  title: asTitle ? popover.text : titleDraft.trim() || undefined,
                  isTitleOnly: asTitle,
                  comment: commentDraft.trim() ? `${commentDraft.trim()}\n${summary}` : summary,
                  color: pickedColor,
                  style: pickedStyle,
                });
                setPopover(null);
              }}
              onSaveAsVocabCard={
                onSaveVocabCard
                  ? (res) =>
                      onSaveVocabCard(res, {
                        docId,
                        docTitle,
                        page: popover.pageNumber,
                      })
                  : undefined
              }
            />
          )}

          {expandNote && (
            <div className="mt-2 space-y-2 border-t border-black/[0.08] pt-2 dark:border-white/[0.08]">
              <div className="flex items-center gap-1.5 text-[11px]">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: activePreset.hex }} />
                <span className="font-semibold">{activePreset.meaning}</span>
                <span className="opacity-65">· {activePreset.detail}</span>
              </div>
              {!asTitle && (
                <input
                  type="text"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  placeholder="脑图节点标题（可选）…"
                  className={`h-[28px] w-full rounded-[7px] border px-2 text-[11.5px] outline-none ${
                    isDark ? 'border-white/10 bg-[#1a1a1f] text-white' : 'border-black/10 bg-white'
                  }`}
                />
              )}
              <textarea
                value={commentDraft}
                onChange={(e) => setCommentDraft(e.target.value)}
                rows={2}
                placeholder="写下你的批注…"
                className={`w-full resize-none rounded-[7px] border px-2 py-1.5 text-[11.5px] outline-none ${
                  isDark ? 'border-white/10 bg-[#1a1a1f] text-white' : 'border-black/10 bg-white'
                }`}
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => void commitExcerpt(pickedColor, false)}
                  className="updf-ai-btn inline-flex h-[26px] items-center gap-1 rounded-[7px] px-3 text-[11px] font-medium"
                >
                  <Check size={12} />
                  <span>保存并入脑图</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
