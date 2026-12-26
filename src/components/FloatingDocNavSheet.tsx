import { useMemo, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  FileUp,
  Layers,
  Loader2,
  Minus,
  MoreHorizontal,
  Search,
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
  excerpts: Excerpt[];
  selectedExcerptId: string | null;
  onJumpToAnchor: (anchor: BacklinkAnchor, excerptId?: string) => void;
  onQuickTitleCard?: (excerpt: Excerpt) => Promise<void>;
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
  excerpts,
  selectedExcerptId,
  onJumpToAnchor,
  onQuickTitleCard,
  theme,
}: FloatingDocNavSheetProps) {
  const isDark = theme === 'dark';
  const [search, setSearch] = useState('');
  const [docPickerOpen, setDocPickerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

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
        const isExpanded = q.length > 0 || expandedIds.has(item.id);
        const isCurrent = item.page !== undefined && item.page === currentPage;
        return (
          <li key={item.id}>
            <div
              className={`group flex items-center gap-1.5 rounded-[10px] py-2 pr-2.5 text-[12.5px] transition-colors ${
                isCurrent
                  ? isDark
                    ? 'bg-white/[0.11] font-semibold text-white'
                    : 'bg-black/[0.06] font-semibold text-[#1c1c1e]'
                  : isDark
                    ? 'text-[#dcdce2] hover:bg-white/[0.06]'
                    : 'text-[#2c2c30] hover:bg-black/[0.04]'
              }`}
              style={{ paddingLeft: 10 + depth * 16 }}
            >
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
              >
                {item.title}
              </button>
              {item.page !== undefined && (
                <span className={`shrink-0 text-[11px] tabular-nums ${muted}`}>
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
      aria-label="文档目录与卡片浮窗"
      className={`absolute bottom-3 left-3 top-3 z-30 flex w-[312px] max-w-[calc(100%-24px)] flex-col overflow-hidden rounded-[22px] transition-all ${
        isDark ? 'mn-nav-sheet-dark text-[#ececf0]' : 'mn-nav-sheet-light text-[#1c1c1e]'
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
                {docExcerpts.length} 张卡片 · 第 {currentPage}
                {totalPages > 0 ? ` / ${totalPages}` : ''} 页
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

          {/* Expandable StudySet Document Switcher */}
          {docPickerOpen && (
            <div className={`mt-2.5 max-h-[180px] space-y-1 overflow-y-auto border-t pt-2 ${divider}`}>
              {studySet.docs.map((d) => {
                const isCur = d.id === activeDocId;
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => {
                      onSelectDoc(d.id);
                      setDocPickerOpen(false);
                    }}
                    className={`flex w-full items-center gap-2 rounded-[9px] px-2 py-1.5 text-left text-[12px] transition-colors ${
                      isCur
                        ? isDark
                          ? 'bg-white/[0.12] font-medium text-white'
                          : 'bg-black/[0.07] font-medium text-[#1c1c1e]'
                        : isDark
                          ? 'text-[#c7c7cc] hover:bg-white/[0.06]'
                          : 'text-[#3a3a3c] hover:bg-black/[0.04]'
                    }`}
                  >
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
              <button
                type="button"
                onClick={() => {
                  setDocPickerOpen(false);
                  onImportDoc();
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-[9px] border border-dashed border-current/20 py-1.5 text-[11.5px] font-medium text-[var(--sr-accent)] hover:bg-[var(--sr-accent)]/10"
              >
                <FileUp size={12.5} />
                <span>导入新文档到此学习集</span>
              </button>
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
                    className={`absolute right-0 top-[38px] z-20 w-[124px] rounded-[12px] border p-1 text-[12px] shadow-xl ${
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
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Scrollable Tab Content */}
      <div className={`min-h-0 flex-1 overflow-y-auto border-t px-2.5 py-2.5 ${divider}`}>
        {activeTab === 'toc' && (
          <>
            {!isPdfDoc ? (
              filteredReflow.length > 0 ? (
                <ul className="space-y-0.5">
                  {filteredReflow.map((ch) => (
                    <li key={ch.index}>
                      <button
                        type="button"
                        onClick={() => onJumpReflowChapter(ch.index)}
                        className={`flex w-full items-center justify-between gap-2 rounded-[10px] px-3 py-2 text-left text-[12.5px] transition-colors ${
                          currentPage === ch.index
                            ? isDark
                              ? 'bg-white/[0.11] font-semibold text-white'
                              : 'bg-black/[0.06] font-semibold text-[#1c1c1e]'
                            : isDark
                              ? 'text-[#dcdce2] hover:bg-white/[0.06]'
                              : 'text-[#2c2c30] hover:bg-black/[0.04]'
                        }`}
                      >
                        <span className="truncate">{ch.title}</span>
                        <span className={`shrink-0 text-[11px] tabular-nums ${muted}`}>
                          P.{ch.index}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className={`py-10 text-center text-[12px] ${muted}`}>
                  {q ? '没有匹配的章节' : '正在加载章节目录…'}
                </div>
              )
            ) : loadingOutline && outline.length === 0 ? (
              <div className={`flex items-center justify-center gap-2 py-10 text-[12px] ${muted}`}>
                <Loader2 size={14} className="animate-spin" />
                <span>读取文档目录…</span>
              </div>
            ) : filteredOutline.length > 0 ? (
              renderOutlineItems(filteredOutline, 0)
            ) : (
              <div className={`px-4 py-10 text-center text-[12px] leading-relaxed ${muted}`}>
                {q ? '没有找到匹配的目录条目' : '该文档未内嵌书签目录，可切到「页面」快速跳转。'}
              </div>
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
    </aside>
  );
}
