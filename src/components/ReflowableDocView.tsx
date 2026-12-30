import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  EyeOff,
  Highlighter,
  Languages,
  Layers,
  Lightbulb,
  Loader2,
  PenLine,
  PenTool,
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
  type ParsedDocContent,
  type ReaderFilterMode,
  type RecallConfig,
  type TranslateLookupResult,
  type UiTheme,
} from '../../shared/types';
import { api } from '../api/client';
import { DEFAULT_RECALL_CONFIG, shouldOccludeExcerptInDoc } from '../utils/recallConfig';
import type { ReviewRating } from '../utils/sm2';
import LookupPopoverCard from './LookupPopoverCard';
import {
  isForeignLanguageText,
  loadAutoTranslatePref,
  speakSingleText,
} from '../utils/speechTts';

export interface ReflowableDocViewProps {
  studySetId: string;
  docId: string;
  docTitle: string;
  initialChapter: number;
  initialScrollFraction: number;
  zoom: number;
  filter: ReaderFilterMode;
  annotationStyle: 'highlight' | 'underline';
  theme: UiTheme;
  excerpts: Excerpt[];
  selectedExcerptId: string | null;
  activeJumpTarget: ActiveJumpTarget | null;
  /** Controlled chapter index (1-based) driven by parent TOC/nav */
  requestedChapter: number | null;
  onChaptersLoaded: (chapters: Array<{ index: number; title: string }>) => void;
  onProgressChange: (chapter: number, scrollFraction: number) => void;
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
  onUpdateExcerpt?: (excerptId: string, patch: Partial<Excerpt>) => Promise<void>;
  onSaveVocabCard?: (
    result: TranslateLookupResult,
    anchor: { docId: string; docTitle: string; page: number }
  ) => Promise<void>;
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
  /** Optional typography overrides from global Settings */
  readFontFamily?: string;
  baseFontSizePx?: number;
  baseLineHeight?: number;
}

interface SelectionPopover {
  text: string;
  left: number;
  top: number;
}

/**
 * Highlights matching excerpt text snippets inside rendered chapter HTML
 * without breaking HTML tags (operates on DOM text nodes directly).
 */
