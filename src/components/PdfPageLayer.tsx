import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import { getStroke } from 'perfect-freehand';
import { Check, Copy, EyeOff, Heading, Highlighter, ImagePlus, Languages, Layers, Lightbulb, Loader2, PenLine, PenTool, Save, ScanText, Sparkles, Trash2, Underline, Volume2, X } from 'lucide-react';
import { api } from '../api/client';
import { isStandaloneMobileRuntime } from '../platform/mobileApiAdapter';
import {
  adjustSelectionWithFixedPoint,
  getSelectionTextBounds,
} from '../utils/penTextSelect';
import {
  ZOTERO_COLORS,
  findColorPreset,
  type ActiveJumpTarget,
  type BacklinkAnchor,
  type Excerpt,
  type InkPoint,
  type InkStroke,
  type NormalizedRect,
  type ReaderFilterMode,
  type ReaderToolMode,
  type RecallConfig,
  type TranslateLookupResult,
  type UiTheme,
} from '../../shared/types';
import { DEFAULT_RECALL_CONFIG, shouldOccludeExcerptInDoc } from '../utils/recallConfig';
import type { ReviewRating } from '../utils/sm2';
import LookupPopoverCard from './LookupPopoverCard';
import {
  isForeignLanguageText,
  loadAutoTranslatePref,
  speakSingleText,
} from '../utils/speechTts';

export interface PdfPageLayerProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  width: number;
  height: number;
  zoom: number;
  filter: ReaderFilterMode;
  pdfDarkStyle?: 'crisp-mono' | 'soft-dim';
  tool: ReaderToolMode;
  inkColor: string;
  inkWidth: number;
  stylusOnly: boolean;
  annotationStyle?: 'highlight' | 'underline';
  theme: UiTheme;
  docId: string;
  docTitle: string;
  excerpts: Excerpt[];
  selectedExcerptId: string | null;
  activeJumpTarget: ActiveJumpTarget | null;
  inkStrokes: InkStroke[];
  onInkChange: (pageNumber: number, updater: (strokes: InkStroke[]) => InkStroke[]) => void;
  onSelectExcerpt: (excerptId: string) => void;
  onCreateExcerpt: (payload: {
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
  }) => Promise<void>;
  onUpdateExcerpt?: (excerptId: string, patch: Partial<Excerpt>) => Promise<void>;
  onDeleteExcerpt?: (excerptId: string) => Promise<void>;
  onQuickTitleCard?: (excerpt: Excerpt) => Promise<void>;
  onAskAiWithCrop?: (payload: { imageDataUrl: string; text: string; page: number }) => void;
  onSaveVocabCard?: (
    result: TranslateLookupResult,
    anchor: { docId: string; docTitle: string; page: number }
  ) => Promise<void>;
  /** MarginNote-style Recall Mode: occlude highlights/excerpts until clicked */
  recallMode?: boolean;
  recallColorFilter?: string | null;
  recallConfig?: RecallConfig;
  recallResetNonce?: number;
  revealedExcerptIds?: Set<string>;
  activeRevealedExcerptId?: string | null;
  onToggleRevealExcerpt?: (excerptId: string) => void;
  onOpenRecallHint?: (excerpt: Excerpt) => void;
  onOpenFeynman?: (excerpt: Excerpt) => void;
  onRateExcerptFsrs?: (excerpt: Excerpt, rating: ReviewRating) => Promise<void>;
}

interface PlainRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const LIGHT_CANVAS_BG = '#ffffff';
const DARK_CANVAS_BG = '#ffffff';
const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Converts a hex color to `rgb(r, g, b)` so CSS `color-mix()` can add alpha. */
function toRgb(hex: string): string {
  if (!HEX_COLOR_RE.test(hex)) return 'rgb(255, 212, 0)';
  const clean = hex.slice(1);
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  return `rgb(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255})`;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `ink-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const INK_CACHE_LIMIT = 800;
const inkCache = new Map<string, string>();

/**
 * Converts a stroke's normalized points into the page's fixed 1000-unit logical
 * viewBox and lets `perfect-freehand` produce the variable-width closed outline.
 */
function strokePathD(stroke: InkStroke, vw: number, vh: number): string {
  const pts: [number, number, number][] = stroke.points.map((p) => [
    p.x * vw,
    p.y * vh,
    clamp(p.p, 0, 1),
  ]);
  if (pts.length === 0) return '';
  const hasRealPressure = pts.some((p) => p[2] < 0.98);
  const outline = getStroke(pts, {
    size: stroke.width * vw,
    thinning: stroke.tool === 'pen' ? 0.55 : 0.05,
    smoothing: 0.5,
    streamline: 0.5,
    simulatePressure: !hasRealPressure,
    last: true,
  });
  if (outline.length === 0) return '';
  let d = '';
  for (let i = 0; i < outline.length; i++) {
    const [x, y] = outline[i];
    d += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)} `;
  }
  return `${d}Z`;
}

function strokePathCached(stroke: InkStroke, vw: number, vh: number): string {
  const last = stroke.points.length > 0 ? stroke.points[stroke.points.length - 1] : null;
  const key = `${stroke.id}|${stroke.tool}|${stroke.color}|${stroke.width}|${stroke.points.length}|${
    last ? last.x.toFixed(4) : 0
  }|${last ? last.y.toFixed(4) : 0}|${vw}|${vh}`;
  const hit = inkCache.get(key);
  if (hit !== undefined) return hit;
  const d = strokePathD(stroke, vw, vh);
  if (inkCache.size >= INK_CACHE_LIMIT) {
    const firstKey = inkCache.keys().next().value;
    if (firstKey !== undefined) inkCache.delete(firstKey);
  }
  inkCache.set(key, d);
  return d;
}

function distPointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - ax, py - ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = clamp(t, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Eraser hit radius in page pixels. */
const ERASER_BASE_RADIUS = 20;

interface HoverBarState {
  rect: NormalizedRect;
  rects?: NormalizedRect[];
  text: string;
  left: number;
  top: number;
  placement: 'above' | 'below';
  hovered: boolean;
  pinnedFor: string | null;
}

interface PulseState {
  key: string;
  rect?: NormalizedRect;
}

interface PreviewCrop {
  url: string;
  rect: PlainRect;
  text: string;
}

interface DrawingDrag {
  pointerId: number;
  lastX: number;
  lastY: number;
  captured: boolean;
}

interface EraseDrag {
  pointerId: number;
  last: { x: number; y: number };
  captureEl: Element;
}

export function PdfPageLayer(props: PdfPageLayerProps) {
  const {
    pdfDoc,
    pageNumber,
    width,
    height,
    zoom,
    filter,
    pdfDarkStyle = 'crisp-mono',
    tool,
    inkColor,
    inkWidth,
    stylusOnly,
    annotationStyle = 'highlight',
    theme,
    docId,
    docTitle,
    excerpts,
    selectedExcerptId,
    activeJumpTarget,
    inkStrokes,
    onInkChange,
    onSelectExcerpt,
    onCreateExcerpt,
    onUpdateExcerpt,
    onDeleteExcerpt,
    onQuickTitleCard,
    onAskAiWithCrop,
    onSaveVocabCard,
    recallMode = false,
    recallColorFilter = null,
    recallConfig,
    recallResetNonce = 0,
    revealedExcerptIds,
    activeRevealedExcerptId = null,
    onToggleRevealExcerpt,
    onOpenRecallHint,
    onOpenFeynman,
    onRateExcerptFsrs,
  } = props;

  const effectiveRecallConfig: RecallConfig = useMemo(
    () => ({
      ...DEFAULT_RECALL_CONFIG,
      ...(recallConfig ?? {}),
      ...(recallConfig ? {} : { colorFilter: recallColorFilter }),
    }),
    [recallConfig, recallColorFilter]
  );

  // Revealed hand-drawn highlighter ink strokes & tap-to-cover temporary paragraph masks
  const [revealedInkIds, setRevealedInkIds] = useState<Set<string>>(new Set());
  const [tempParaMasks, setTempParaMasks] = useState<
    Array<{ id: string; rect: NormalizedRect; covered: boolean }>
  >([]);
  const [ratedExcerptBanner, setRatedExcerptBanner] = useState<Record<string, ReviewRating>>({});

  useEffect(() => {
    setRevealedInkIds(new Set());
    setTempParaMasks((prev) => prev.map((m) => ({ ...m, covered: true })));
  }, [recallResetNonce, recallMode, docId]);

  useEffect(() => {
    if (!recallMode) {
      setTempParaMasks([]);
      setRatedExcerptBanner({});
    }
  }, [recallMode]);

  const handlePaperRecallTap = (ev: React.MouseEvent<HTMLDivElement>) => {
    if (!recallMode || !effectiveRecallConfig.tapParagraphToCover) return;
    if ((ev.target as Element).closest('[data-excerpt-box],[data-recall-control]')) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;
    const box = ev.currentTarget.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return;
    const clickX = ev.clientX - box.left;
    const clickY = ev.clientY - box.top;

    // Try to snap to nearby PDF.js text-layer lines forming a paragraph band
    let targetRect: NormalizedRect | null = null;
    const tl = textLayerRef.current;
    if (tl) {
      const spans = Array.from(tl.querySelectorAll('span')).filter(
        (s) => (s.textContent || '').trim().length > 0
      );
      const bandTop = clickY - box.height * 0.045;
      const bandBot = clickY + box.height * 0.045;
      const nearby = spans
        .map((s) => {
          const r = s.getBoundingClientRect();
          return {
            left: r.left - box.left,
            right: r.right - box.left,
            top: r.top - box.top,
            bottom: r.bottom - box.top,
          };
        })
        .filter((r) => r.bottom >= bandTop && r.top <= bandBot && r.right > r.left);
      if (nearby.length > 0) {
        const minL = Math.max(0, Math.min(...nearby.map((r) => r.left)) - 4);
        const maxR = Math.min(box.width, Math.max(...nearby.map((r) => r.right)) + 4);
        const minT = Math.max(0, Math.min(...nearby.map((r) => r.top)) - 3);
        const maxB = Math.min(box.height, Math.max(...nearby.map((r) => r.bottom)) + 3);
        if (maxR - minL > 18 && maxB - minT > 10) {
          targetRect = {
            x: minL / box.width,
            y: minT / box.height,
            w: (maxR - minL) / box.width,
            h: (maxB - minT) / box.height,
          };
        }
      }
    }
    if (!targetRect) {
      const wNorm = 0.68;
      const hNorm = 0.055;
      targetRect = {
        x: clamp(clickX / box.width - wNorm / 2, 0.06, 1 - wNorm - 0.06),
        y: clamp(clickY / box.height - hNorm / 2, 0.02, 1 - hNorm - 0.02),
        w: wNorm,
        h: hNorm,
      };
    }
    setTempParaMasks((prev) => [
      ...prev,
      { id: `pmask-${makeId()}`, rect: targetRect!, covered: true },
    ]);
  };

  const isDark = theme === 'dark';

  const rootRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);

  const [canvasReady, setCanvasReady] = useState(false);
  const [textLayerReady, setTextLayerReady] = useState(false);
  const [pulse, setPulse] = useState<PulseState | null>(null);
  const [hoverBar, setHoverBar] = useState<HoverBarState | null>(null);
  const [cropRect, setCropRect] = useState<PlainRect | null>(null);
  const [previewCrop, setPreviewCrop] = useState<PreviewCrop | null>(null);
  const [draftStroke, setDraftStroke] = useState<InkStroke | null>(null);
  const [liveSelRects, setLiveSelRects] = useState<NormalizedRect[] | null>(null);
  const [draggingHandle, setDraggingHandle] = useState<'start' | 'end' | null>(null);
  const selHandleDragRef = useRef<{
    pointerId: number;
    edge: 'start' | 'end';
    fixedNode: Text;
    fixedOffset: number;
    textLayer: HTMLElement;
    edgeRaf: number;
    curX: number;
    curY: number;
  } | null>(null);

  // Latest values for asynchronous / event-driven callbacks.
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const inkStrokesRef = useRef(inkStrokes);
  inkStrokesRef.current = inkStrokes;
  const inkColorRef = useRef(inkColor);
  inkColorRef.current = inkColor;
  const inkWidthRef = useRef(inkWidth);
  inkWidthRef.current = inkWidth;
  const stylusOnlyRef = useRef(stylusOnly);
  stylusOnlyRef.current = stylusOnly;
  const textLayerReadyRef = useRef(false);
  const [hasTextLayer, setHasTextLayer] = useState(false);
  const textLayerRefContent = useRef<{ spans: HTMLElement[]; layer: HTMLDivElement } | null>(null);
  const hoverBarRef = useRef<HoverBarState | null>(null);
  hoverBarRef.current = hoverBar;
  const cropRectRef = useRef<PlainRect | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const drawingRef = useRef<DrawingDrag | null>(null);
  const draftRef = useRef<InkStroke | null>(null);
  const erasingRef = useRef<EraseDrag | null>(null);
  const cropStartRef = useRef<{ x: number; y: number } | null>(null);
  const selectStartRef = useRef<{ x: number; y: number } | null>(null);
  const selectActiveRef = useRef(false);

  // -------------------------------------------------------------------- helpers

  const clearHoverTimer = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  const closeHoverBar = (clearNative = false) => {
    clearHoverTimer();
    setHoverBar(null);
    setLiveSelRects(null);
    if (clearNative) {
      const sel = window.getSelection();
      const layer = textLayerRef.current;
      if (sel && !sel.isCollapsed && sel.rangeCount > 0 && layer) {
        try {
          if (layer.contains(sel.getRangeAt(0).commonAncestorContainer)) {
            sel.removeAllRanges();
          }
        } catch {
          sel.removeAllRanges();
        }
      } else if (sel && !sel.isCollapsed) {
        // Fallback: if selection sits on this page or orphaned, clear it cleanly
        const root = rootRef.current;
        if (root && sel.rangeCount > 0) {
          try {
            if (root.contains(sel.getRangeAt(0).commonAncestorContainer)) {
              sel.removeAllRanges();
            }
          } catch {
            /* noop */
          }
        }
      }
    }
  };

  const localPoint = (clientX: number, clientY: number) => {
    const r = rootRef.current?.getBoundingClientRect();
    const w = r?.width || width || 1;
    const h = r?.height || height || 1;
    return { x: clientX - (r?.left ?? 0), y: clientY - (r?.top ?? 0), w, h };
  };

  const normRect = (r: PlainRect): NormalizedRect => ({
    x: clamp(r.x / width, 0, 1),
    y: clamp(r.y / height, 0, 1),
    w: clamp(r.w / width, 0, 1 - clamp(r.x / width, 0, 1)),
    h: clamp(r.h / height, 0, 1 - clamp(r.y / height, 0, 1)),
  });

  const pxRect = (r: NormalizedRect) => ({
    left: r.x * width,
    top: r.y * height,
    width: r.w * width,
    height: r.h * height,
  });

  const scrollToRect = (rect?: NormalizedRect) => {
    const root = rootRef.current;
    if (!root) return;
    const scroller = root.closest<HTMLElement>('[data-pdf-scroller]');
    const rootRect = root.getBoundingClientRect();
    const box = rect ? pxRect(rect) : { left: 0, top: 0, width, height };
    const targetCenterY = rootRect.top + box.top + box.height / 2;
    if (scroller) {
      const viewTop = scroller.getBoundingClientRect().top;
      const desired = scroller.scrollTop + (targetCenterY - viewTop) - scroller.clientHeight / 2;
      scroller.scrollTo({ top: Math.max(0, desired), behavior: 'smooth' });
    } else {
      root.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  // ------------------------------------------------------------------ canvas

  useEffect(() => {
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    setCanvasReady(false);

    (async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: width / baseViewport.width });
        // Cap DPR to 1.5 on Android tablets for ~2x faster scanned page painting & ~44% less GPU/RAM
        const maxDpr = isStandaloneMobileRuntime() ? 1.5 : 2;
        const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
        canvas.width = Math.max(1, Math.round(width * dpr));
        canvas.height = Math.max(1, Math.round(height * dpr));

        renderTask = page.render({
          canvasContext: ctx,
          viewport,
          transform: [dpr, 0, 0, dpr, 0, 0],
        });
        await renderTask.promise;
        if (cancelled) return;
        setCanvasReady(true);
      } catch (err) {
        const name = (err as { name?: string } | null)?.name;
        if (!cancelled && name !== 'RenderingCancelledException') {
          console.error('[PdfPageLayer] canvas render failed', err);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          /* noop */
        }
      }
    };
  }, [pdfDoc, pageNumber, width, height]);

  // ---------------------------------------------------------------- text layer
  // Wait for canvasReady before running getTextContent() so the visible PDF image ALWAYS paints first!

  useEffect(() => {
    let cancelled = false;
    let textLayer: pdfjsLib.TextLayer | null = null;
    let deferTimer: number | null = null;

    setTextLayerReady(false);
    setHasTextLayer(false);
    textLayerReadyRef.current = false;
    textLayerRefContent.current = null;

    const container = textLayerRef.current;
    if (!container || !canvasReady) return;

    deferTimer = window.setTimeout(() => {
      void (async () => {
        try {
          const page = await pdfDoc.getPage(pageNumber);
          if (cancelled) return;
          const baseViewport = page.getViewport({ scale: 1 });
          const exactScale = width / Math.max(1, baseViewport.width);
          const viewport = page.getViewport({ scale: exactScale });
          const textContent = await page.getTextContent();
          if (cancelled) return;

          container.replaceChildren();
          // pdf.js v4 lays out text spans using --scale-factor / --total-scale-factor.
          container.style.setProperty('--scale-factor', String(exactScale));
          container.style.setProperty('--total-scale-factor', String(exactScale));
          container.style.width = `${width}px`;
          container.style.height = `${height}px`;

          textLayer = new pdfjsLib.TextLayer({
            textContentSource: textContent,
            container,
            viewport,
          });
          await textLayer.render();
          if (cancelled) return;

          const endOfContent = document.createElement('div');
          endOfContent.className = 'endOfContent';
          container.appendChild(endOfContent);

          const spans = Array.from(container.querySelectorAll<HTMLElement>('span')).filter(
            (s) => (s.textContent || '').trim().length > 0
          );
          textLayerRefContent.current = { spans, layer: container };
          textLayerReadyRef.current = true;
          setHasTextLayer(spans.length > 0);
          setTextLayerReady(true);
        } catch (err) {
          const name = (err as { name?: string } | null)?.name;
          if (!cancelled && name !== 'AbortException') {
            // Scanned PDFs may have no usable text layer — that is fine.
            console.warn('[PdfPageLayer] text layer failed', err);
          }
        }
      })();
    }, isStandaloneMobileRuntime() ? 45 : 0);

    return () => {
      cancelled = true;
      if (deferTimer !== null) window.clearTimeout(deferTimer);
      if (textLayer) {
        try {
          textLayer.cancel();
        } catch {
          /* noop */
        }
      }
      container.replaceChildren();
    };
  }, [pdfDoc, pageNumber, zoom, width, height, canvasReady]);

  // ----------------------------------------------------------- backlink jump

  useEffect(() => {
    if (!activeJumpTarget || activeJumpTarget.docId !== docId || activeJumpTarget.page !== pageNumber) {
      return;
    }
    const key = `${activeJumpTarget.excerptId ?? 'page'}-${activeJumpTarget.nonce}`;
    closeHoverBar();
    setPulse({ key, rect: activeJumpTarget.rect });
    scrollToRect(activeJumpTarget.rect);
    if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current);
    pulseTimerRef.current = window.setTimeout(() => {
      setPulse(null);
      pulseTimerRef.current = null;
    }, 3000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeJumpTarget?.nonce]);

  useEffect(() => {
    if (activeJumpTarget) return;
    setPulse(null);
  }, [activeJumpTarget]);

  useEffect(() => {
    return () => {
      if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current);
      if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
    };
  }, []);

  // Keep the Zotero annotation bar open once text is selected until the user acts or clicks outside.
  useEffect(() => {
    if (!hoverBar) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeHoverBar(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hoverBar]);

  // Catch mouseup anywhere on window if user dragged past the PDF page edge
  useEffect(() => {
    if (tool !== 'select') return;
    const onWinMouseUp = () => {
      if (!selectActiveRef.current) return;
      selectActiveRef.current = false;
      selectStartRef.current = null;
      scheduleSelectionCheck();
    };
    window.addEventListener('mouseup', onWinMouseUp);
    return () => window.removeEventListener('mouseup', onWinMouseUp);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool]);

  // Listen for live stylus long-press selection, completion, & debounced native selectionchange.
  useEffect(() => {
    if (tool !== 'select') return;
    let selTimer: number | null = null;

    const onPenSelectionLive = (ev: Event) => {
      const detail = (ev as CustomEvent<{ pageNumber?: number }>).detail;
      if (detail?.pageNumber !== pageNumber) return;
      const built = buildSelection();
      if (!built) return;
      clearHoverTimer();
      // Show crisp selection handles live while hiding the menu until pen lifts.
      setHoverBar(null);
      setLiveSelRects(built.rects);
    };

    const onPenSelectionEnd = (ev: Event) => {
      const detail = (ev as CustomEvent<{ pageNumber?: number }>).detail;
      if (detail?.pageNumber !== pageNumber) return;
      const built = buildSelection();
      if (!built) return;
      clearHoverTimer();
      setLiveSelRects(built.rects);
      setHoverBar({ ...built, hovered: false, pinnedFor: null });
    };

    const onSelectionChange = () => {
      if (selHandleDragRef.current) return;
      const scroller = rootRef.current?.closest('[data-pdf-scroller]') as HTMLElement | null;
      if (scroller?.dataset.srPenSelecting === '1') return;
      if (selTimer !== null) window.clearTimeout(selTimer);
      selTimer = window.setTimeout(() => {
        selTimer = null;
        if (toolRef.current !== 'select' || selHandleDragRef.current) return;
        const sc = rootRef.current?.closest('[data-pdf-scroller]') as HTMLElement | null;
        if (sc?.dataset.srPenSelecting === '1') return;
        const sel = window.getSelection();
        const layer = textLayerRef.current;
        if (!sel || sel.isCollapsed || sel.rangeCount === 0 || !layer) return;
        const range = sel.getRangeAt(0);
        if (!layer.contains(range.commonAncestorContainer)) return;
        const built = buildSelection();
        if (!built) return;
        const cur = hoverBarRef.current;
        if (cur && !cur.pinnedFor && cur.text === built.text) return;
        clearHoverTimer();
        setLiveSelRects(built.rects);
        setHoverBar({ ...built, hovered: false, pinnedFor: null });
      }, 150);
    };

    window.addEventListener('sr:pen-selection-live', onPenSelectionLive);
    window.addEventListener('sr:pen-selection-end', onPenSelectionEnd);
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      if (selTimer !== null) window.clearTimeout(selTimer);
      window.removeEventListener('sr:pen-selection-live', onPenSelectionLive);
      window.removeEventListener('sr:pen-selection-end', onPenSelectionEnd);
      document.removeEventListener('selectionchange', onSelectionChange);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool, pageNumber, width, height]);

  // Custom draggable teardrop selection handles (works identically with stylus & finger)
  const beginSelHandleDrag = (edge: 'start' | 'end', e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    const layer = textLayerRef.current;
    if (!layer) return;
    const bounds = getSelectionTextBounds(layer);
    if (!bounds) return;

    const fixedNode = edge === 'start' ? bounds.endNode : bounds.startNode;
    const fixedOffset = edge === 'start' ? bounds.endOffset : bounds.startOffset;
    const el = e.currentTarget;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* noop */
    }
    setDraggingHandle(edge);
    setHoverBar(null);
    selHandleDragRef.current = {
      pointerId: e.pointerId,
      edge,
      fixedNode,
      fixedOffset,
      textLayer: layer,
      edgeRaf: 0,
      curX: e.clientX,
      curY: e.clientY,
    };
  };

  const moveSelHandleDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = selHandleDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    e.preventDefault();
    drag.curX = e.clientX;
    drag.curY = e.clientY;
    if (adjustSelectionWithFixedPoint(drag.textLayer, drag.fixedNode, drag.fixedOffset, e.clientX, e.clientY)) {
      const built = buildSelection();
      if (built) setLiveSelRects(built.rects);
    }
    const scroller = rootRef.current?.closest('[data-pdf-scroller]') as HTMLElement | null;
    if (!scroller || drag.edgeRaf) return;
    const tick = () => {
      const cur = selHandleDragRef.current;
      if (!cur) return;
      const r = scroller.getBoundingClientRect();
      const edgePx = 48;
      let delta = 0;
      if (cur.curY < r.top + edgePx) {
        delta = -Math.ceil(((r.top + edgePx - cur.curY) / edgePx) * 8);
      } else if (cur.curY > r.bottom - edgePx) {
        delta = Math.ceil(((cur.curY - (r.bottom - edgePx)) / edgePx) * 8);
      }
      if (delta !== 0) {
        scroller.scrollTop += delta;
        if (adjustSelectionWithFixedPoint(cur.textLayer, cur.fixedNode, cur.fixedOffset, cur.curX, cur.curY)) {
          const built = buildSelection();
          if (built) setLiveSelRects(built.rects);
        }
        cur.edgeRaf = requestAnimationFrame(tick);
      } else {
        cur.edgeRaf = 0;
      }
    };
    const r = scroller.getBoundingClientRect();
    if (e.clientY < r.top + 48 || e.clientY > r.bottom - 48) {
      drag.edgeRaf = requestAnimationFrame(tick);
    }
  };

  const endSelHandleDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = selHandleDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    if (drag.edgeRaf) cancelAnimationFrame(drag.edgeRaf);
    selHandleDragRef.current = null;
    setDraggingHandle(null);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* noop */
    }
    const built = buildSelection();
    if (built) {
      setLiveSelRects(built.rects);
      setHoverBar({ ...built, hovered: false, pinnedFor: null });
    }
  };

  // Switching tool resets transient overlays.
  useEffect(() => {
    closeHoverBar();
    setCropRect(null);
    cropRectRef.current = null;
    cropStartRef.current = null;
    setPreviewCrop(null);
    selectActiveRef.current = false;
    selectStartRef.current = null;
  }, [tool]);

  // ------------------------------------------------------------ text select

  const buildSelection = () => {
    const sel = window.getSelection();
    const root = rootRef.current;
    const layer = textLayerRef.current;
    if (!root || !layer || !sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    if (!layer.contains(range.commonAncestorContainer)) return null;

    const text = (sel.toString() || '').replace(/\s+/g, ' ').trim();
    if (!text) return null;

    const rects = Array.from(range.getClientRects()).filter((r) => r.width > 1 && r.height > 1);
    if (rects.length === 0) return null;

    const rootRect = root.getBoundingClientRect();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const rawLineBoxes: Array<{ l: number; t: number; r: number; b: number }> = [];
    for (const r of rects) {
      const l = r.left - rootRect.left;
      const t = r.top - rootRect.top;
      const rr = r.right - rootRect.left;
      const b = r.bottom - rootRect.top;
      minX = Math.min(minX, l);
      minY = Math.min(minY, t);
      maxX = Math.max(maxX, rr);
      maxY = Math.max(maxY, b);
      // Merge same-line fragments into clean line boxes
      const prev = rawLineBoxes[rawLineBoxes.length - 1];
      if (prev && Math.abs(prev.t - t) < Math.max(6, (b - t) * 0.45)) {
        prev.l = Math.min(prev.l, l);
        prev.t = Math.min(prev.t, t);
        prev.r = Math.max(prev.r, rr);
        prev.b = Math.max(prev.b, b);
      } else {
        rawLineBoxes.push({ l, t, r: rr, b });
      }
    }
    const normLineRects: NormalizedRect[] = rawLineBoxes.map((b) => ({
      x: clamp(b.l / width, 0, 1),
      y: clamp(b.t / height, 0, 1),
      w: clamp((b.r - b.l) / width, 0, 1),
      h: clamp((b.b - b.t) / height, 0, 1),
    }));
    const rect: NormalizedRect = {
      x: clamp(minX / width, 0, 1),
      y: clamp(minY / height, 0, 1),
      w: clamp((maxX - minX) / width, 0, 1 - clamp(minX / width, 0, 1)),
      h: clamp((maxY - minY) / height, 0, 1 - clamp(minY / height, 0, 1)),
    };

    const placement: 'above' | 'below' = rect.y * height > 64 ? 'above' : 'below';
    const anchorY = placement === 'above' ? rect.y * height : (rect.y + rect.h) * height;
    const left = clamp(rect.x * width + (rect.w * width) / 2, 150, Math.max(150, width - 150));
    const top = clamp(anchorY, 52, Math.max(52, height - 52));
    return { rect, rects: normLineRects, text, left, top, placement };
  };

  const scheduleSelectionCheck = () => {
    window.setTimeout(() => {
      if (toolRef.current !== 'select') return;
      const built = buildSelection();
      if (!built) return;
      clearHoverTimer();
      setHoverBar({ ...built, hovered: false, pinnedFor: null });
    }, 0);
  };

  const submitTextExcerpt = async (
    color: string,
    opts?: {
      createCard?: boolean;
      title?: string;
      isTitleOnly?: boolean;
      comment?: string;
      style?: 'highlight' | 'underline';
    }
  ) => {
    const bar = hoverBarRef.current;
    if (!bar) return;
    const { text, rect, rects, pinnedFor } = bar;
    const finalStyle = opts?.style ?? annotationStyle;

    // If clicked an existing highlight on the PDF, update it in place like Zotero!
    if (pinnedFor && onUpdateExcerpt) {
      await onUpdateExcerpt(pinnedFor, {
        color,
        ...(opts?.style ? { style: opts.style } : {}),
        ...(opts?.title !== undefined ? { title: opts.title || (null as unknown as string) } : {}),
        ...(opts?.isTitleOnly !== undefined ? { isTitleOnly: opts.isTitleOnly } : {}),
        ...(opts?.comment !== undefined ? { comment: opts.comment } : {}),
      });
      closeHoverBar();
      return;
    }

    closeHoverBar();
    window.getSelection()?.removeAllRanges();
    try {
      await onCreateExcerpt({
        anchor: {
          docId,
          docTitle,
          page: pageNumber,
          rect,
          ...(rects && rects.length > 0 ? { rects } : {}),
        },
        kind: 'text',
        text,
        color,
        style: finalStyle,
        title: opts?.isTitleOnly ? text : opts?.title?.trim() || undefined,
        isTitleOnly: opts?.isTitleOnly || undefined,
        comment: opts?.comment?.trim() || undefined,
        createCardImmediately: opts?.createCard,
      });
    } catch (err) {
      console.error('[PdfPageLayer] create text excerpt failed', err);
    }
  };

  // -------------------------------------------------------------------- crop

  const finalizeCrop = (rect: PlainRect) => {
    setCropRect(null);
    cropRectRef.current = null;
    if (rect.w < 8 || rect.h < 8) return;

    const source = canvasRef.current;
    if (!source || source.width < 2 || source.height < 2 || !canvasReady) return;

    // The rendered page carries the active CSS filter, so copy the filtered
    // pixels and upscale enough to keep the crop crisp.
    const scaleY = height / Math.max(1, width);
    const k = clamp(3 / zoom, 1, 4);
    const outW = Math.max(1, Math.round(rect.w * k));
    const outH = Math.max(1, Math.round(rect.h * k * scaleY) || Math.round(rect.h * k));
    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const octx = out.getContext('2d');
    if (!octx) return;

    try {
      const sx = (rect.x / width) * source.width;
      const sy = (rect.y / height) * source.height;
      const sw = (rect.w / width) * source.width;
      const sh = (rect.h / height) * source.height;
      octx.imageSmoothingEnabled = true;
      octx.imageSmoothingQuality = 'high';
      octx.drawImage(source, sx, sy, sw, sh, 0, 0, outW, outH);
    } catch (err) {
      console.error('[PdfPageLayer] crop capture failed', err);
      return;
    }

    // Extract the text layer content that falls inside the crop box.
    let text = '';
    const info = textLayerRefContent.current;
    const root = rootRef.current;
    if (info && textLayerReadyRef.current && root) {
      try {
        const rootRect = root.getBoundingClientRect();
        const box = {
          left: rootRect.left + rect.x,
          top: rootRect.top + rect.y,
          right: rootRect.left + rect.x + rect.w,
          bottom: rootRect.top + rect.y + rect.h,
        };
        const range = document.createRange();
        const parts: string[] = [];
        for (const span of info.spans) {
          range.selectNodeContents(span);
          const spanRects = Array.from(range.getClientRects());
          const inside = spanRects.some(
            (rc) =>
              rc.right > box.left &&
              rc.left < box.right &&
              rc.bottom > box.top &&
              rc.top < box.bottom
          );
          if (inside) {
            const t = (span.textContent || '').trim();
            if (t) parts.push(t);
          }
        }
        text = parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 2000);
      } catch {
        text = '';
      }
    }

    let url = '';
    try {
      url = out.toDataURL('image/png');
    } catch (err) {
      console.error('[PdfPageLayer] crop encode failed', err);
      return;
    }
    setPreviewCrop({ url, rect, text });
  };

  const submitCropExcerpt = async (
    color: string,
    createCard: boolean,
    overrideText?: string,
    styleOverride?: 'highlight' | 'underline',
    isTitleOnly = false
  ) => {
    const pending = previewCrop;
    if (!pending) return;
    setPreviewCrop(null);
    const rect = normRect(pending.rect);
    const finalText = (overrideText !== undefined ? overrideText : pending.text).trim();
    try {
      await onCreateExcerpt({
        anchor: { docId, docTitle, page: pageNumber, rect },
        kind: 'crop',
        text: finalText || '（图片区域摘录）',
        title: isTitleOnly ? finalText || '（图片标题）' : undefined,
        isTitleOnly: isTitleOnly || undefined,
        cropDataUrl: pending.url,
        color,
        style: styleOverride ?? annotationStyle,
        createCardImmediately: createCard,
      });
    } catch (err) {
      console.error('[PdfPageLayer] create crop excerpt failed', err);
    }
  };

  // --------------------------------------------------------------------- ink

  const pointFromClient = (clientX: number, clientY: number, pressure: number, isPen: boolean): InkPoint => {
    const lp = localPoint(clientX, clientY);
    const x = clamp(lp.x, 0, lp.w);
    const y = clamp(lp.y, 0, lp.h);
    return {
      x: clamp(x / lp.w, 0, 1),
      y: clamp(y / lp.h, 0, 1),
      p: clamp(isPen && Number.isFinite(pressure) && pressure > 0 ? pressure : 0.5, 0, 1),
    };
  };

  const beginInk = (e: ReactPointerEvent) => {
    const activeTool = toolRef.current;
    if (activeTool !== 'pen' && activeTool !== 'highlighter') return false;
    if (e.button !== 0 && e.pointerType !== 'pen') return false;
    // In "stylus only" mode finger touches fall through (swipe / pinch zoom),
    // while pen and desktop mouse draw freely.
    if (stylusOnlyRef.current && e.pointerType === 'touch') return false;
    e.preventDefault();
    closeHoverBar();

    const first = pointFromClient(e.clientX, e.clientY, e.pressure, e.pointerType === 'pen');
    const stroke: InkStroke = {
      id: makeId(),
      tool: activeTool,
      color: inkColorRef.current,
      width: inkWidthRef.current,
      opacity: activeTool === 'highlighter' ? 0.22 : 1,
      points: [first],
      createdAt: Date.now(),
    };
    draftRef.current = stroke;
    setDraftStroke(stroke);
    const drag: DrawingDrag = { pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY, captured: false };
    drawingRef.current = drag;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.captured = true;
    } catch {
      /* pointer capture is best-effort */
    }
    return true;
  };

  const moveInk = (e: ReactPointerEvent) => {
    const drag = drawingRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const activeTool = toolRef.current;
    if (activeTool !== 'pen' && activeTool !== 'highlighter') return;
    // Coalesced events keep fast stylus strokes fluid on tablets.
    const nativeEv = e.nativeEvent;
    const coalesced =
      typeof nativeEv.getCoalescedEvents === 'function' ? nativeEv.getCoalescedEvents() : [];
    const events: Array<{ clientX: number; clientY: number; pressure: number }> =
      coalesced.length > 0 ? coalesced : [nativeEv];

    const cur = draftRef.current;
    if (!cur) return;
    let changed = false;
    for (const ev of events) {
      const pt = pointFromClient(ev.clientX, ev.clientY, ev.pressure, e.pointerType === 'pen');
      // Skip sub-pixel jitter for a smoother outline.
      if (cur.points.length > 0) {
        const last = cur.points[cur.points.length - 1];
        const dpx =
          Math.abs(pt.x * width - last.x * width) + Math.abs(pt.y * height - last.y * height);
        if (dpx < 1.5) continue;
      }
      cur.points.push(pt);
      drag.lastX = ev.clientX;
      drag.lastY = ev.clientY;
      changed = true;
    }
    if (changed) {
      // A new object identity triggers the SVG path re-computation.
      setDraftStroke({ ...cur, points: cur.points.slice() });
    }
  };

  const endInk = (e: ReactPointerEvent, cancelled: boolean) => {
    const drag = drawingRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    drawingRef.current = null;
    if (drag.captured) {
      try {
        (e.currentTarget as Element).releasePointerCapture(e.pointerId);
      } catch {
        /* noop */
      }
    }
    const cur = draftRef.current;
    draftRef.current = null;
    setDraftStroke(null);
    if (!cancelled && cur && cur.points.length >= 1) {
      onInkChange(pageNumber, (prev) => [...prev, cur]);
    }
  };

  // ------------------------------------------------------------------ eraser

  const eraseAlong = (from: { x: number; y: number } | null, to: { x: number; y: number }) => {
    const strokes = inkStrokesRef.current;
    if (strokes.length === 0) return;
    const radius = ERASER_BASE_RADIUS;
    const removed = new Set<string>();
    for (const s of strokes) {
      const strokeRadius = Math.max(radius, (s.width * width) / 2 + 10);
      const pts = s.points;
      if (pts.length === 0) continue;
      if (pts.length === 1) {
        const hx = pts[0].x * width;
        const hy = pts[0].y * height;
        const a = from ?? to;
        if (distPointToSegment(hx, hy, a.x, a.y, to.x, to.y) <= strokeRadius) removed.add(s.id);
        continue;
      }
      let hit = false;
      for (let i = 1; i < pts.length && !hit; i++) {
        const ax = pts[i - 1].x * width;
        const ay = pts[i - 1].y * height;
        const bx = pts[i].x * width;
        const by = pts[i].y * height;
        if (from) {
          // Segment vs swept segment: sample endpoints of both strokes.
          hit =
            distPointToSegment(to.x, to.y, ax, ay, bx, by) <= strokeRadius ||
            distPointToSegment(from.x, from.y, ax, ay, bx, by) <= strokeRadius ||
            distPointToSegment(ax, ay, from.x, from.y, to.x, to.y) <= strokeRadius ||
            distPointToSegment(bx, by, from.x, from.y, to.x, to.y) <= strokeRadius;
        } else {
          hit = distPointToSegment(to.x, to.y, ax, ay, bx, by) <= strokeRadius;
        }
      }
      if (hit) removed.add(s.id);
    }
    if (removed.size > 0) {
      onInkChange(pageNumber, (prev) => prev.filter((s) => !removed.has(s.id)));
    }
  };

  const startErase = (e: ReactPointerEvent) => {
    if (toolRef.current !== 'eraser') return;
    if (e.button !== 0 && e.pointerType !== 'pen') return;
    e.preventDefault();
    closeHoverBar();
    const lp = localPoint(e.clientX, e.clientY);
    const p = { x: clamp(lp.x, 0, lp.w), y: clamp(lp.y, 0, lp.h) };
    eraseAlong(null, p);
    const el = e.currentTarget as Element;
    erasingRef.current = { pointerId: e.pointerId, last: p, captureEl: el };
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* noop */
    }
  };

  const moveErase = (e: ReactPointerEvent): boolean => {
    const state = erasingRef.current;
    if (!state || state.pointerId !== e.pointerId) return false;
    if (toolRef.current !== 'eraser') return false;
    const lp = localPoint(e.clientX, e.clientY);
    const p = { x: clamp(lp.x, 0, lp.w), y: clamp(lp.y, 0, lp.h) };
    eraseAlong(state.last, p);
    state.last = p;
    return true;
  };

  const endErase = (e: ReactPointerEvent) => {
    const state = erasingRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    erasingRef.current = null;
    try {
      state.captureEl.releasePointerCapture(e.pointerId);
    } catch {
      /* noop */
    }
  };

  // ------------------------------------------------------- root pointer flow

  const handleOverlayPointerDown = (e: ReactPointerEvent) => {
    const activeTool = toolRef.current;

    // Crop action bubble & bars must remain clickable.
    if ((e.target as Element).closest('[data-crop-bar]')) return;

    if (activeTool === 'eraser') {
      startErase(e);
      return;
    }
    if (activeTool === 'crop') {
      if (e.button !== 0 && e.pointerType !== 'pen') return;
      e.preventDefault();
      closeHoverBar();
      setPreviewCrop(null);
      const lp = localPoint(e.clientX, e.clientY);
      const start = { x: clamp(lp.x, 0, lp.w), y: clamp(lp.y, 0, lp.h) };
      cropStartRef.current = start;
      const r = { x: start.x, y: start.y, w: 0, h: 0 };
      cropRectRef.current = r;
      setCropRect(r);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* noop */
      }
      return;
    }

    // select
    if (e.pointerType === 'pen') return;
    const layer = textLayerRef.current;
    const onText = !!layer && (e.target === layer || layer.contains(e.target as Node));
    if (onText) {
      const lp = localPoint(e.clientX, e.clientY);
      selectStartRef.current = { x: lp.x, y: lp.y };
      selectActiveRef.current = true;
      const bar = hoverBarRef.current;
      if (bar && !bar.pinnedFor) closeHoverBar();
      return;
    }
    // Clicking elsewhere dismisses transient UI.
    closeHoverBar();
    setPreviewCrop(null);
    if (cropRectRef.current || cropStartRef.current) {
      cropStartRef.current = null;
      cropRectRef.current = null;
      setCropRect(null);
    }
  };

  const handleOverlayPointerMove = (e: ReactPointerEvent) => {
    const activeTool = toolRef.current;
    if (activeTool === 'eraser') {
      moveErase(e);
      return;
    }
    if (activeTool === 'crop') {
      const start = cropStartRef.current;
      if (!start) return;
      const lp = localPoint(e.clientX, e.clientY);
      const cur = { x: clamp(lp.x, 0, lp.w), y: clamp(lp.y, 0, lp.h) };
      const next: PlainRect = {
        x: Math.min(start.x, cur.x),
        y: Math.min(start.y, cur.y),
        w: Math.abs(cur.x - start.x),
        h: Math.abs(cur.y - start.y),
      };
      cropRectRef.current = next;
      setCropRect(next);
    }
  };

  const handleOverlayPointerUp = (e: ReactPointerEvent) => {
    const activeTool = toolRef.current;
    if (activeTool === 'eraser') {
      endErase(e);
      return;
    }
    if (activeTool === 'crop') {
      const start = cropStartRef.current;
      cropStartRef.current = null;
      if (!start) return;
      try {
        (e.currentTarget as Element).releasePointerCapture(e.pointerId);
      } catch {
        /* noop */
      }
      const lp = localPoint(e.clientX, e.clientY);
      const cur = { x: clamp(lp.x, 0, lp.w), y: clamp(lp.y, 0, lp.h) };
      finalizeCrop({
        x: Math.min(start.x, cur.x),
        y: Math.min(start.y, cur.y),
        w: Math.abs(cur.x - start.x),
        h: Math.abs(cur.y - start.y),
      });
      return;
    }
    if (selectActiveRef.current) {
      selectActiveRef.current = false;
      selectStartRef.current = null;
      scheduleSelectionCheck();
    }
  };

  const handleOverlayPointerCancel = (e: ReactPointerEvent) => {
    const activeTool = toolRef.current;
    if (activeTool === 'eraser') {
      endErase(e);
      return;
    }
    if (activeTool === 'crop') {
      cropStartRef.current = null;
      cropRectRef.current = null;
      setCropRect(null);
    }
    selectActiveRef.current = false;
    selectStartRef.current = null;
  };

  // ------------------------------------------------------------------ root

  const handleRootPointerDown = (e: ReactPointerEvent) => {
    const activeTool = toolRef.current;
    if (activeTool === 'pen' || activeTool === 'highlighter') {
      beginInk(e);
      return;
    }
    if (activeTool === 'select') {
      if ((e.target as Element).closest('[data-hover-bar], [data-sel-handle]')) return;
      if ((e.target as Element).closest('[data-excerpt-box]')) return;
      if (e.pointerType === 'pen') {
        // Stylus drag-scrolls & long-press-selects via PdfWorkspace in select mode.
        closeHoverBar(true);
        return;
      }
      const lp = localPoint(e.clientX, e.clientY);
      selectStartRef.current = { x: lp.x, y: lp.y };
      selectActiveRef.current = true;
      closeHoverBar(true);
    }
  };

  const handleRootPointerMove = (e: ReactPointerEvent) => {
    const activeTool = toolRef.current;
    if (activeTool === 'pen' || activeTool === 'highlighter') {
      moveInk(e);
    }
  };

  const handleRootPointerUp = (e: ReactPointerEvent) => {
    const activeTool = toolRef.current;
    if (activeTool === 'pen' || activeTool === 'highlighter') {
      endInk(e, false);
      return;
    }
    if (activeTool === 'select' && selectActiveRef.current) {
      selectActiveRef.current = false;
      selectStartRef.current = null;
      scheduleSelectionCheck();
    }
  };

  const handleRootPointerCancel = (e: ReactPointerEvent) => {
    const activeTool = toolRef.current;
    if (activeTool === 'pen' || activeTool === 'highlighter') {
      endInk(e, true);
    }
  };

  const handleExcerptClick = (ex: Excerpt, ev: React.MouseEvent) => {
    ev.stopPropagation();
    onSelectExcerpt(ex.id);
    const rect = ex.anchor.rect;
    if (toolRef.current !== 'select' || !rect) return;
    const r = pxRect(rect);
    const placement: 'above' | 'below' = r.top > 64 ? 'above' : 'below';
    const left = clamp(r.left + r.width / 2, 150, Math.max(150, width - 150));
    const top =
      placement === 'above'
        ? Math.max(52, r.top)
        : Math.min(Math.max(52, height - 52), r.top + r.height);
    clearHoverTimer();
    setHoverBar({
      rect,
      text: (ex.text || '').replace(/\s+/g, ' ').trim() || '（未命名摘录）',
      left,
      top,
      placement,
      hovered: true,
      pinnedFor: ex.id,
    });
  };

  // ------------------------------------------------------------------ derived

  const vbW = 1000;
  const vbH = useMemo(() => {
    const aspect = width / Math.max(1, height);
    return Math.max(1, Math.round(1000 / aspect));
  }, [width, height]);

  const renderedStrokes = useMemo(() => {
    const list = draftStroke ? [...inkStrokes, draftStroke] : inkStrokes;
    const out: Array<{ stroke: InkStroke; d: string }> = [];
    for (const s of list) {
      const d = strokePathCached(s, vbW, vbH);
      if (d) out.push({ stroke: s, d });
    }
    return out;
  }, [inkStrokes, draftStroke, vbW, vbH]);

  const pageExcerpts = useMemo(
    () => excerpts.filter((ex) => ex.anchor.docId === docId && ex.anchor.page === pageNumber && ex.anchor.rect),
    [excerpts, docId, pageNumber]
  );

  const isEmptyScannedHint = tool === 'select' && textLayerReady && !hasTextLayer;

  const eraserCursor = `url("data:image/svg+xml,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><circle cx="16" cy="16" r="11" fill="rgba(255,255,255,0.55)" stroke="#334155" stroke-width="2"/></svg>'
  )}") 16 16, cell`;

  const overlayCursor =
    tool === 'pen' || tool === 'highlighter'
      ? 'crosshair'
      : tool === 'crop'
        ? 'crosshair'
        : tool === 'eraser'
          ? eraserCursor
          : 'default';

  const overlayTouchAction =
    tool === 'eraser' || tool === 'crop' ? 'none' : 'auto';

  const rootTouchAction =
    (tool === 'pen' || tool === 'highlighter') && !stylusOnly ? 'none' : 'pinch-zoom';

  // In select / pen / highlighter modes the crop/eraser overlay MUST pass pointer
  // events straight through so PDF.js textLayer receives native mouse drag selection!
  const overlayPassThrough =
    tool === 'select' || tool === 'pen' || tool === 'highlighter';

  const previewRect = previewCrop ? previewCrop.rect : null;
  const bubbleLeft = previewRect
    ? clamp(previewRect.x + previewRect.w / 2, 126, Math.max(126, width - 126))
    : 0;
  const bubbleBelow = previewRect ? previewRect.y + previewRect.h + 88 < height : true;
  const bubbleTop = previewRect
    ? bubbleBelow
      ? previewRect.y + previewRect.h + 10
      : Math.max(8, previewRect.y - 10)
    : 0;

  return (
    <div
      ref={rootRef}
      data-pdf-page={pageNumber}
      className={`relative ${tool === 'select' ? 'select-text' : 'select-none'} ${
        isDark ? 'text-slate-200' : 'text-neutral-800'
      }`}
      style={{ width, height, touchAction: rootTouchAction }}
      onPointerDown={handleRootPointerDown}
      onPointerMove={handleRootPointerMove}
      onPointerUp={handleRootPointerUp}
      onPointerCancel={handleRootPointerCancel}
    >
      {/* Paper sheet */}
      <div
        onClick={handlePaperRecallTap}
        className={`relative overflow-hidden rounded-[2px] ${
          filter === 'dark' ? 'bg-[#1b1b1e]' : 'bg-white'
        } ${
          isDark
            ? 'shadow-[0_4px_20px_rgba(0,0,0,0.5)]'
            : 'shadow-[0_2px_12px_rgba(0,0,0,0.06)]'
        }`}
        style={{ width, height }}
      >
        <canvas
          ref={canvasRef}
          className={`pointer-events-none block ${
            filter === 'dark'
              ? pdfDarkStyle === 'soft-dim'
                ? 'pdf-filter-dark-dim'
                : 'pdf-filter-dark'
              : `pdf-filter-${filter}`
          } transition-opacity duration-150 ${
            canvasReady ? 'opacity-100' : 'opacity-0'
          }`}
          style={{ width, height, backgroundColor: isDark ? DARK_CANVAS_BG : LIGHT_CANVAS_BG }}
        />

        {!canvasReady && (
          <div
            className={`absolute inset-0 flex items-center justify-center text-[11px] tracking-wide ${
              isDark ? 'bg-slate-800/70 text-slate-400' : 'bg-neutral-100 text-neutral-400'
            }`}
          >
            <span>正在渲染第 {pageNumber} 页…</span>
          </div>
        )}

        {/* Zotero-style highlight fills, thick colored underlines & MarginNote Recall masks */}
        <div className={`pointer-events-none absolute inset-0 ${recallMode ? 'z-[8]' : 'z-[4]'}`}>
          {pageExcerpts.map((ex) => {
            const rect = ex.anchor.rect;
            if (!rect) return null;
            const isSel = selectedExcerptId === ex.id;
            const isUnderline = ex.style === 'underline';
            const lineRects =
              ex.anchor.rects && ex.anchor.rects.length > 0 ? ex.anchor.rects : [rect];
            const matchesRecall =
              recallMode && shouldOccludeExcerptInDoc(ex, effectiveRecallConfig);
            const isRevealed = Boolean(revealedExcerptIds?.has(ex.id));
            const isActiveRevealed = matchesRecall && isRevealed && activeRevealedExcerptId === ex.id;

            // MarginNote Recall Mode: opaque frosted occlusion blocks that hide underlying text/crops
            if (matchesRecall && !isRevealed) {
              const rgb = toRgb(ex.color);
              const maskBg =
                filter === 'dark'
                  ? `color-mix(in srgb, ${rgb} 34%, #2b2b31)`
                  : `color-mix(in srgb, ${rgb} 36%, #e7e7ec)`;
              const maskBorder =
                filter === 'dark'
                  ? `color-mix(in srgb, ${rgb} 58%, #484852)`
                  : `color-mix(in srgb, ${rgb} 56%, #c8c8d0)`;
              const firstPx = pxRect(lineRects[0]);
              return (
                <div key={ex.id} className="group/rc pointer-events-none">
                  {lineRects.map((lr, li) => {
                    const r = pxRect(lr);
                    return (
                      <button
                        key={`${ex.id}-rc-${li}`}
                        type="button"
                        data-excerpt-box
                        aria-label="点击揭开回忆内容"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onToggleRevealExcerpt?.(ex.id);
                        }}
                        onPointerDown={(ev) => ev.stopPropagation()}
                        className="recall-pdf-mask pointer-events-auto absolute block cursor-pointer rounded-[4px] border transition-opacity hover:opacity-95 focus:outline-none"
                        style={{
                          left: Math.max(0, r.left - 1.5),
                          top: Math.max(0, r.top - 1.5),
                          width: r.width + 3,
                          height: r.height + 3,
                          backgroundColor: maskBg,
                          borderColor: maskBorder,
                          boxShadow:
                            filter === 'dark'
                              ? '0 1px 4px rgba(0,0,0,0.35)'
                              : '0 1px 3px rgba(0,0,0,0.08)',
                        }}
                      />
                    );
                  })}
                  {effectiveRecallConfig.aiHintEnabled && onOpenRecallHint && (
                    <button
                      type="button"
                      data-recall-control
                      data-tip="AI 渐进提示"
                      data-tip-pos="top"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onOpenRecallHint(ex);
                      }}
                      onPointerDown={(ev) => ev.stopPropagation()}
                      className="pointer-events-auto absolute z-[2] flex h-[20px] w-[20px] items-center justify-center rounded-full bg-amber-500 text-white opacity-0 shadow-md transition-opacity group-hover/rc:opacity-100 focus:opacity-100"
                      style={{
                        left: clamp(firstPx.left + firstPx.width - 10, 4, Math.max(4, width - 24)),
                        top: Math.max(2, firstPx.top - 10),
                      }}
                    >
                      <Lightbulb size={11} />
                    </button>
                  )}
                </div>
              );
            }

            const revealedAnchorPx = pxRect(lineRects[0]);
            const revealedPill = isActiveRevealed ? (
              <div
                data-recall-control
                onClick={(ev) => ev.stopPropagation()}
                onPointerDown={(ev) => ev.stopPropagation()}
                className={`pointer-events-auto absolute z-[12] flex items-center gap-1 rounded-full border px-2 py-1 text-[10.5px] shadow-xl ${
                  isDark
                    ? 'updf-glass-sheet-dark border-white/15 text-[#ececf0]'
                    : 'updf-glass-sheet-light border-black/10 text-[#1c1c1e]'
                }`}
                style={{
                  left: clamp(revealedAnchorPx.left, 8, Math.max(8, width - 275)),
                  top:
                    revealedAnchorPx.top > 38
                      ? revealedAnchorPx.top - 34
                      : Math.min(height - 34, revealedAnchorPx.top + revealedAnchorPx.height + 6),
                }}
              >
                {onRateExcerptFsrs && (
                  <>
                    {(
                      [
                        { r: 1 as ReviewRating, label: '重来', cls: 'text-rose-500 hover:bg-rose-500/15' },
                        { r: 2 as ReviewRating, label: '模糊', cls: 'text-amber-500 hover:bg-amber-500/15' },
                        { r: 3 as ReviewRating, label: '记住', cls: 'text-emerald-500 hover:bg-emerald-500/15' },
                        { r: 4 as ReviewRating, label: '秒懂', cls: 'text-sky-500 hover:bg-sky-500/15' },
                      ]
                    ).map((b) => (
                      <button
                        key={b.r}
                        type="button"
                        onClick={() => {
                          setRatedExcerptBanner((prev) => ({ ...prev, [ex.id]: b.r }));
                          void onRateExcerptFsrs(ex, b.r);
                        }}
                        className={`rounded-full px-1.5 py-0.5 font-medium transition-colors ${b.cls} ${
                          ratedExcerptBanner[ex.id] === b.r ? 'ring-1 ring-current' : ''
                        }`}
                      >
                        {b.label}
                      </button>
                    ))}
                    <span className="h-3 w-px bg-current opacity-15" />
                  </>
                )}
                {onOpenFeynman && (
                  <button
                    type="button"
                    onClick={() => onOpenFeynman(ex)}
                    className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-medium text-[#7463ff] hover:bg-[#7463ff]/15"
                  >
                    <PenTool size={10} />
                    <span>费曼</span>
                  </button>
                )}
                {onToggleRevealExcerpt && (
                  <button
                    type="button"
                    onClick={() => onToggleRevealExcerpt(ex.id)}
                    className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 opacity-70 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
                  >
                    <EyeOff size={10} />
                    <span>盖回</span>
                  </button>
                )}
              </div>
            ) : null;

            const onBoxClick = (ev: React.MouseEvent) => {
              if (matchesRecall && onToggleRevealExcerpt) {
                ev.stopPropagation();
                onToggleRevealExcerpt(ex.id);
                return;
              }
              handleExcerptClick(ex, ev);
            };

            if (isUnderline) {
              return (
                <div key={ex.id} className="pointer-events-none">
                  {lineRects.map((lr, li) => {
                    const r = pxRect(lr);
                    return (
                      <button
                        key={`${ex.id}-ul-${li}`}
                        type="button"
                        data-excerpt-box
                        aria-label={matchesRecall ? '点击重新遮挡' : `下划线摘录：${ex.text || '未命名'}`}
                        onClick={onBoxClick}
                        onPointerDown={(ev) => {
                          if (toolRef.current === 'crop') return;
                          ev.stopPropagation();
                        }}
                        className={`absolute block bg-transparent focus:outline-none ${
                          tool === 'select' || matchesRecall ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'
                        }`}
                        style={{
                          left: r.left,
                          top: r.top,
                          width: r.width,
                          height: r.height,
                        }}
                      >
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-0 bottom-0 block rounded-full"
                          style={{
                            height: isSel ? 2.2 : 1.8,
                            backgroundColor: ex.color,
                            opacity: isSel ? 0.65 : 0.48,
                          }}
                        />
                      </button>
                    );
                  })}
                  {revealedPill}
                </div>
              );
            }

            const r = pxRect(rect);
            return (
              <div key={ex.id} className="pointer-events-none">
                <button
                  type="button"
                  data-excerpt-box
                  aria-label={matchesRecall ? '点击重新遮挡' : `摘录：${ex.text || '未命名'}`}
                  onClick={onBoxClick}
                  onPointerDown={(ev) => {
                    if (toolRef.current === 'crop') return;
                    ev.stopPropagation();
                  }}
                  className={`absolute block rounded-[2px] transition-opacity duration-150 focus:outline-none ${
                    tool === 'select' || matchesRecall ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'
                  }`}
                  style={{
                    left: r.left,
                    top: r.top,
                    width: r.width,
                    height: r.height,
                    backgroundColor: `color-mix(in srgb, ${toRgb(ex.color)} ${
                      filter === 'dark'
                        ? isSel
                          ? '34%'
                          : '24%'
                        : isSel
                          ? '24%'
                          : '16%'
                    }, transparent)`,
                    mixBlendMode: filter === 'dark' ? 'screen' : 'multiply',
                    ...(matchesRecall
                      ? { borderBottom: `1.5px dashed color-mix(in srgb, ${toRgb(ex.color)} 65%, transparent)` }
                      : {}),
                  }}
                />
                {revealedPill}
              </div>
            );
          })}

          {/* Hand-drawn Highlighter Ink Stroke Occlusion Masks (when 荧光笔 recall toggle is on) */}
          {recallMode &&
            effectiveRecallConfig.hideHighlights &&
            inkStrokes
              .filter(
                (st) =>
                  st.tool === 'highlighter' &&
                  st.points.length > 0 &&
                  (!effectiveRecallConfig.colorFilter ||
                    st.color.toLowerCase() === effectiveRecallConfig.colorFilter.toLowerCase())
              )
              .map((st) => {
                const isRevealedInk = revealedInkIds.has(st.id);
                if (isRevealedInk) return null;
                let minX = 1;
                let maxX = 0;
                let minY = 1;
                let maxY = 0;
                for (const pt of st.points) {
                  if (pt.x < minX) minX = pt.x;
                  if (pt.x > maxX) maxX = pt.x;
                  if (pt.y < minY) minY = pt.y;
                  if (pt.y > maxY) maxY = pt.y;
                }
                const padX = Math.max(0.008, st.width * 0.9);
                const padY = Math.max(0.01, st.width * 1.1);
                const boxPx = pxRect({
                  x: Math.max(0, minX - padX),
                  y: Math.max(0, minY - padY),
                  w: Math.min(1, maxX - minX + padX * 2),
                  h: Math.min(1, maxY - minY + padY * 2),
                });
                const rgb = toRgb(st.color);
                return (
                  <button
                    key={`ink-rc-${st.id}`}
                    type="button"
                    data-recall-control
                    aria-label="点击揭开荧光笔重点"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      setRevealedInkIds((prev) => {
                        const next =
                          effectiveRecallConfig.afterRevealMode === 'auto-rehide-prev'
                            ? new Set<string>()
                            : new Set(prev);
                        next.add(st.id);
                        return next;
                      });
                    }}
                    onPointerDown={(ev) => ev.stopPropagation()}
                    className="pointer-events-auto absolute block cursor-pointer rounded-[4px] border"
                    style={{
                      left: boxPx.left,
                      top: boxPx.top,
                      width: Math.max(18, boxPx.width),
                      height: Math.max(14, boxPx.height),
                      backgroundColor:
                        filter === 'dark'
                          ? `color-mix(in srgb, ${rgb} 36%, #2b2b31)`
                          : `color-mix(in srgb, ${rgb} 38%, #e7e7ec)`,
                      borderColor: `color-mix(in srgb, ${rgb} 60%, transparent)`,
                    }}
                  />
                );
              })}

          {/* Temporary Tap-Paragraph-to-Cover Frosted Masks */}
          {recallMode &&
            tempParaMasks.map((pm) => {
              const r = pxRect(pm.rect);
              return (
                <div
                  key={pm.id}
                  data-recall-control
                  onClick={(ev) => {
                    ev.stopPropagation();
                    setTempParaMasks((prev) =>
                      prev.map((m) =>
                        m.id === pm.id
                          ? { ...m, covered: !m.covered }
                          : effectiveRecallConfig.afterRevealMode === 'auto-rehide-prev' && pm.covered
                            ? { ...m, covered: true }
                            : m
                      )
                    );
                  }}
                  onContextMenu={(ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    setTempParaMasks((prev) => prev.filter((m) => m.id !== pm.id));
                  }}
                  onPointerDown={(ev) => ev.stopPropagation()}
                  className={`pointer-events-auto absolute flex cursor-pointer items-center justify-center rounded-[6px] border text-[11px] font-medium transition-all ${
                    pm.covered
                      ? filter === 'dark'
                        ? 'border-white/20 bg-[#2a2a33]/95 text-[#c7c2ff] shadow-md'
                        : 'border-black/15 bg-[#e6e6ee]/95 text-[#5b4ce8] shadow-xs'
                      : 'border-dashed border-[#7463ff]/55 bg-transparent text-transparent hover:bg-[#7463ff]/8'
                  }`}
                  style={{
                    left: r.left,
                    top: r.top,
                    width: r.width,
                    height: r.height,
                  }}
                >
                  {pm.covered && (
                    <span className="pointer-events-none select-none opacity-80">
                      临时遮罩 · 点击揭开（右键移除）
                    </span>
                  )}
                </div>
              );
            })}
        </div>

        {/* PDF.js text layer (select mode only — receives direct mouse drag selection!) */}
        <div
          ref={textLayerRef}
          className={`pdf-text-layer z-[3] ${textLayerReady ? '' : 'invisible'}`}
          style={{
            display: tool === 'select' ? undefined : 'none',
            pointerEvents: tool === 'select' ? 'auto' : 'none',
          }}
        />

        {/* perfect-freehand vector ink layer */}
        <svg
          className="pointer-events-none absolute inset-0 z-[4]"
          width={width}
          height={height}
          viewBox={`0 0 ${vbW} ${vbH}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {renderedStrokes.map(({ stroke, d }) => {
            const darkInvertedInk =
              filter === 'dark' &&
              stroke.tool === 'pen' &&
              stroke.color.toLowerCase() === '#1c1917'
                ? '#e6e6eb'
                : stroke.color;
            return (
              <path
                key={stroke.id}
                d={d}
                fill={darkInvertedInk}
                fillOpacity={stroke.opacity}
                fillRule="nonzero"
                stroke="none"
                style={
                  stroke.tool === 'highlighter'
                    ? { mixBlendMode: filter === 'dark' ? 'screen' : 'multiply' }
                    : undefined
                }
              />
            );
          })}
        </svg>

        {/* Backlink jump pulse */}
        {pulse && (
          <div
            key={pulse.key}
            className="animate-backlink-pulse pointer-events-none absolute z-[6] rounded-[3px] ring-2 ring-amber-400"
            style={
              pulse.rect
                ? (() => {
                    const r = pxRect(pulse.rect);
                    return {
                      left: r.left,
                      top: r.top,
                      width: r.width,
                      height: r.height,
                      backgroundColor: 'rgba(251, 191, 36, 0.16)',
                    };
                  })()
                : { inset: 0, backgroundColor: 'rgba(251, 191, 36, 0.08)' }
            }
          />
        )}

        {/* Interaction overlay: owns crop/eraser/selection pointer flow */}
        <div
          ref={overlayRef}
          className="absolute inset-0 z-[5]"
          style={{
            touchAction: overlayTouchAction,
            cursor: overlayPassThrough ? undefined : overlayCursor,
            pointerEvents: overlayPassThrough ? 'none' : 'auto',
          }}
          onPointerDown={handleOverlayPointerDown}
          onPointerMove={handleOverlayPointerMove}
          onPointerUp={handleOverlayPointerUp}
          onPointerCancel={handleOverlayPointerCancel}
        >
          {/* Crop marquee */}
          {tool === 'crop' && cropRect && cropRect.w > 0 && cropRect.h > 0 && (
            <div className="pointer-events-none absolute inset-0">
              <div
                className="absolute border-[1.5px] border-sky-500 bg-sky-400/10"
                style={{ left: cropRect.x, top: cropRect.y, width: cropRect.w, height: cropRect.h }}
              >
                <span className="absolute -left-[1.5px] -top-[1.5px] h-2 w-2 rounded-[1px] bg-white ring-1 ring-sky-500" />
                <span className="absolute -right-[1.5px] -top-[1.5px] h-2 w-2 rounded-[1px] bg-white ring-1 ring-sky-500" />
                <span className="absolute -bottom-[1.5px] -left-[1.5px] h-2 w-2 rounded-[1px] bg-white ring-1 ring-sky-500" />
                <span className="absolute -bottom-[1.5px] -right-[1.5px] h-2 w-2 rounded-[1px] bg-white ring-1 ring-sky-500" />
                <span className="absolute -top-6 left-0 whitespace-nowrap rounded bg-sky-600 px-1.5 py-0.5 text-[10px] font-medium leading-none text-white shadow">
                  {Math.round(cropRect.w)} × {Math.round(cropRect.h)}
                </span>
              </div>
            </div>
          )}

          {/* Crop action bubble */}
          {tool === 'crop' && previewCrop && !cropRect && (
            <CropBubble
              previewUrl={previewCrop.url}
              initialText={previewCrop.text}
              defaultStyle={annotationStyle}
              width={previewCrop.rect.w}
              height={previewCrop.rect.h}
              left={bubbleLeft}
              top={bubbleTop}
              below={bubbleBelow}
              isDark={isDark}
              onSave={(color, text, style, isTitleOnly) =>
                void submitCropExcerpt(color, false, text, style, isTitleOnly)
              }
              onCard={(color, text, style, isTitleOnly) =>
                void submitCropExcerpt(color, true, text, style, isTitleOnly)
              }
              onAskAi={
                onAskAiWithCrop
                  ? (text) => {
                      onAskAiWithCrop({
                        imageDataUrl: previewCrop.url,
                        text: text || previewCrop.text || '',
                        page: pageNumber,
                      });
                      setPreviewCrop(null);
                    }
                  : undefined
              }
              onCancel={() => setPreviewCrop(null)}
            />
          )}
        </div>

        {/* Custom draggable selection handles (work seamlessly with stylus & finger, zero native ActionMode needed) */}
        {tool === 'select' &&
          !hoverBar?.pinnedFor &&
          (() => {
            const rects = liveSelRects ?? hoverBar?.rects;
            if (!rects || rects.length === 0) return null;
            const first = pxRect(rects[0]);
            const last = pxRect(rects[rects.length - 1]);
            const startX = first.left;
            const startTop = first.top;
            const startH = Math.max(12, first.height);
            const endX = last.left + last.width;
            const endTop = last.top;
            const endH = Math.max(12, last.height);
            return (
              <>
                {/* Start handle (left edge stem + top knob) */}
                <div
                  data-sel-handle="start"
                  style={{
                    left: Math.max(-10, startX - 18),
                    top: Math.max(0, startTop - 20),
                    width: 36,
                    height: startH + Math.min(24, Math.max(4, startTop)),
                    touchAction: 'none',
                  }}
                  onPointerDown={(e) => beginSelHandleDrag('start', e)}
                  onPointerMove={moveSelHandleDrag}
                  onPointerUp={endSelHandleDrag}
                  onPointerCancel={endSelHandleDrag}
                  className="absolute z-[21] flex cursor-ew-resize flex-col items-center"
                >
                  <span
                    className={`mt-0.5 h-[13px] w-[13px] shrink-0 rounded-full border-2 border-white bg-[#6d5dfc] shadow-md transition-transform ${
                      draggingHandle === 'start' ? 'scale-125' : ''
                    }`}
                  />
                  <span className="w-[2px] flex-1 rounded-full bg-[#6d5dfc]" />
                </div>

                {/* End handle (right edge stem + bottom knob) */}
                <div
                  data-sel-handle="end"
                  style={{
                    left: Math.min(width - 26, endX - 18),
                    top: endTop - 2,
                    width: 36,
                    height: Math.min(height - Math.max(0, endTop - 2), endH + 24),
                    touchAction: 'none',
                  }}
                  onPointerDown={(e) => beginSelHandleDrag('end', e)}
                  onPointerMove={moveSelHandleDrag}
                  onPointerUp={endSelHandleDrag}
                  onPointerCancel={endSelHandleDrag}
                  className="absolute z-[21] flex cursor-ew-resize flex-col items-center"
                >
                  <span className="w-[2px] flex-1 rounded-full bg-[#6d5dfc]" />
                  <span
                    className={`mb-0.5 h-[13px] w-[13px] shrink-0 rounded-full border-2 border-white bg-[#6d5dfc] shadow-md transition-transform ${
                      draggingHandle === 'end' ? 'scale-125' : ''
                    }`}
                  />
                </div>
              </>
            );
          })()}

        {/* Zotero-style text selection & existing highlight annotation popover */}
        {tool === 'select' && hoverBar && !draggingHandle && (
          <TextHoverBar
            state={hoverBar}
            defaultStyle={annotationStyle}
            existingExcerpt={
              hoverBar.pinnedFor
                ? excerpts.find((e) => e.id === hoverBar.pinnedFor) ?? null
                : null
            }
            isDark={isDark}
            onEnter={() => {
              const cur = hoverBarRef.current;
              if (cur && !cur.hovered) setHoverBar({ ...cur, hovered: true });
            }}
            onLeave={() => {
              const cur = hoverBarRef.current;
              if (!cur) return;
              if (cur.pinnedFor) {
                setHoverBar({ ...cur, hovered: false, pinnedFor: null });
              } else {
                setHoverBar({ ...cur, hovered: false });
              }
            }}
            onExcerpt={(color, opts) => void submitTextExcerpt(color, opts)}
            onDeleteExisting={
              hoverBar.pinnedFor && onDeleteExcerpt
                ? () => {
                    const id = hoverBar.pinnedFor!;
                    closeHoverBar();
                    void onDeleteExcerpt(id);
                  }
                : undefined
            }
            onQuickCardExisting={
              hoverBar.pinnedFor && onQuickTitleCard
                ? () => {
                    const targetEx = excerpts.find((e) => e.id === hoverBar.pinnedFor);
                    if (targetEx) {
                      closeHoverBar();
                      void onQuickTitleCard(targetEx);
                    }
                  }
                : undefined
            }
            onSaveVocabCard={
              onSaveVocabCard
                ? (res) =>
                    onSaveVocabCard(res, {
                      docId,
                      docTitle,
                      page: pageNumber,
                    })
                : undefined
            }
            onDismiss={() => closeHoverBar(true)}
          />
        )}

        {isEmptyScannedHint && pageExcerpts.length === 0 && !hoverBar && (
          <div
            className={`pointer-events-none absolute bottom-2 left-1/2 z-[7] -translate-x-1/2 rounded-full px-2.5 py-1 text-[10px] ${
              isDark
                ? 'bg-slate-900/80 text-slate-300 ring-1 ring-slate-700'
                : 'bg-white/90 text-neutral-500 ring-1 ring-neutral-200'
            }`}
          >
            该页无可选文字层（扫描件）· 请用「框选截图」摘录
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Zotero × MarginNote frosted floating annotation bar:
// 5 colors + As-Title + Add Title/Note + Quick Flashcard + Edit existing highlight
// ---------------------------------------------------------------------------
function TextHoverBar(props: {
  state: HoverBarState;
  defaultStyle: 'highlight' | 'underline';
  existingExcerpt: Excerpt | null;
  isDark: boolean;
  onEnter: () => void;
  onLeave: () => void;
  onExcerpt: (
    color: string,
    opts?: {
      createCard?: boolean;
      title?: string;
      isTitleOnly?: boolean;
      comment?: string;
      style?: 'highlight' | 'underline';
    }
  ) => void;
  onDeleteExisting?: () => void;
  onQuickCardExisting?: () => void;
  onSaveVocabCard?: (result: TranslateLookupResult) => Promise<void>;
  onDismiss: () => void;
}) {
  const {
    state,
    defaultStyle,
    existingExcerpt,
    isDark,
    onEnter,
    onExcerpt,
    onDeleteExisting,
    onQuickCardExisting,
    onSaveVocabCard,
    onDismiss,
  } = props;

  const [expandEditor, setExpandEditor] = useState(Boolean(existingExcerpt));
  const [showLookup, setShowLookup] = useState(
    () => !existingExcerpt && loadAutoTranslatePref() && isForeignLanguageText(state.text)
  );
  const [pickedColor, setPickedColor] = useState(
    existingExcerpt?.color || ZOTERO_COLORS[0].hex
  );
  const [pickedStyle, setPickedStyle] = useState<'highlight' | 'underline'>(
    existingExcerpt?.style || defaultStyle
  );
  const [titleVal, setTitleVal] = useState(existingExcerpt?.title || '');
  const [commentVal, setCommentVal] = useState(existingExcerpt?.comment || '');
  const [asTitle, setAsTitle] = useState(Boolean(existingExcerpt?.isTitleOnly));
  const [copiedSelection, setCopiedSelection] = useState(false);

  const activePreset = findColorPreset(pickedColor);

  const copySelectedText = async () => {
    try {
      await navigator.clipboard.writeText(state.text);
      setCopiedSelection(true);
      window.setTimeout(() => setCopiedSelection(false), 1200);
    } catch {
      // ignore
    }
  };

  const submitCurrent = (
    colorOverride?: string,
    createCard = false,
    styleOverride?: 'highlight' | 'underline'
  ) => {
    const col = colorOverride || pickedColor;
    onExcerpt(col, {
      createCard,
      style: styleOverride ?? pickedStyle,
      title: asTitle ? state.text : titleVal,
      isTitleOnly: asTitle,
      comment: commentVal,
    });
  };

  return (
    <div
      data-hover-bar
      onPointerEnter={onEnter}
      onPointerDown={(e) => e.stopPropagation()}
      className={`absolute z-[22] -translate-x-1/2 rounded-[14px] border p-2 ${
        state.placement === 'above' ? '-translate-y-full' : ''
      } ${
        isDark ? 'updf-glass-sheet-dark text-[#ececf0]' : 'updf-glass-sheet-light text-[#1c1c1e]'
      }`}
      style={{
        left: state.left,
        top: state.placement === 'above' ? Math.max(8, state.top - 10) : state.top + 10,
        minWidth: expandEditor ? 276 : undefined,
      }}
    >
      {/* Row 1: [正文 | 标题] Mode Pill + 5 Colors + Copy + Highlight/Underline + Detail + Card */}
      <div className="flex items-center gap-1">
        {/* Super clear Content vs Title segmented toggle */}
        <div
          className={`inline-flex h-6 shrink-0 items-center rounded-[7px] p-0.5 text-[10.5px] font-medium ${
            isDark ? 'bg-white/[0.07]' : 'bg-black/[0.06]'
          }`}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setAsTitle(false);
            }}
            className={`h-5 rounded-[5px] px-1.5 transition-colors ${
              !asTitle
                ? isDark
                  ? 'bg-white/[0.18] text-white'
                  : 'bg-white text-[#1c1c1e] shadow-xs'
                : 'opacity-65 hover:opacity-100'
            }`}
          >
            正文
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setAsTitle(true);
            }}
            className={`h-5 rounded-[5px] px-1.5 transition-colors ${
              asTitle ? 'updf-ai-btn' : 'opacity-65 hover:opacity-100'
            }`}
          >
            标题
          </button>
        </div>

        <span className={`mx-0.5 h-4 w-px ${isDark ? 'bg-white/12' : 'bg-black/12'}`} />

        {ZOTERO_COLORS.map((c) => {
          const active = pickedColor.toLowerCase() === c.hex.toLowerCase();
          return (
            <button
              key={c.hex}
              type="button"
              data-tip={asTitle ? `标题·${c.meaning}` : c.meaning}
              data-tip-pos="top"
              aria-label={c.meaning}
              onClick={(e) => {
                e.stopPropagation();
                setPickedColor(c.hex);
                if (!expandEditor) {
                  submitCurrent(c.hex, false);
                } else if (existingExcerpt) {
                  submitCurrent(c.hex, false);
                }
              }}
              className={`flex h-6 w-6 items-center justify-center rounded-full transition-transform duration-100 hover:scale-110 active:scale-95 ${
                active && expandEditor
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
          );
        })}

        <span className={`mx-0.5 h-4 w-px ${isDark ? 'bg-white/12' : 'bg-black/12'}`} />

        {/* Copy selected text */}
        <button
          type="button"
          data-tip={copiedSelection ? '已复制' : '复制文本'}
          data-tip-pos="top"
          aria-label="复制文本"
          onClick={(e) => {
            e.stopPropagation();
            void copySelectedText();
          }}
          className={`flex h-6 w-6 items-center justify-center rounded-[7px] transition-colors ${
            isDark
              ? 'bg-white/[0.08] text-[#e5e5ea] hover:bg-white/[0.15]'
              : 'bg-black/[0.06] text-[#1c1c1e] hover:bg-black/[0.11]'
          }`}
        >
          {copiedSelection ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
        </button>

        {/* Instant Translate & Dictionary Lookup */}
        <button
          type="button"
          data-tip="查词翻译"
          data-tip-pos="top"
          aria-label="查词翻译"
          onClick={(e) => {
            e.stopPropagation();
            setShowLookup((v) => !v);
          }}
          className={`flex h-6 w-6 items-center justify-center rounded-[7px] transition-colors ${
            showLookup
              ? 'updf-ai-btn'
              : isDark
                ? 'bg-white/[0.08] text-[#e5e5ea] hover:bg-white/[0.15]'
                : 'bg-black/[0.06] text-[#1c1c1e] hover:bg-black/[0.11]'
          }`}
        >
          <Languages className="h-3.5 w-3.5" />
        </button>

        {/* Pronounce / Speak Selected Text */}
        <button
          type="button"
          data-tip="朗读选中"
          data-tip-pos="top"
          aria-label="朗读选中文本"
          onClick={(e) => {
            e.stopPropagation();
            speakSingleText(state.text);
          }}
          className={`flex h-6 w-6 items-center justify-center rounded-[7px] transition-colors ${
            isDark
              ? 'bg-white/[0.08] text-[#e5e5ea] hover:bg-white/[0.15]'
              : 'bg-black/[0.06] text-[#1c1c1e] hover:bg-black/[0.11]'
          }`}
        >
          <Volume2 className="h-3.5 w-3.5" />
        </button>

        {/* Toggle Highlight vs Thick Colored Underline */}
        <button
          type="button"
          data-tip={pickedStyle === 'underline' ? '切换高亮' : '切换下划线'}
          data-tip-pos="top"
          aria-label={pickedStyle === 'underline' ? '下划线' : '高亮'}
          onClick={(e) => {
            e.stopPropagation();
            const next = pickedStyle === 'underline' ? 'highlight' : 'underline';
            setPickedStyle(next);
            if (existingExcerpt) {
              submitCurrent(pickedColor, false, next);
            }
          }}
          className={`flex h-6 w-6 items-center justify-center rounded-[7px] transition-colors ${
            pickedStyle === 'underline'
              ? 'updf-ai-btn'
              : isDark
                ? 'bg-white/[0.08] text-[#e5e5ea] hover:bg-white/[0.15]'
                : 'bg-black/[0.06] text-[#1c1c1e] hover:bg-black/[0.11]'
          }`}
        >
          {pickedStyle === 'underline' ? (
            <Underline className="h-3 w-3" />
          ) : (
            <Highlighter className="h-3 w-3" />
          )}
        </button>

        {/* Expand inline Title + Comment + Color Legend editor */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setExpandEditor((v) => !v);
          }}
          className={`flex h-6 items-center gap-1 rounded-[7px] px-2 text-[11px] font-medium transition-colors ${
            expandEditor
              ? isDark
                ? 'bg-white/[0.16] text-white'
                : 'bg-black/[0.12] text-black'
              : isDark
                ? 'bg-white/[0.08] text-[#e5e5ea] hover:bg-white/[0.15]'
                : 'bg-black/[0.06] text-[#1c1c1e] hover:bg-black/[0.11]'
          }`}
        >
          <PenLine className="h-3 w-3" />
          <span>批注</span>
        </button>

        {/* Quick Flashcard */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (existingExcerpt && onQuickCardExisting) {
              onQuickCardExisting();
            } else {
              submitCurrent(pickedColor, true);
            }
          }}
          className={`flex h-6 items-center gap-1 rounded-[7px] px-2 text-[11px] font-medium transition-colors ${
            isDark
              ? 'bg-white/[0.08] text-[#e5e5ea] hover:bg-white/[0.15]'
              : 'bg-black/[0.06] text-[#1c1c1e] hover:bg-black/[0.11]'
          }`}
        >
          <Layers className="h-3 w-3" />
          <span>制卡</span>
        </button>

        {existingExcerpt && onDeleteExisting && (
          <button
            type="button"
            aria-label="删除高亮"
            onClick={(e) => {
              e.stopPropagation();
              onDeleteExisting();
            }}
            className="flex h-6 w-6 items-center justify-center rounded-full opacity-65 hover:bg-rose-500/15 hover:text-rose-500 hover:opacity-100"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}

        <button
          type="button"
          aria-label="取消"
          onClick={(e) => {
            e.stopPropagation();
            onDismiss();
          }}
          className="flex h-6 w-6 items-center justify-center rounded-full opacity-60 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Instant Dictionary & Translation Card (auto-opens on foreign words) */}
      {showLookup && (
        <LookupPopoverCard
          sourceText={state.text}
          isDark={isDark}
          onSaveAsNote={(summary) => {
            onExcerpt(pickedColor, {
              style: pickedStyle,
              title: asTitle ? state.text : titleVal,
              isTitleOnly: asTitle,
              comment: commentVal ? `${commentVal}\n${summary}` : summary,
            });
          }}
          onSaveAsVocabCard={onSaveVocabCard}
        />
      )}

      {/* Row 2: Annotation Details — Semantic Color Legend + Mindmap Title + Note */}
      {expandEditor && (
        <div className="mt-2 space-y-2 border-t border-black/[0.07] pt-2 dark:border-white/[0.08]">
          {/* Active Color Meaning Banner + 5-Role Quick Picker */}
          <div
            className={`rounded-[9px] px-2.5 py-2 ${
              isDark ? 'bg-white/[0.04]' : 'bg-black/[0.03]'
            }`}
          >
            <div className="flex items-center gap-2 text-[11.5px]">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: activePreset.hex }}
              />
              <span className="font-semibold">{activePreset.meaning}</span>
              <span className={isDark ? 'text-[#8e8e93]' : 'text-[#6e6e73]'}>
                · {activePreset.detail}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {ZOTERO_COLORS.map((c) => {
                const selected = activePreset.hex.toLowerCase() === c.hex.toLowerCase();
                return (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPickedColor(c.hex);
                    }}
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] transition-colors ${
                      selected
                        ? isDark
                          ? 'bg-white/[0.16] font-medium text-white'
                          : 'bg-white font-medium text-[#1c1c1e] shadow-xs'
                        : isDark
                          ? 'text-[#98989d] hover:bg-white/[0.07]'
                          : 'text-[#636366] hover:bg-black/[0.05]'
                    }`}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: c.hex }}
                    />
                    <span>{c.meaning}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {!asTitle && (
            <input
              type="text"
              value={titleVal}
              onChange={(e) => setTitleVal(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitCurrent();
              }}
              placeholder="给脑图卡片加个标题（可选，用于考标题制卡）…"
              className={`h-[28px] w-full rounded-[7px] border px-2 text-[11.5px] font-medium outline-none ${
                isDark
                  ? 'border-white/[0.1] bg-[#1a1a1f] text-white placeholder:text-[#6e6e73] focus:border-[#7463ff]/70'
                  : 'border-black/[0.1] bg-white text-[#1c1c1e] placeholder:text-[#98989d] focus:border-[#6d5dfc]/70'
              }`}
            />
          )}
          <textarea
            value={commentVal}
            onChange={(e) => setCommentVal(e.target.value)}
            rows={2}
            placeholder="写下你的批注想法…"
            className={`w-full resize-none rounded-[7px] border px-2 py-1.5 text-[11.5px] leading-relaxed outline-none ${
              isDark
                ? 'border-white/[0.1] bg-[#1a1a1f] text-[#e5e5ea] placeholder:text-[#6e6e73] focus:border-[#7463ff]/70'
                : 'border-black/[0.1] bg-white text-[#1c1c1e] placeholder:text-[#98989d] focus:border-[#6d5dfc]/70'
            }`}
          />
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                submitCurrent();
              }}
              className="updf-ai-btn inline-flex h-[26px] items-center gap-1 rounded-[7px] px-3 text-[11px] font-medium"
            >
              <Check className="h-3 w-3" />
              <span>{existingExcerpt ? '更新批注' : '高亮并入脑图'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Crop action bubble: One-click Local RapidOCR + 5 colors + Save / Flashcard
// ---------------------------------------------------------------------------
function CropBubble(props: {
  previewUrl: string;
  initialText?: string;
  defaultStyle: 'highlight' | 'underline';
  width: number;
  height: number;
  left: number;
  top: number;
  below: boolean;
  isDark: boolean;
  onSave: (color: string, text?: string, style?: 'highlight' | 'underline', isTitleOnly?: boolean) => void;
  onCard: (color: string, text?: string, style?: 'highlight' | 'underline', isTitleOnly?: boolean) => void;
  onAskAi?: (text?: string) => void;
  onCancel: () => void;
}) {
  const {
    previewUrl,
    initialText = '',
    defaultStyle,
    width,
    height,
    left,
    top,
    below,
    isDark,
    onSave,
    onCard,
    onAskAi,
    onCancel,
  } = props;
  const [color, setColor] = useState(ZOTERO_COLORS[0].hex);
  const [style, setStyle] = useState<'highlight' | 'underline'>(defaultStyle);
  const [asTitle, setAsTitle] = useState(false);
  const [ocrText, setOcrText] = useState(initialText);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrDone, setOcrDone] = useState(false);
  const [ocrErr, setOcrErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleRunOcr = async () => {
    setOcrBusy(true);
    setOcrErr(null);
    try {
      const res = await api.ocrImage(previewUrl);
      setOcrText(res.text || '');
      setOcrDone(true);
      if (!res.text) setOcrErr('未识别到文字，可放大页面后重选');
    } catch (err) {
      setOcrErr(err instanceof Error ? err.message : '本地 OCR 识别失败');
    } finally {
      setOcrBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!ocrText.trim()) return;
    try {
      await navigator.clipboard.writeText(ocrText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  return (
    <div
      data-crop-bar
      onPointerDown={(e) => e.stopPropagation()}
      className={`absolute z-[21] w-[280px] rounded-[18px] border p-3 ${
        isDark ? 'updf-glass-sheet-dark text-[#f2f2f7]' : 'updf-glass-sheet-light text-[#1c1c1e]'
      }`}
      style={{ left, top, transform: `translate(-50%, ${below ? '0' : '-100%'})` }}
    >
      <div className="flex items-center gap-2">
        <div
          className={`h-12 w-12 shrink-0 overflow-hidden rounded-[6px] border ${
            isDark ? 'border-white/10 bg-[#1c1c1e]' : 'border-black/10 bg-white'
          }`}
        >
          <img src={previewUrl} alt="选区预览" className="h-full w-full object-cover" draggable={false} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1 text-[11px] font-medium">
            <ImagePlus className="h-3.5 w-3.5 shrink-0 opacity-70" />
            <span>扫描框选</span>
            <span className={`ml-auto text-[10px] tabular-nums ${isDark ? 'text-[#8e8e93]' : 'text-[#7a7a7e]'}`}>
              {Math.round(width)}×{Math.round(height)}
            </span>
          </div>
          <div className="mt-1.5 flex items-center gap-1">
            {ZOTERO_COLORS.map((c) => {
              const active = color === c.hex;
              return (
                <button
                  key={c.hex}
                  type="button"
                  aria-label={c.name}
                  onClick={() => setColor(c.hex)}
                  className={`relative flex h-5 w-5 items-center justify-center rounded-full transition-transform hover:scale-110 ${
                    active ? (isDark ? 'ring-1 ring-white' : 'ring-1 ring-black/70') : ''
                  }`}
                >
                  <span
                    className="h-3.5 w-3.5 rounded-full border border-black/15"
                    style={{ backgroundColor: c.hex }}
                  />
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setAsTitle((v) => !v)}
              className={`ml-auto inline-flex h-5 items-center gap-0.5 rounded-[5px] px-1.5 text-[10px] font-medium transition-colors ${
                asTitle
                  ? 'updf-ai-btn'
                  : isDark
                    ? 'bg-white/[0.08] text-[#d1d1d6]'
                    : 'bg-black/[0.06] text-[#3a3a3c]'
              }`}
            >
              <Heading className="h-2.5 w-2.5" />
              <span>{asTitle ? '标题' : '正文'}</span>
            </button>
            <button
              type="button"
              onClick={() => setStyle((s) => (s === 'underline' ? 'highlight' : 'underline'))}
              className={`inline-flex h-5 items-center gap-0.5 rounded-[5px] px-1.5 text-[10px] font-medium transition-colors ${
                style === 'underline'
                  ? 'updf-ai-btn'
                  : isDark
                    ? 'bg-white/[0.08] text-[#d1d1d6]'
                    : 'bg-black/[0.06] text-[#3a3a3c]'
              }`}
            >
              <Underline className="h-2.5 w-2.5" />
              <span>{style === 'underline' ? '底线' : '涂色'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Live editable OCR result area once recognized */}
      {(ocrDone || ocrText) && (
        <div className="mt-2">
          <div className="mb-1 flex items-center justify-between text-[10px] opacity-70">
            <span>{ocrDone ? '本地 OCR 识别结果（可编辑）' : '已提取文本'}</span>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 hover:bg-black/10 dark:hover:bg-white/10"
            >
              {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              {copied ? '已复制' : '复制'}
            </button>
          </div>
          <textarea
            value={ocrText}
            onChange={(e) => setOcrText(e.target.value)}
            rows={3}
            className={`w-full resize-none rounded-[6px] border px-2 py-1 text-[11px] leading-relaxed outline-none ${
              isDark
                ? 'border-white/10 bg-[#1a1a1c] text-[#e5e5e7]'
                : 'border-black/10 bg-white text-[#1d1d1f]'
            }`}
          />
        </div>
      )}

      {ocrErr && <div className="mt-1.5 text-[10px] text-red-500">{ocrErr}</div>}

      <div className="mt-2.5 flex items-center gap-1.5">
        <button
          type="button"
          disabled={ocrBusy}
          onClick={() => void handleRunOcr()}
          className={`flex items-center justify-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-medium transition-all disabled:opacity-50 ${
            isDark ? 'bg-white text-black hover:bg-white/90' : 'bg-[#1c1c1e] text-white hover:bg-[#333336]'
          }`}
        >
          {ocrBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <ScanText className="h-3 w-3" />}
          {ocrBusy ? '识别中' : ocrDone ? '重识' : '一键识字'}
        </button>
        <button
          type="button"
          onClick={() => onSave(color, ocrText, style, asTitle)}
          className={`flex flex-1 items-center justify-center gap-1 rounded-[7px] px-2 py-1.5 text-[11px] font-medium transition-colors ${
            isDark
              ? 'bg-white/10 text-[#e5e5e7] hover:bg-white/15'
              : 'bg-black/[0.07] text-[#1d1d1f] hover:bg-black/[0.12]'
          }`}
        >
          <Save className="h-3 w-3" />
          保存
        </button>
        <button
          type="button"
          onClick={() => onCard(color, ocrText, style, asTitle)}
          className={`flex items-center justify-center gap-1 rounded-[7px] px-2 py-1.5 text-[11px] font-medium transition-colors ${
            isDark
              ? 'bg-white/10 text-[#e5e5e7] hover:bg-white/15'
              : 'bg-black/[0.07] text-[#1d1d1f] hover:bg-black/[0.12]'
          }`}
        >
          <Sparkles className="h-3 w-3" />
          制卡
        </button>
        {onAskAi && (
          <button
            type="button"
            onClick={() => onAskAi(ocrText)}
            className="updf-ai-btn flex items-center justify-center gap-1 rounded-[7px] px-2 py-1.5 text-[11px] font-medium transition-all"
          >
            问 AI
          </button>
        )}
        <button
          type="button"
          aria-label="取消"
          onClick={onCancel}
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] opacity-60 transition-opacity hover:opacity-100`}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

export default PdfPageLayer;
