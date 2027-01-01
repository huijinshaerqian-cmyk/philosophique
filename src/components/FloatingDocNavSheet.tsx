import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  FileUp,
  Layers,
  Loader2,
  Minus,
  MoreHorizontal,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  findColorPreset,
  type BacklinkAnchor,
  type Excerpt,
  type StudySet,
  type UiTheme,
} from '../../shared/types';
import PdfCoverThumb from './PdfCoverThumb';
import { formatReadingTime } from '../utils/readingTime';

export interface FloatingOutlineItem {
  id: string;
  title: string;
  dest: string | unknown[] | null;
  items: FloatingOutlineItem[];
  page?: number;
}

export type FloatingNavTab = 'toc' | 'pages' | 'cards';

export interface FloatingDocNavSheetProps {
  open: boolean;
  activeTab: FloatingNavTab;
  onChangeTab: (tab: FloatingNavTab) => void;
  onClose: () => void;
  studySet: StudySet;
  activeDocId: string | null;
  activeDocTitle: string;
  currentPage: number;
  totalPages: number;
  currentChapterLabel?: string;
  isPdfDoc: boolean;
  loadingOutline: boolean;
  outline: FloatingOutlineItem[];
  reflowChapters: Array<{ index: number; title: string }>;
  expandedIds: Set<string>;
  onToggleExpand: (id: string) => void;
  onExpandAll?: (expand: boolean) => void;
  onJumpOutline: (item: FloatingOutlineItem) => void;
  onJumpPage: (page: number) => void;
  onJumpReflowChapter: (chapterIndex: number) => void;
  onSelectDoc: (docId: string) => void;
  onImportDoc: () => void;
  onDeleteDocs?: (docIds: string[]) => Promise<void>;
  excerpts: Excerpt[];
  selectedExcerptId: string | null;
  onJumpToAnchor: (anchor: BacklinkAnchor, excerptId?: string) => void;
  onQuickTitleCard?: (excerpt: Excerpt) => Promise<void>;
  aiTocBusy?: boolean;
  aiTocStatus?: string | null;
  aiTocError?: string | null;
  usingAiToc?: boolean;
  onGenerateAiToc?: () => void;
  onClearAiToc?: () => void;
  theme: UiTheme;
}

function filterOutlineRecursive(
  items: FloatingOutlineItem[],
  q: string
): FloatingOutlineItem[] {
  if (!q) return items;
  const out: FloatingOutlineItem[] = [];
  for (const it of items) {
    const kids = filterOutlineRecursive(it.items, q);
    if (it.title.toLowerCase().includes(q) || kids.length > 0) {
      out.push({ ...it, items: kids });
    }
  }
  return out;
}

function findActiveOutlinePath(
  items: FloatingOutlineItem[],
  currentPage: number
): { activeId: string | null; ancestorIds: Set<string> } {
  let bestId: string | null = null;
  let bestPage = -1;
  let bestDepth = -1;
  let bestPath: string[] = [];

  const walk = (list: FloatingOutlineItem[], path: string[], depth: number) => {
    for (const it of list) {
      const nextPath = [...path, it.id];
      if (typeof it.page === 'number' && it.page <= currentPage) {
        if (it.page > bestPage || (it.page === bestPage && depth >= bestDepth)) {
          bestPage = it.page;
          bestDepth = depth;
          bestId = it.id;
          bestPath = path;
        }
      }
      if (it.items.length > 0) {
        walk(it.items, nextPath, depth + 1);
      }
    }
  };

  walk(items, [], 0);
  return { activeId: bestId, ancestorIds: new Set(bestPath) };
}

