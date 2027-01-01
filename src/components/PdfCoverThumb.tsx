import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { FileText } from 'lucide-react';
import { api } from '../api/client';
import { isStandaloneMobileRuntime } from '../platform/mobileApiAdapter';
import { pushCoverThumbnailToWidget } from '../platform/androidWidgets';
import type { DocFormat, UiTheme } from '../../shared/types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

// Global in-memory cover cache so switching tabs renders covers in 0ms
const coverCache = new Map<string, string>();
const inflightMap = new Map<string, Promise<string | null>>();

// Concurrency limiter (1 at a time on mobile/tablet so scrolling 30+ PDFs stays 60fps; 2 on desktop)
const MAX_CONCURRENT = isStandaloneMobileRuntime() ? 1 : 2;
let activeCount = 0;
const waitQueue: Array<() => void> = [];

function acquireSlot(): Promise<void> {
  if (activeCount < MAX_CONCURRENT) {
    activeCount += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waitQueue.push(() => {
      activeCount += 1;
      resolve();
    });
  });
}

function releaseSlot() {
  activeCount = Math.max(0, activeCount - 1);
  const next = waitQueue.shift();
  if (next) next();
}

async function renderCoverDataUrl(
  studySetId: string,
  docId: string,
  cacheKey: string
): Promise<string | null> {
  const existing = coverCache.get(cacheKey);
  if (existing) return existing;

  const inflight = inflightMap.get(cacheKey);
  if (inflight) return inflight;

  const task = (async () => {
    // Fast path: check persistent IndexedDB thumbnail cache first (0ms PDF decode on Android!)
    try {
      const persisted = await api.getCachedThumb(cacheKey);
      if (persisted) {
        coverCache.set(cacheKey, persisted);
        return persisted;
      }
    } catch {
      // ignore
    }

    await acquireSlot();
    let doc: pdfjsLib.PDFDocumentProxy | null = null;
    const isMobile = isStandaloneMobileRuntime();
    try {
      const url = await api.resolvePdfUrl(studySetId, docId);
      if (!url) return null;
      const loadingTask = pdfjsLib.getDocument({
        url,
        rangeChunkSize: 65536 * 2,
        disableAutoFetch: true,
        disableStream: false,
      });
      doc = await loadingTask.promise;
      const page = await doc.getPage(1);
      const baseViewport = page.getViewport({ scale: 1 });
      const targetWidth = isMobile ? 240 : 320;
      const scale = Math.max(0.2, Math.min(1.6, targetWidth / Math.max(1, baseViewport.width)));
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return null;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: ctx, viewport }).promise;
      const dataUrl = canvas.toDataURL('image/jpeg', isMobile ? 0.78 : 0.84);
      coverCache.set(cacheKey, dataUrl);
      void api.saveCachedThumb(cacheKey, dataUrl);
      void pushCoverThumbnailToWidget(docId, dataUrl);

      // Release canvas backing store immediately
      canvas.width = 0;
      canvas.height = 0;
      return dataUrl;
    } catch {
      return null;
    } finally {
      if (doc) {
        try {
          await doc.destroy();
        } catch {
          // ignore
        }
      }
      if (isMobile) {
        // Yield briefly on Android so touch events & animations stay responsive between renders
        await new Promise((r) => window.setTimeout(r, 40));
      }
      releaseSlot();
      inflightMap.delete(cacheKey);
    }
  })();

  inflightMap.set(cacheKey, task);
  return task;
}

export interface PdfCoverThumbProps {
  studySetId: string;
  docId: string;
  docSize: number;
  title: string;
  format?: DocFormat;
  hasCover?: boolean;
  theme: UiTheme;
  className?: string;
}

const FORMAT_BADGE: Record<DocFormat, { label: string; color: string; tintLight: string; tintDark: string }> = {
  pdf: { label: 'PDF', color: '#de6464', tintLight: '#fdf2f2', tintDark: '#2b2224' },
  epub: { label: 'EPUB', color: '#52a675', tintLight: '#f1f8f4', tintDark: '#1f2a24' },
  docx: { label: 'DOCX', color: '#4a90d9', tintLight: '#f0f6fc', tintDark: '#1e2630' },
  md: { label: 'MD', color: '#967adc', tintLight: '#f5f2fc', tintDark: '#262230' },
  txt: { label: 'TXT', color: '#787880', tintLight: '#f4f4f6', tintDark: '#252528' },
  html: { label: 'HTML', color: '#e6b84c', tintLight: '#fcf8ee', tintDark: '#2b271e' },
};