function applyHighlightsToDom(
  container: HTMLElement,
  chapterExcerpts: Excerpt[],
  selectedExcerptId: string | null,
  onClickExcerpt: (ex: Excerpt) => void,
  recallOpts?: {
    enabled: boolean;
    config: RecallConfig;
    revealedIds?: Set<string>;
    isDarkPaper: boolean;
    onOpenHint?: (ex: Excerpt) => void;
  }
) {
  // Remove previous marks first
  const existing = container.querySelectorAll('mark[data-sr-excerpt]');
  existing.forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  });

  if (chapterExcerpts.length === 0) return;

  for (const ex of chapterExcerpts) {
    const needle = (ex.text || '').replace(/\s+/g, ' ').trim();
    if (needle.length < 2) continue;

    // Collect current text nodes
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    let cur = walker.nextNode();
    while (cur) {
      if (cur.nodeValue && cur.nodeValue.trim().length > 0) {
        nodes.push(cur as Text);
      }
      cur = walker.nextNode();
    }

    // Build normalized concatenated text with node map
    const snippet = needle.slice(0, 80);
    for (const textNode of nodes) {
      const val = textNode.nodeValue || '';
      const idx = val.indexOf(snippet);
      if (idx === -1) continue;
      const matchLen = Math.min(needle.length, val.length - idx);
      const range = document.createRange();
      range.setStart(textNode, idx);
      range.setEnd(textNode, idx + matchLen);

      const mark = document.createElement('mark');
      mark.dataset.srExcerpt = ex.id;
      const isSel = ex.id === selectedExcerptId;
      const preset = findColorPreset(ex.color);
      const matchesRecall = Boolean(
        recallOpts?.enabled && shouldOccludeExcerptInDoc(ex, recallOpts.config)
      );
      const isRevealed = Boolean(recallOpts?.revealedIds?.has(ex.id));

      mark.style.cursor = 'pointer';
      mark.style.borderRadius = '3px';
      if (matchesRecall && !isRevealed) {
        mark.className = 'recall-reflow-hidden';
        mark.style.backgroundColor = recallOpts?.isDarkPaper
          ? `color-mix(in srgb, ${preset.hex} 34%, #2d2d34)`
          : `color-mix(in srgb, ${preset.hex} 36%, #e5e5ea)`;
        mark.style.boxShadow = `inset 0 0 0 1px color-mix(in srgb, ${preset.hex} 55%, transparent)`;
        if (recallOpts?.config.aiHintEnabled && recallOpts?.onOpenHint) {
          mark.addEventListener('contextmenu', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            recallOpts.onOpenHint?.(ex);
          });
        }
      } else {
        mark.className = matchesRecall ? 'recall-reflow-revealed' : '';
        mark.style.color = 'inherit';
        if (ex.style === 'underline') {
          mark.style.backgroundColor = 'transparent';
          mark.style.borderBottom = `${isSel ? '2.2px' : '1.8px'} solid color-mix(in srgb, ${preset.hex} ${isSel ? '68%' : '50%'}, transparent)`;
          mark.style.paddingBottom = '1px';
        } else {
          mark.style.backgroundColor = `color-mix(in srgb, ${preset.hex} ${isSel ? '26%' : '18%'}, transparent)`;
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

export default function ReflowableDocView({
  studySetId,
  docId,
  docTitle,
  initialChapter,
  initialScrollFraction,
  zoom,
  filter,
  annotationStyle,
  theme,
  excerpts,
  selectedExcerptId,
  activeJumpTarget,
  requestedChapter,
  onChaptersLoaded,
  onProgressChange,
  onSelectExcerpt,
  onCreateExcerpt,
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
  readFontFamily,
  baseFontSizePx = 17,
  baseLineHeight = 1.85,
}: ReflowableDocViewProps) {
  const isDark = theme === 'dark';

  const effectiveRecallConfig: RecallConfig = useMemo(
    () => ({
      ...DEFAULT_RECALL_CONFIG,
      ...(recallConfig ?? {}),
      ...(recallConfig ? {} : { colorFilter: recallColorFilter }),
    }),
    [recallConfig, recallColorFilter]
  );

  const [content, setContent] = useState<ParsedDocContent | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [chapterIndex, setChapterIndex] = useState(Math.max(1, initialChapter || 1));
  const [serifFont, setSerifFont] = useState(true);

  const [popover, setPopover] = useState<SelectionPopover | null>(null);
  const [asTitle, setAsTitle] = useState(false);
  const [pickedStyle, setPickedStyle] = useState<'highlight' | 'underline'>(annotationStyle);
  const [pickedColor, setPickedColor] = useState(ZOTERO_COLORS[0].hex);
  const [expandNote, setExpandNote] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [commentDraft, setCommentDraft] = useState('');
  const [copiedSel, setCopiedSel] = useState(false);
  const [showLookup, setShowLookup] = useState(false);

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const articleRef = useRef<HTMLDivElement | null>(null);
  const restoredForDocRef = useRef<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const chapterIndexRef = useRef(chapterIndex);
  chapterIndexRef.current = chapterIndex;

  useEffect(() => {
    setPickedStyle(annotationStyle);
  }, [annotationStyle]);

  // Fetch parsed chapters for EPUB / DOCX / MD / TXT / HTML
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setContent(null);
    setPopover(null);
    restoredForDocRef.current = null;

    api
      .getDocContent(studySetId, docId)
      .then((res) => {
        if (cancelled) return;
        setContent(res);
        const total = Math.max(1, res.chapters.length);
        const startChap = Math.min(total, Math.max(1, initialChapter || 1));
        setChapterIndex(startChap);
        onChaptersLoaded(res.chapters.map((c) => ({ index: c.index, title: c.title })));
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : '无法解析该文档');
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studySetId, docId]);

  // Sync external chapter jump (TOC / bottom pager)
  useEffect(() => {
    if (!content || requestedChapter === null) return;
    const target = Math.min(content.chapters.length, Math.max(1, requestedChapter));
    if (target !== chapterIndex) {
      setChapterIndex(target);
      setPopover(null);
      requestAnimationFrame(() => {
        if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedChapter]);

  // Sync backlink jump (from Mindmap / Annotations / Flashcards)
  useEffect(() => {
    if (!activeJumpTarget || !content || activeJumpTarget.docId !== docId) return;
    const target = Math.min(content.chapters.length, Math.max(1, activeJumpTarget.page || 1));
    setChapterIndex(target);
    window.setTimeout(() => {
      const container = articleRef.current;
      if (!container) return;
      if (activeJumpTarget.excerptId) {
        const mark = container.querySelector<HTMLElement>(
          `mark[data-sr-excerpt="${activeJumpTarget.excerptId}"]`
        );
        if (mark) {
          mark.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
      }
      if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
    }, 60);
  }, [activeJumpTarget, content, docId]);

  const activeChapter = useMemo(() => {
    if (!content || content.chapters.length === 0) return null;
    return content.chapters[Math.min(content.chapters.length - 1, Math.max(0, chapterIndex - 1))];
  }, [content, chapterIndex]);

  const chapterExcerpts = useMemo(
    () => excerpts.filter((e) => e.anchor.docId === docId && (e.anchor.page || 1) === chapterIndex),
    [excerpts, docId, chapterIndex]
  );

  // Restore exact initial scroll position once the chapter renders
  useEffect(() => {
    if (!activeChapter || restoredForDocRef.current === docId) return;
    restoredForDocRef.current = docId;
    requestAnimationFrame(() => {
      const el = scrollerRef.current;
      if (!el) return;
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      if (initialScrollFraction > 0 && maxScroll > 0) {
        el.scrollTop = Math.round(maxScroll * Math.min(0.98, initialScrollFraction));
      }
    });
  }, [activeChapter, docId, initialScrollFraction]);

  // Render chapter HTML and apply live highlights/underlines & Recall occlusion masks
  useEffect(() => {
    const el = articleRef.current;
    if (!el || !activeChapter) return;
    el.innerHTML = activeChapter.html;
    const isDarkPaper = filter === 'dark' || isDark;
    applyHighlightsToDom(
      el,
      chapterExcerpts,
      selectedExcerptId,
      (ex) => {
        if (
          recallMode &&
          onToggleRevealExcerpt &&
          shouldOccludeExcerptInDoc(ex, effectiveRecallConfig)
        ) {
          onToggleRevealExcerpt(ex.id);
        } else {
          onSelectExcerpt(ex.id);
        }
      },
      {
        enabled: recallMode,
        config: effectiveRecallConfig,
        revealedIds: revealedExcerptIds,
        isDarkPaper,
        onOpenHint: onOpenRecallHint,
      }
    );

    // Optional "没摘录的段落（点一下盖住）" interactive paragraph masks
    if (recallMode && effectiveRecallConfig.tapParagraphToCover) {
      const blocks = Array.from(el.querySelectorAll<HTMLElement>('p, li, blockquote'));
      for (const blk of blocks) {
        if (blk.querySelector('mark[data-sr-excerpt]')) continue;
        if ((blk.textContent || '').trim().length < 4) continue;
        blk.classList.add('recall-para-selectable');
        blk.addEventListener('click', (ev) => {
          const sel = window.getSelection();
          if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;
          ev.stopPropagation();
          blk.classList.toggle('recall-para-masked');
        });
      }
    }
  }, [
    activeChapter,
    chapterExcerpts,
    selectedExcerptId,
    onSelectExcerpt,
    recallMode,
    effectiveRecallConfig,
    recallResetNonce,
    revealedExcerptIds,
    onToggleRevealExcerpt,
    onOpenRecallHint,
    filter,
    isDark,
  ]);

  // Persist reading progress smoothly on scroll + flush on unmount
  const emitProgressNow = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
    const frac = Math.min(1, Math.max(0, Math.round((el.scrollTop / maxScroll) * 1000) / 1000));
    onProgressChange(chapterIndexRef.current, frac);
  }, [onProgressChange]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      emitProgressNow();
    };
  }, [emitProgressNow]);

  const handleScroll = () => {
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      emitProgressNow();
    }, 450);
  };

  // Detect text selection -> show Zotero × MarginNote floating bar
  const inspectSelection = useCallback(() => {
    const sel = window.getSelection();
    const article = articleRef.current;
    const scroller = scrollerRef.current;
    if (!sel || sel.isCollapsed || !article || !scroller || sel.rangeCount === 0) {
      return;
    }
    const range = sel.getRangeAt(0);
    if (!article.contains(range.commonAncestorContainer)) return;
    const text = sel.toString().replace(/\s+/g, ' ').trim();
    if (!text) return;

    const rect = range.getBoundingClientRect();
    const sRect = scroller.getBoundingClientRect();
    const left = Math.min(
      Math.max(160, rect.left - sRect.left + rect.width / 2),
      Math.max(160, sRect.width - 160)
    );
    const top = Math.max(56, rect.top - sRect.top + scroller.scrollTop - 10);

    setAsTitle(false);
    setExpandNote(false);
    setTitleDraft('');
    setCommentDraft('');
    setPickedStyle(annotationStyle);
    setShowLookup(loadAutoTranslatePref() && isForeignLanguageText(text));
    setPopover({ text, left, top });
  }, [annotationStyle]);

  const handleMouseUp = () => {
    window.setTimeout(inspectSelection, 10);
  };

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
    const text = popover.text;
    setPopover(null);
    window.getSelection()?.removeAllRanges();
    await onCreateExcerpt({
      anchor: {
        docId,
        docTitle,
        page: chapterIndex,
      },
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

  const goChapter = (next: number) => {
    if (!content) return;
    const clamped = Math.min(content.chapters.length, Math.max(1, next));
    setChapterIndex(clamped);
    setPopover(null);
    onProgressChange(clamped, 0);
    requestAnimationFrame(() => {
      if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
    });
  };

  // Paper theme synced with top scan/paper filter
  const paperStyle =
    filter === 'warm'
      ? 'bg-[#f6efe2] text-[#2b261e] border-[#e6dcc8]'
      : filter === 'dark' || isDark
        ? 'bg-[#1c1c20] text-[#e4e4e8] border-white/[0.07]'
        : 'bg-white text-[#1f1f22] border-black/[0.06]';

  const fontSizePx = Math.round(Math.min(28, Math.max(13, baseFontSizePx * (zoom / 1.25))));
  const activePreset = findColorPreset(pickedColor);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-[13px] opacity-65">
        <Loader2 size={16} className="animate-spin" />
        <span>正在解析文档排版…</span>
      </div>
    );
  }

  if (error || !content || !activeChapter) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-[13px] text-rose-400">
        <div>文档解析失败</div>
        <div className="text-[12px] opacity-80">{error || '未读取到内容'}</div>
      </div>
    );
  }

  const totalChapters = content.chapters.length;

  const paperBgOnly =
    filter === 'warm'
      ? 'bg-[#f6efe2] text-[#2b261e]'
      : filter === 'dark' || isDark
        ? 'bg-[#1c1c20] text-[#e4e4e8]'
        : 'bg-white text-[#1f1f22]';

  return (
    <div
      ref={scrollerRef}
      data-reflow-reader
      onScroll={handleScroll}
      onMouseDown={(e) => {
        if ((e.target as Element).closest('[data-reflow-bar]')) return;
        setPopover(null);
      }}
      onMouseUp={handleMouseUp}
      className={`relative h-full min-h-0 flex-1 overflow-y-auto pb-20 transition-colors ${paperBgOnly}`}
    >
      {/* Full-Width Seamless Editorial Paper Sheet */}
      <div
        className={`w-full px-5 py-7 transition-colors sm:px-10 lg:px-14 ${paperBgOnly}`}
      >
        {/* Quiet Book & Chapter Header */}
        <div className="mb-6 flex items-center justify-between gap-3 border-b border-current/10 pb-3 text-[11.5px] opacity-65">
          <span className="truncate">
            {content.title}
            {totalChapters > 1 ? ` · ${activeChapter.title}` : ''}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setSerifFont((v) => !v)}
              className="rounded px-1.5 py-0.5 text-[11px] hover:bg-black/10 dark:hover:bg-white/10"
            >
              {serifFont ? '宋体' : '黑体'}
            </button>
            <span className="tabular-nums">
              {chapterIndex} / {totalChapters}
            </span>
          </div>
        </div>

        {/* Floating Quick FSRS & Feynman Bar for the most recently revealed excerpt in Recall Mode */}
        {recallMode &&
          activeRevealedExcerptId &&
          (() => {
            const revEx = chapterExcerpts.find((e) => e.id === activeRevealedExcerptId);
            if (!revEx) return null;
            return (
              <div
                className={`sticky top-2 z-20 mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border px-3 py-2 text-[11.5px] shadow-md ${
                  isDark
                    ? 'updf-glass-sheet-dark border-white/12 text-[#ececf0]'
                    : 'updf-glass-sheet-light border-black/10 text-[#1c1c1e]'
                }`}
              >
                <span className="truncate font-medium opacity-80">
                  已揭开：「{(revEx.title || revEx.text).slice(0, 26)}…」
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
                        onClick={() => void onRateExcerptFsrs(revEx, b.r)}
                        className={`rounded-full px-2 py-0.5 font-medium ${b.cls}`}
                      >
                        {b.label}
                      </button>
                    ))}
                  {effectiveRecallConfig.aiHintEnabled && onOpenRecallHint && (
                    <button
                      type="button"
                      onClick={() => onOpenRecallHint(revEx)}
                      className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 font-medium text-amber-500 hover:bg-amber-500/15"
                    >
                      <Lightbulb size={11} />
                      <span>提示</span>
                    </button>
                  )}
                  {onOpenFeynman && (
                    <button
                      type="button"
                      onClick={() => onOpenFeynman(revEx)}
                      className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 font-medium text-[#7463ff] hover:bg-[#7463ff]/15"
                    >
                      <PenTool size={11} />
                      <span>费曼抽考</span>
                    </button>
                  )}
                  {onToggleRevealExcerpt && (
                    <button
                      type="button"
                      onClick={() => onToggleRevealExcerpt(revEx.id)}
                      className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 opacity-70 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
                    >
                      <EyeOff size={11} />
                      <span>盖回</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

        {/* Rendered Semantic Book Content */}
        <article
          ref={articleRef}
          className={`reflow-prose select-text ${serifFont ? 'font-serif-read' : ''}`}
          style={{
            ...(readFontFamily ? { fontFamily: readFontFamily } : {}),
            fontSize: `${fontSizePx}px`,
            lineHeight: baseLineHeight,
          }}
        />

        {/* Bottom Prev / Next Chapter Bar */}
        {totalChapters > 1 && (
          <div className="mt-10 flex items-center justify-between border-t border-current/10 pt-5 text-[12.5px]">
            <button
              type="button"
              disabled={chapterIndex <= 1}
              onClick={() => goChapter(chapterIndex - 1)}
              className="inline-flex items-center gap-1 rounded-[8px] px-3 py-1.5 font-medium hover:bg-black/[0.06] disabled:opacity-30 dark:hover:bg-white/[0.08]"
            >
              <ChevronLeft size={15} />
              <span>上一章</span>
            </button>
            <span className="text-[11.5px] tabular-nums opacity-60">
              第 {chapterIndex} / {totalChapters} 章
            </span>
            <button
              type="button"
              disabled={chapterIndex >= totalChapters}
              onClick={() => goChapter(chapterIndex + 1)}
              className="inline-flex items-center gap-1 rounded-[8px] px-3 py-1.5 font-medium hover:bg-black/[0.06] disabled:opacity-30 dark:hover:bg-white/[0.08]"
            >
              <span>下一章</span>
              <ChevronRight size={15} />
            </button>
          </div>
        )}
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
          <div className="flex items-center gap-1">
            {/* [正文 | 标题] */}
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

            <span className={`mx-0.5 h-4 w-px ${isDark ? 'bg-white/12' : 'bg-black/12'}`} />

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

            <span className={`mx-0.5 h-4 w-px ${isDark ? 'bg-white/12' : 'bg-black/12'}`} />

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
                  anchor: {
                    docId,
                    docTitle,
                    page: chapterIndex,
                  },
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
                        page: chapterIndex,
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