export default function FloatingDocNavSheet({
  open,
  activeTab,
  onChangeTab,
  onClose,
  studySet,
  activeDocId,
  activeDocTitle,
  currentPage,
  totalPages,
  currentChapterLabel,
  isPdfDoc,
  loadingOutline,
  outline,
  reflowChapters,
  expandedIds,
  onToggleExpand,
  onExpandAll,
  onJumpOutline,
  onJumpPage,
  onJumpReflowChapter,
  onSelectDoc,
  onImportDoc,
  onDeleteDocs,
  excerpts,
  selectedExcerptId,
  onJumpToAnchor,
  onQuickTitleCard,
  aiTocBusy = false,
  aiTocStatus = null,
  aiTocError = null,
  usingAiToc = false,
  onGenerateAiToc,
  onClearAiToc,
  theme,
}: FloatingDocNavSheetProps) {
  const isDark = theme === 'dark';
  const [search, setSearch] = useState('');
  const [docPickerOpen, setDocPickerOpen] = useState(false);
  const [docManageMode, setDocManageMode] = useState(false);
  const [selectedDocIds, setSelectedDocIds] = useState<Set<string>>(() => new Set());
  const [deletingDocs, setDeletingDocs] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const sheetRef = useRef<HTMLElement | null>(null);
  const scrollAreaRef = useRef<HTMLDivElement | null>(null);

  const activeOutlineInfo = useMemo(
    () => (isPdfDoc ? findActiveOutlinePath(outline, currentPage) : { activeId: null, ancestorIds: new Set<string>() }),
    [isPdfDoc, outline, currentPage]
  );

  const scrollToActiveNavItem = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const area = scrollAreaRef.current;
    if (!area) return;
    const el = area.querySelector<HTMLElement>('[data-toc-active="true"]');
    if (el) {
      el.scrollIntoView({ block: 'center', behavior });
    }
  }, []);

  // Auto-expand ancestor folders containing the active TOC section & scroll it into view on open
  useEffect(() => {
    if (!open || activeTab !== 'toc') return;
    if (isPdfDoc && activeOutlineInfo.ancestorIds.size > 0) {
      for (const id of activeOutlineInfo.ancestorIds) {
        if (!expandedIds.has(id)) onToggleExpand(id);
      }
    }
    const timer = window.setTimeout(() => scrollToActiveNavItem('smooth'), 80);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeTab, activeOutlineInfo.activeId, isPdfDoc]);

  useEffect(() => {
    if (!open || activeTab !== 'pages') return;
    const timer = window.setTimeout(() => scrollToActiveNavItem('smooth'), 60);
    return () => window.clearTimeout(timer);
  }, [open, activeTab, currentPage, scrollToActiveNavItem]);

  // Close the floating TOC / Pages / Cards sheet when tapping/clicking anywhere outside it
  useEffect(() => {
    if (!open) return;
    const onPointerDownOutside = (ev: PointerEvent) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;
      if (sheetRef.current?.contains(target)) return;
      if (target.closest?.('[data-nav-sheet-toggle="true"]')) return;
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDownOutside);
    return () => document.removeEventListener('pointerdown', onPointerDownOutside);
  }, [open, onClose]);

  const activeDoc = useMemo(
    () => studySet.docs.find((d) => d.id === activeDocId) ?? null,
    [studySet.docs, activeDocId]
  );

  const docExcerpts = useMemo(
    () =>
      excerpts
        .filter((e) => !activeDocId || e.anchor.docId === activeDocId)
        .sort((a, b) => (a.anchor.page || 0) - (b.anchor.page || 0) || a.createdAt - b.createdAt),
    [excerpts, activeDocId]
  );

  const q = search.trim().toLowerCase();

  const filteredOutline = useMemo(() => filterOutlineRecursive(outline, q), [outline, q]);
  const filteredReflow = useMemo(
    () => (q ? reflowChapters.filter((c) => c.title.toLowerCase().includes(q)) : reflowChapters),
    [reflowChapters, q]
  );
  const filteredExcerpts = useMemo(
    () =>
      q
        ? docExcerpts.filter(
            (e) =>
              (e.title || '').toLowerCase().includes(q) ||
              (e.text || '').toLowerCase().includes(q) ||
              (e.comment || '').toLowerCase().includes(q)
          )
        : docExcerpts,
    [docExcerpts, q]
  );

  if (!open) return null;

  const muted = isDark ? 'text-[#8e8e93]' : 'text-[#7a7a82]';
  const divider = isDark ? 'border-white/[0.08]' : 'border-black/[0.07]';
  const insetCard = isDark
    ? 'bg-white/[0.06] border-white/[0.07]'
    : 'bg-white/75 border-black/[0.06] shadow-[0_1px_4px_rgba(0,0,0,0.03)]';

  const renderOutlineItems = (items: FloatingOutlineItem[], depth: number) => (
    <ul className="space-y-0.5">
      {items.map((item) => {
        const hasKids = item.items.length > 0;
        const isCurrent = item.id === activeOutlineInfo.activeId;
        const isAncestor = !isCurrent && activeOutlineInfo.ancestorIds.has(item.id);
        const isExpanded = q.length > 0 || expandedIds.has(item.id) || isAncestor;
        return (
          <li key={item.id}>
            <div
              data-toc-active={isCurrent ? 'true' : undefined}
              className={`group relative flex items-center gap-1.5 rounded-[10px] py-2 pr-2.5 text-[12.5px] transition-colors ${
                isCurrent
                  ? isDark
                    ? 'bg-[var(--sr-accent)]/20 font-semibold text-white'
                    : 'bg-[var(--sr-accent)]/12 font-semibold text-[#1c1c1e]'
                  : isAncestor
                    ? isDark
                      ? 'bg-white/[0.045] font-medium text-[#ececf2] hover:bg-white/[0.07]'
                      : 'bg-black/[0.03] font-medium text-[#1f1f24] hover:bg-black/[0.05]'
                    : isDark
                      ? 'text-[#dcdce2] hover:bg-white/[0.06]'
                      : 'text-[#2c2c30] hover:bg-black/[0.04]'
              }`}
              style={{ paddingLeft: 10 + depth * 16 }}
            >
              {isCurrent && (
                <span
                  aria-hidden
                  className="absolute bottom-1.5 left-1 top-1.5 w-[3px] rounded-full bg-[var(--sr-accent)]"
                />
              )}
              {hasKids ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleExpand(item.id);
                  }}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md opacity-60 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
                >
                  {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                </button>
              ) : (
                <span className="w-5 shrink-0" />
              )}
              <button
                type="button"
                onClick={() => onJumpOutline(item)}
                className="min-w-0 flex-1 truncate text-left leading-snug"
                title={item.title}
              >
                {item.title}
              </button>
              {isCurrent && (
                <span className="shrink-0 rounded-full bg-[var(--sr-accent)] px-1.5 py-0.5 text-[9.5px] font-semibold leading-none text-white">
                  当前
                </span>
              )}
              {item.page !== undefined && (
                <span
                  className={`shrink-0 text-[11px] tabular-nums ${
                    isCurrent ? 'font-semibold text-[var(--sr-accent)]' : muted
                  }`}
                >
                  P.{item.page}
                </span>
              )}
            </div>
            {hasKids && isExpanded && renderOutlineItems(item.items, depth + 1)}
          </li>
        );
      })}
    </ul>
  );

  return (
    <aside
      ref={sheetRef}
      aria-label="文档目录与卡片浮窗"
      className={`micro-pop-in absolute left-[10px] top-[10px] z-40 flex max-h-[min(560px,calc(100%-20px))] w-[278px] max-w-[calc(100%-20px)] flex-col overflow-hidden rounded-[16px] border transition-all ${
        isDark
          ? 'border-white/[0.11] bg-[#161619] text-[#f2f2f5] shadow-[0_18px_44px_rgba(0,0,0,0.68)]'
          : 'border-[#e6e6eb] bg-white text-[#111114] shadow-[0_18px_44px_-10px_rgba(0,0,0,0.14),0_2px_8px_rgba(0,0,0,0.05)]'
      }`}
    >
      {/* Top Floating Sheet Bar (Centered Chapter/Doc Title + Minimize − button) */}
      <div className="flex shrink-0 items-center justify-between px-4 pb-2 pt-3">
        <span className="w-6 shrink-0" />
        <div className="min-w-0 flex-1 truncate text-center text-[12px] font-medium opacity-75">
          {currentChapterLabel || studySet.name}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="收起浮动目录"
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-colors ${
            isDark
              ? 'bg-white/[0.09] text-[#c7c7cc] hover:bg-white/[0.16] hover:text-white'
              : 'bg-black/[0.07] text-[#555558] hover:bg-black/[0.12] hover:text-black'
          }`}
        >
          <Minus size={13} strokeWidth={2.2} />
        </button>
      </div>

      {/* Document Info & Switcher Card (exact MarginNote 4 inset cover card!) */}
      <div className="px-3.5 pb-2.5">
        <div className={`rounded-[14px] border p-2.5 ${insetCard}`}>
          <div className="flex items-center gap-2.5">
            {activeDoc && (
              <div className="w-[34px] shrink-0">
                <PdfCoverThumb
                  studySetId={studySet.id}
                  docId={activeDoc.id}
                  docSize={activeDoc.size}
                  title={activeDocTitle}
                  format={activeDoc.format}
                  hasCover={activeDoc.hasCover}
                  theme={theme}
                  className="rounded-[5px] shadow-xs"
                />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold leading-tight">
                {activeDocTitle || '未选择文档'}
              </div>
              <div className={`mt-0.5 text-[11px] tabular-nums ${muted}`}>
                {docExcerpts.length} 卡片 · P.{currentPage}
                {totalPages > 0 ? `/${totalPages}` : ''}
                {activeDoc && formatReadingTime(activeDoc.readSeconds)
                  ? ` · 已读 ${formatReadingTime(activeDoc.readSeconds)}`
                  : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDocPickerOpen((v) => !v)}
              className={`inline-flex h-7 shrink-0 items-center gap-0.5 rounded-[8px] px-2 text-[11.5px] font-medium transition-colors ${
                docPickerOpen
                  ? 'updf-ai-btn'
                  : isDark
                    ? 'text-[#c7c7cc] hover:bg-white/[0.09]'
                    : 'text-[#48484a] hover:bg-black/[0.06]'
              }`}
            >
              <span>切换</span>
              <ChevronDown
                size={12}
                className={`transition-transform ${docPickerOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </div>

          {/* Expandable StudySet Document Switcher + In-Reader Batch Delete */}
          {docPickerOpen && (
            <div className={`mt-2.5 border-t pt-2 ${divider}`}>
              {onDeleteDocs && studySet.docs.length > 0 && (
                <div className="mb-1.5 flex items-center justify-between gap-1 px-1">
                  <span className={`text-[10.5px] font-medium ${muted}`}>
                    共 {studySet.docs.length} 份文档
                  </span>
                  <div className="flex items-center gap-1">
                    {docManageMode && (
                      <button
                        type="button"
                        onClick={() =>
                          selectedDocIds.size === studySet.docs.length
                            ? setSelectedDocIds(new Set())
                            : setSelectedDocIds(new Set(studySet.docs.map((d) => d.id)))
                        }
                        className={`rounded-md px-1.5 py-0.5 text-[10.5px] font-medium ${
                          isDark ? 'bg-white/10 text-white' : 'bg-black/[0.06] text-[#1c1c1e]'
                        }`}
                      >
                        {selectedDocIds.size === studySet.docs.length ? '取消全选' : '全选'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setDocManageMode((v) => !v);
                        setSelectedDocIds(new Set());
                      }}
                      className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium transition-colors ${
                        docManageMode
                          ? 'bg-[var(--sr-accent)] text-white'
                          : isDark
                            ? 'text-[#c7c7cc] hover:bg-white/10'
                            : 'text-[#48484a] hover:bg-black/[0.06]'
                      }`}
                    >
                      <CheckSquare size={10.5} />
                      <span>{docManageMode ? '取消' : '批量删除'}</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="max-h-[190px] space-y-1 overflow-y-auto">
                {studySet.docs.map((d) => {
                  const isCur = d.id === activeDocId;
                  const isChecked = selectedDocIds.has(d.id);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => {
                        if (docManageMode) {
                          setSelectedDocIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(d.id)) next.delete(d.id);
                            else next.add(d.id);
                            return next;
                          });
                          return;
                        }
                        onSelectDoc(d.id);
                        setDocPickerOpen(false);
                      }}
                      className={`flex w-full items-center gap-2 rounded-[9px] px-2 py-1.5 text-left text-[12px] transition-colors ${
                        docManageMode && isChecked
                          ? 'bg-rose-500/15 text-rose-500 dark:text-rose-300'
                          : isCur
                            ? isDark
                              ? 'bg-white/[0.12] font-medium text-white'
                              : 'bg-black/[0.07] font-medium text-[#1c1c1e]'
                            : isDark
                              ? 'text-[#c7c7cc] hover:bg-white/[0.06]'
                              : 'text-[#3a3a3c] hover:bg-black/[0.04]'
                      }`}
                    >
                      {docManageMode && (
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                            isChecked
                              ? 'border-rose-500 bg-rose-500 text-white'
                              : isDark
                                ? 'border-white/35 text-transparent'
                                : 'border-black/25 text-transparent'
                          }`}
                        >
                          <Check size={10} strokeWidth={3} />
                        </span>
                      )}
                      <div className="w-[22px] shrink-0">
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
                      <span className="min-w-0 flex-1 truncate">{d.title || d.filename}</span>
                    </button>
                  );
                })}
              </div>

              {docManageMode && onDeleteDocs ? (
                <button
                  type="button"
                  disabled={selectedDocIds.size === 0 || deletingDocs}
                  onClick={async () => {
                    const ids = Array.from(selectedDocIds);
                    if (ids.length === 0) return;
                    if (!window.confirm(`确定永久删除选中的 ${ids.length} 份文档？此操作不可撤销。`)) {
                      return;
                    }
                    setDeletingDocs(true);
                    try {
                      await onDeleteDocs(ids);
                      setSelectedDocIds(new Set());
                      setDocManageMode(false);
                    } finally {
                      setDeletingDocs(false);
                    }
                  }}
                  className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-[9px] bg-rose-500 py-1.5 text-[11.5px] font-medium text-white transition-colors hover:bg-rose-600 disabled:opacity-40"
                >
                  <Trash2 size={12} />
                  <span>
                    {deletingDocs ? '删除中…' : `删除所选 (${selectedDocIds.size})`}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setDocPickerOpen(false);
                    onImportDoc();
                  }}
                  className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-[9px] border border-dashed border-current/20 py-1.5 text-[11.5px] font-medium text-[var(--sr-accent)] hover:bg-[var(--sr-accent)]/10"
                >
                  <FileUp size={12.5} />
                  <span>导入新文档</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* 3 Segmented Tabs: 目录 | 页面 | 可加入的卡片 */}
        <div
          className={`mt-2.5 grid grid-cols-3 gap-1 rounded-[12px] p-1 text-[12px] font-medium ${
            isDark ? 'bg-white/[0.06]' : 'bg-black/[0.055]'
          }`}
        >
          {(
            [
              { id: 'toc', label: '目录' },
              { id: 'pages', label: '页面' },
              { id: 'cards', label: `卡片 (${docExcerpts.length})` },
            ] as Array<{ id: FloatingNavTab; label: string }>
          ).map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onChangeTab(t.id)}
                className={`h-[30px] rounded-[9px] transition-all ${
                  active
                    ? isDark
                      ? 'bg-[#33333b] text-white shadow-xs'
                      : 'bg-white text-[#1c1c1e] shadow-xs'
                    : muted
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Rounded Search Bar + Options Button */}
        {activeTab !== 'pages' && (
          <div className="relative mt-2.5 flex items-center gap-1.5">
            <div
              className={`flex h-[34px] min-w-0 flex-1 items-center gap-2 rounded-full px-3 text-[12px] ${
                isDark ? 'bg-white/[0.07] text-white' : 'bg-black/[0.06] text-[#1c1c1e]'
              }`}
            >
              <Search size={13.5} className="shrink-0 opacity-50" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={activeTab === 'toc' ? '搜索目录' : '搜索批注与卡片'}
                className="min-w-0 flex-1 bg-transparent outline-none placeholder:opacity-55"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="opacity-55 hover:opacity-100"
                >
                  <X size={12.5} />
                </button>
              )}
            </div>

            {activeTab === 'toc' && isPdfDoc && onGenerateAiToc && (
              <button
                type="button"
                disabled={aiTocBusy}
                onClick={onGenerateAiToc}
                data-tip={aiTocBusy ? aiTocStatus || '正在生成目录…' : 'AI 智能出目录'}
                aria-label="AI 一键智能出目录"
                className={`flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-full border transition-colors disabled:opacity-55 ${
                  aiTocBusy
                    ? isDark
                      ? 'border-white/25 bg-white/[0.14] text-white'
                      : 'border-black/20 bg-[#111114] text-white'
                    : isDark
                      ? 'border-white/[0.1] bg-white/[0.06] text-[#d4d4dc] hover:bg-white/[0.12] hover:text-white'
                      : 'border-black/[0.08] bg-white/80 text-[#2c2c30] hover:bg-white hover:text-[#111114]'
                }`}
              >
                {aiTocBusy ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Sparkles size={14} strokeWidth={1.85} />
                )}
              </button>
            )}

            {activeTab === 'toc' && isPdfDoc && onExpandAll && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMenuOpen((v) => !v)}
                  aria-label="目录展开选项"
                  className={`flex h-[32px] w-[32px] items-center justify-center rounded-full border transition-colors ${
                    isDark
                      ? 'border-white/[0.1] bg-white/[0.06] text-[#c7c7cc] hover:bg-white/[0.12]'
                      : 'border-black/[0.08] bg-white/75 text-[#48484a] hover:bg-white'
                  }`}
                >
                  <MoreHorizontal size={14} />
                </button>
                {menuOpen && (
                  <div
                    className={`absolute right-0 top-[38px] z-20 w-[132px] rounded-[12px] border p-1 text-[12px] shadow-xl ${
                      isDark
                        ? 'border-white/12 bg-[#25252b] text-white'
                        : 'border-black/10 bg-white text-[#1c1c1e]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onExpandAll(true);
                        setMenuOpen(false);
                      }}
                      className="flex w-full items-center rounded-[8px] px-2.5 py-1.5 text-left hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                    >
                      展开全部层级
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onExpandAll(false);
                        setMenuOpen(false);
                      }}
                      className="flex w-full items-center rounded-[8px] px-2.5 py-1.5 text-left hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                    >
                      收起全部层级
                    </button>
                    {usingAiToc && onClearAiToc && (
                      <button
                        type="button"
                        onClick={() => {
                          onClearAiToc();
                          setMenuOpen(false);
                        }}
                        className="mt-0.5 flex w-full items-center rounded-[8px] border-t border-black/[0.06] px-2.5 py-1.5 text-left text-rose-500 hover:bg-rose-500/10 dark:border-white/[0.08]"
                      >
                        清除 AI 目录
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Scrollable Tab Content */}
      <div
        ref={scrollAreaRef}
        className={`min-h-0 flex-1 overflow-y-auto border-t px-2.5 py-2.5 ${divider}`}
      >
        {activeTab === 'toc' && (
          <>
            {!isPdfDoc ? (
              filteredReflow.length > 0 ? (
                <ul className="space-y-0.5">
                  {filteredReflow.map((ch) => {
                    const isCur = currentPage === ch.index;
                    return (
                      <li key={ch.index}>
                        <button
                          type="button"
                          data-toc-active={isCur ? 'true' : undefined}
                          onClick={() => onJumpReflowChapter(ch.index)}
                          className={`relative flex w-full items-center justify-between gap-2 rounded-[10px] py-2 pl-3.5 pr-3 text-left text-[12.5px] transition-colors ${
                            isCur
                              ? isDark
                                ? 'bg-[var(--sr-accent)]/20 font-semibold text-white'
                                : 'bg-[var(--sr-accent)]/12 font-semibold text-[#1c1c1e]'
                              : isDark
                                ? 'text-[#dcdce2] hover:bg-white/[0.06]'
                                : 'text-[#2c2c30] hover:bg-black/[0.04]'
                          }`}
                        >
                          {isCur && (
                            <span
                              aria-hidden
                              className="absolute bottom-1.5 left-1 top-1.5 w-[3px] rounded-full bg-[var(--sr-accent)]"
                            />
                          )}
                          <span className="min-w-0 flex-1 truncate">{ch.title}</span>
                          {isCur && (
                            <span className="shrink-0 rounded-full bg-[var(--sr-accent)] px-1.5 py-0.5 text-[9.5px] font-semibold leading-none text-white">
                              当前
                            </span>
                          )}
                          <span
                            className={`shrink-0 text-[11px] tabular-nums ${
                              isCur ? 'font-semibold text-[var(--sr-accent)]' : muted
                            }`}
                          >
                            P.{ch.index}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className={`py-10 text-center text-[12px] ${muted}`}>
                  {q ? '没有匹配的章节' : '正在加载章节目录…'}
                </div>
              )
            ) : loadingOutline && outline.length === 0 ? (
              <div className={`flex items-center justify-center gap-2 py-10 text-[12px] ${muted}`}>
                <Loader2 size={14} className="animate-spin" />
                <span>读取目录…</span>
              </div>
            ) : (
              <>
                {aiTocBusy && (
                  <div
                    className={`mb-2 flex items-center gap-2 rounded-[10px] px-3 py-2 text-[11.5px] ${
                      isDark ? 'bg-white/[0.06] text-[#d4d4dc]' : 'bg-black/[0.04] text-[#3a3a3f]'
                    }`}
                  >
                    <Loader2 size={13} className="shrink-0 animate-spin" />
                    <span className="truncate">{aiTocStatus || '正在生成目录…'}</span>
                  </div>
                )}
                {aiTocError && !aiTocBusy && (
                  <div className="mb-2 rounded-[10px] bg-rose-500/10 px-3 py-2 text-[11.5px] text-rose-500">
                    {aiTocError}
                  </div>
                )}
                {filteredOutline.length > 0 ? (
                  renderOutlineItems(filteredOutline, 0)
                ) : (
                  <div className={`flex flex-col items-center gap-3 px-4 py-10 text-center text-[12px] ${muted}`}>
                    <span>{q ? '没有匹配的目录' : '暂无目录'}</span>
                    {!q && onGenerateAiToc && (
                      <button
                        type="button"
                        disabled={aiTocBusy}
                        onClick={onGenerateAiToc}
                        data-tip="AI 智能出目录"
                        aria-label="AI 一键智能出目录"
                        className={`inline-flex h-[34px] items-center gap-1.5 rounded-full border px-3.5 text-[12px] font-medium transition-colors disabled:opacity-50 ${
                          isDark
                            ? 'border-white/15 bg-white/[0.08] text-white hover:bg-white/[0.14]'
                            : 'border-black/10 bg-[#111114] text-white hover:bg-[#27272c]'
                        }`}
                      >
                        {aiTocBusy ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <Sparkles size={13} strokeWidth={1.85} />
                        )}
                        <span>AI 生成目录</span>
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}

        {activeTab === 'pages' && (
          <div className="p-1">
            {totalPages === 0 ? (
              <div className={`py-10 text-center text-[12px] ${muted}`}>暂无页面</div>
            ) : (
              <div className="grid grid-cols-4 gap-1.5">
                {Array.from({ length: Math.min(totalPages, 600) }, (_, i) => i + 1).map((p) => (
                  <button
                    key={p}
                    type="button"
                    data-toc-active={p === currentPage ? 'true' : undefined}
                    onClick={() => onJumpPage(p)}
                    className={`h-9 rounded-[10px] text-[12px] tabular-nums transition-all ${
                      p === currentPage
                        ? 'updf-ai-btn font-semibold'
                        : isDark
                          ? 'bg-white/[0.06] text-[#d1d1d6] hover:bg-white/[0.12]'
                          : 'bg-white/80 text-[#2c2c30] shadow-xs hover:bg-white'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'cards' && (
          <div className="space-y-2 px-1">
            {filteredExcerpts.length === 0 ? (
              <div className={`py-10 text-center text-[12px] leading-relaxed ${muted}`}>
                {q ? '没有匹配的批注卡片' : '划选文字或框选截图后，所有卡片会汇总在这里。'}
              </div>
            ) : (
              filteredExcerpts.map((ex) => {
                const preset = findColorPreset(ex.color);
                const isSel = ex.id === selectedExcerptId;
                return (
                  <div
                    key={ex.id}
                    onClick={() => onJumpToAnchor(ex.anchor, ex.id)}
                    className={`cursor-pointer rounded-[12px] border p-2.5 transition-all ${
                      isSel
                        ? 'border-[var(--sr-accent)] bg-[var(--sr-accent)]/10'
                        : isDark
                          ? 'border-white/[0.07] bg-white/[0.05] hover:bg-white/[0.09]'
                          : 'border-black/[0.06] bg-white/85 hover:bg-white'
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2 text-[10.5px]">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: preset.hex }}
                        />
                        <span>{preset.meaning}</span>
                      </span>
                      <span className={`inline-flex items-center gap-1 tabular-nums ${muted}`}>
                        <BookOpen size={10} />
                        P.{ex.anchor.page || 1}
                      </span>
                    </div>
                    {ex.title && (
                      <div className="mb-0.5 text-[12.5px] font-semibold leading-snug">
                        {ex.title}
                      </div>
                    )}
                    {!ex.isTitleOnly && ex.text && (
                      <div className="line-clamp-3 text-[12px] leading-relaxed opacity-85">
                        {ex.text}
                      </div>
                    )}
                    {onQuickTitleCard && (
                      <div className="mt-1.5 flex justify-end" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => void onQuickTitleCard(ex)}
                          className={`inline-flex h-[22px] items-center gap-1 rounded-[6px] px-2 text-[10.5px] font-medium ${
                            isDark
                              ? 'bg-white/[0.08] text-[#d1d1d6] hover:bg-white/[0.15]'
                              : 'bg-black/[0.05] text-[#3a3a3c] hover:bg-black/[0.1]'
                          }`}
                        >
                          <Layers size={10.5} />
                          <span>变闪卡</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Bottom Reading Progress & Quick Locate Current Position Bar */}
      {(activeTab === 'toc' || activeTab === 'pages') && totalPages > 0 && (
        <div className={`shrink-0 border-t px-3.5 py-2.5 ${divider}`}>
          <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
            <span className="truncate font-medium tabular-nums opacity-80">
              当前 P.{currentPage} / {totalPages}
              <span className={`ml-1.5 ${muted}`}>
                {Math.min(100, Math.round((currentPage / totalPages) * 100))}%
              </span>
            </span>
            <button
              type="button"
              onClick={() => scrollToActiveNavItem('smooth')}
              className="shrink-0 rounded-full bg-[var(--sr-accent)]/14 px-2 py-0.5 text-[10.5px] font-medium text-[var(--sr-accent)] hover:bg-[var(--sr-accent)]/24"
            >
              定位当前
            </button>
          </div>
          <div className="h-[3px] overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/[0.1]">
            <div
              className="h-full rounded-full bg-[var(--sr-accent)] transition-all duration-200"
              style={{ width: `${Math.min(100, Math.max(0, (currentPage / totalPages) * 100))}%` }}
            />
          </div>
        </div>
      )}
    </aside>
  );
}