export default function PdfCoverThumb({
  studySetId,
  docId,
  docSize,
  title,
  format = 'pdf',
  hasCover = false,
  theme,
  className = '',
}: PdfCoverThumbProps) {
  const dark = theme === 'dark';
  const isPdf = format === 'pdf';
  const cacheKey = `${studySetId}:${docId}:${docSize}:${format}`;
  const [src, setSrc] = useState<string | null>(() => {
    if (!isPdf) return hasCover ? api.getDocCoverUrl(studySetId, docId) : null;
    return coverCache.get(cacheKey) ?? null;
  });
  const [failed, setFailed] = useState(false);
  const [visible, setVisible] = useState<boolean>(() => !isPdf || coverCache.has(cacheKey));
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isPdf) {
      setSrc(hasCover ? api.getDocCoverUrl(studySetId, docId) : null);
      setFailed(false);
      setVisible(true);
      return;
    }
    const cached = coverCache.get(cacheKey);
    if (cached) {
      setSrc(cached);
      setFailed(false);
      setVisible(true);
      return;
    }
    setSrc(null);
    setFailed(false);

    const el = boxRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }

    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: '200px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [cacheKey, isPdf, hasCover, studySetId, docId]);

  useEffect(() => {
    if (!isPdf || !visible || src) return;
    let cancelled = false;
    void renderCoverDataUrl(studySetId, docId, cacheKey).then((dataUrl) => {
      if (cancelled) return;
      if (dataUrl) {
        setSrc(dataUrl);
      } else {
        setFailed(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isPdf, visible, src, studySetId, docId, cacheKey]);

  const badge = FORMAT_BADGE[format] ?? FORMAT_BADGE.pdf;

  return (
    <div
      ref={boxRef}
      className={`relative aspect-[3/4] w-full overflow-hidden rounded-[8px] border transition-all duration-200 ${
        dark
          ? 'border-white/10 bg-[#26262a] shadow-[0_4px_14px_rgba(0,0,0,0.4)]'
          : 'border-black/[0.06] bg-white shadow-[0_3px_12px_rgba(0,0,0,0.07)]'
      } ${className}`}
      style={!isPdf && (!src || failed) ? { backgroundColor: dark ? badge.tintDark : badge.tintLight } : undefined}
    >
      {src && !failed ? (
        <img
          src={src}
          alt={title}
          loading="lazy"
          draggable={false}
          onError={() => setFailed(true)}
          className="h-full w-full select-none object-cover object-top"
        />
      ) : !isPdf ? (
        <div className="flex h-full w-full flex-col justify-between p-3 text-left">
          <span
            className="inline-flex w-fit rounded-[5px] px-1.5 py-0.5 text-[9.5px] font-bold tracking-wider text-white"
            style={{ backgroundColor: badge.color }}
          >
            {badge.label}
          </span>
          <div className="my-auto line-clamp-4 font-serif-read text-[12px] font-semibold leading-snug">
            {title}
          </div>
          <div className="h-1 w-8 rounded-full opacity-35" style={{ backgroundColor: badge.color }} />
        </div>
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-3 text-center">
          <FileText
            size={24}
            strokeWidth={1.3}
            className={dark ? 'text-[#6e6e73]' : 'text-[#a1a1aa]'}
          />
          <span
            className={`line-clamp-3 text-[11px] leading-snug ${
              dark ? 'text-[#8e8e93]' : 'text-[#71717a]'
            }`}
          >
            {failed ? title : '加载封面…'}
          </span>
        </div>
      )}

      {!isPdf && src && !failed && (
        <span
          className="pointer-events-none absolute left-2 top-2 rounded-[5px] px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-white shadow-sm"
          style={{ backgroundColor: badge.color }}
        >
          {badge.label}
        </span>
      )}

      {/* Subtle realistic left book-spine crease */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 w-[6px] bg-gradient-to-r from-black/15 via-white/15 to-transparent"
      />
    </div>
  );
}
