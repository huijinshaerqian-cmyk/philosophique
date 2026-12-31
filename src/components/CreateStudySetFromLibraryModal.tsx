import { useEffect, useMemo, useState } from 'react';
import { BookOpen, FolderPlus, Loader2, Search, X } from 'lucide-react';
import type { StudyDoc, StudySet, UiTheme } from '../../shared/types';
import { isSystemStandaloneShelf } from '../utils/studySetHelpers';
import { formatReadingTime } from '../utils/readingTime';
import PdfCoverThumb from './PdfCoverThumb';
import { SpringCheckbox } from './MicroPrimitives';
import type { DocRef } from './HomeViews';

export interface CreateStudySetFromLibraryModalProps {
  open: boolean;
  theme: UiTheme;
  studySets: StudySet[];
  initialSelected?: DocRef[];
  onClose: () => void;
  onConfirm: (items: DocRef[], setName: string, openAfter: boolean) => Promise<void>;
}

interface LibraryCandidate {
  key: string;
  setId: string;
  setName: string;
  isStandalone: boolean;
  doc: StudyDoc;
}

const makeKey = (setId: string, docId: string) => `${setId}:${docId}`;

export default function CreateStudySetFromLibraryModal({
  open,
  theme,
  studySets,
  initialSelected,
  onClose,
  onConfirm,
}: CreateStudySetFromLibraryModalProps) {
  const dark = theme === 'dark';
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'all' | 'standalone'>('all');
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [submitting, setSubmitting] = useState(false);

  const candidates = useMemo<LibraryCandidate[]>(() => {
    const out: LibraryCandidate[] = [];
    for (const set of studySets) {
      const standalone = isSystemStandaloneShelf(set);
      for (const doc of set.docs) {
        out.push({
          key: makeKey(set.id, doc.id),
          setId: set.id,
          setName: standalone ? '单本 PDF' : set.name,
          isStandalone: standalone,
          doc,
        });
      }
    }
    return out.sort((a, b) => {
      if (a.isStandalone !== b.isStandalone) return a.isStandalone ? -1 : 1;
      const tDiff = (b.doc.lastReadAt ?? b.doc.addedAt ?? 0) - (a.doc.lastReadAt ?? a.doc.addedAt ?? 0);
      if (tDiff !== 0) return tDiff;
      return (a.doc.title || a.doc.filename).localeCompare(b.doc.title || b.doc.filename, 'zh-CN');
    });
  }, [studySets]);

  const standaloneCount = useMemo(
    () => candidates.filter((c) => c.isStandalone).length,
    [candidates]
  );

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSubmitting(false);
    const nextKeys = new Set<string>();
    if (initialSelected && initialSelected.length > 0) {
      for (const ref of initialSelected) {
        nextKeys.add(makeKey(ref.setId, ref.docId));
      }
    }
    setSelectedKeys(nextKeys);
    setName('');
    setScope(initialSelected && initialSelected.length > 0 ? 'all' : standaloneCount > 0 ? 'standalone' : 'all');
  }, [open, initialSelected, standaloneCount]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, submitting, onClose]);

  const visibleCandidates = useMemo(() => {
    const q = query.trim().toLowerCase();
    return candidates.filter((c) => {
      if (scope === 'standalone' && !c.isStandalone) return false;
      if (!q) return true;
      const hay = `${c.doc.title || ''} ${c.doc.filename} ${c.setName}`.toLowerCase();
      return hay.includes(q);
    });
  }, [candidates, scope, query]);

  const selectedList = useMemo(
    () => candidates.filter((c) => selectedKeys.has(c.key)),
    [candidates, selectedKeys]
  );

  const fallbackName = useMemo(() => {
    const first = selectedList[0]?.doc;
    if (!first) return '新建学习集';
    return (
      (first.title || first.filename || '新建学习集')
        .replace(/\.(pdf|epub|docx|md|markdown|txt|html|htm)$/i, '')
        .trim() || '新建学习集'
    );
  }, [selectedList]);

  if (!open) return null;

  const toggleKey = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const allVisibleSelected =
    visibleCandidates.length > 0 && visibleCandidates.every((c) => selectedKeys.has(c.key));

  const toggleAllVisible = () => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const c of visibleCandidates) next.delete(c.key);
      } else {
        for (const c of visibleCandidates) next.add(c.key);
      }
      return next;
    });
  };

  const handleSubmit = async (openAfter: boolean) => {
    if (selectedList.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      const finalName = name.trim() || fallbackName;
      await onConfirm(
        selectedList.map((c) => ({ setId: c.setId, docId: c.doc.id })),
        finalName,
        openAfter
      );
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const panelCls = dark
    ? 'border-white/[0.11] bg-[#161619] text-[#f2f2f5] shadow-[0_24px_64px_rgba(0,0,0,0.72)]'
    : 'border-[#e6e6eb] bg-white text-[#111114] shadow-[0_24px_64px_-12px_rgba(0,0,0,0.18),0_2px_8px_rgba(0,0,0,0.05)]';
  const borderCls = dark ? 'border-white/[0.08]' : 'border-[#ececf0]';
  const mutedCls = dark ? 'text-[#8e8e98]' : 'text-[#71717a]';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="从已导入 PDF 建立学习集"
        className={`micro-pop-up flex max-h-[min(680px,calc(100vh-32px))] w-full max-w-[680px] flex-col overflow-hidden rounded-[18px] border ${panelCls}`}
      >
        {/* Header */}
        <div className={`flex items-center justify-between border-b px-5 py-4 ${borderCls}`}>
          <div className="flex items-center gap-2.5">
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-[10px] ${
                dark ? 'bg-white/[0.09] text-white' : 'bg-[#f4f4f6] text-[#111114]'
              }`}
            >
              <FolderPlus size={16} strokeWidth={1.8} />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold tracking-[-0.01em]">
                从已导入文档建立学习集
              </h2>
              <p className={`text-[11.5px] ${mutedCls}`}>
                勾选要打包研读的 PDF，原有批注、闪卡与阅读进度会完整随文档迁移
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="关闭"
            className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
              dark ? 'text-[#9e9ea8] hover:bg-white/[0.08] hover:text-white' : 'text-[#71717a] hover:bg-[#f4f4f6] hover:text-[#111114]'
            }`}
          >
            <X size={16} />
          </button>
        </div>

        {/* Name + Search + Scope Filter */}
        <div className={`space-y-3 border-b px-5 py-3.5 ${borderCls}`}>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <label className={`shrink-0 text-[12px] font-medium ${mutedCls}`}>学习集名称</label>
            <input
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && selectedList.length > 0) {
                  void handleSubmit(false);
                }
              }}
              placeholder={selectedList.length > 0 ? `留空则自动命名为「${fallbackName}」` : '例如：德国古典哲学、存在与时间精读…'}
              className={`h-[36px] min-w-0 flex-1 rounded-[10px] border px-3 text-[13px] outline-none transition-colors ${
                dark
                  ? 'border-white/[0.12] bg-white/[0.04] text-white placeholder:text-[#6f6f79] focus:border-white/35'
                  : 'border-[#dcdce4] bg-[#fafafa] text-[#111114] placeholder:text-[#9898a2] focus:border-[#111114] focus:bg-white'
              }`}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Scope Segmented Pill */}
            <div
              className={`inline-flex rounded-full p-0.5 text-[11.5px] font-medium ${
                dark ? 'bg-white/[0.07]' : 'bg-[#f4f4f6]'
              }`}
            >
              <button
                type="button"
                onClick={() => setScope('standalone')}
                className={`h-[26px] rounded-full px-3 transition-all ${
                  scope === 'standalone'
                    ? dark
                      ? 'bg-[#f4f4f6] font-semibold text-[#0c0c0e]'
                      : 'bg-[#111114] font-semibold text-white'
                    : mutedCls
                }`}
              >
                未归类 ({standaloneCount})
              </button>
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`h-[26px] rounded-full px-3 transition-all ${
                  scope === 'all'
                    ? dark
                      ? 'bg-[#f4f4f6] font-semibold text-[#0c0c0e]'
                      : 'bg-[#111114] font-semibold text-white'
                    : mutedCls
                }`}
              >
                全部已导入 ({candidates.length})
              </button>
            </div>

            <div className="flex flex-1 items-center justify-end gap-2">
              <div
                className={`flex h-[30px] w-full max-w-[220px] items-center gap-1.5 rounded-full border px-2.5 ${
                  dark
                    ? 'border-white/[0.1] bg-white/[0.04]'
                    : 'border-[#e2e2ea] bg-white'
                }`}
              >
                <Search size={13} className="shrink-0 opacity-50" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索书名…"
                  className="min-w-0 flex-1 bg-transparent text-[12px] outline-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="opacity-50 hover:opacity-100"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              {visibleCandidates.length > 0 && (
                <button
                  type="button"
                  onClick={toggleAllVisible}
                  className={`h-[30px] shrink-0 rounded-full px-2.5 text-[11.5px] font-medium transition-colors ${
                    dark
                      ? 'bg-white/[0.07] text-[#d4d4dc] hover:bg-white/[0.12]'
                      : 'bg-[#f4f4f6] text-[#3f3f46] hover:bg-[#eaeaef]'
                  }`}
                >
                  {allVisibleSelected ? '取消全选' : '全选'}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Document Picker Grid */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {candidates.length === 0 ? (
            <div className={`flex flex-col items-center justify-center py-12 text-center ${mutedCls}`}>
              <BookOpen size={28} strokeWidth={1.5} className="mb-2 opacity-40" />
              <div className="text-[13px]">书库里还没有已导入的 PDF 文档</div>
              <div className="mt-1 text-[11.5px] opacity-75">先在主页或「PDF」书库导入文档，即可随时组合建集</div>
            </div>
          ) : visibleCandidates.length === 0 ? (
            <div className={`py-10 text-center text-[12.5px] ${mutedCls}`}>
              {scope === 'standalone' && !query
                ? '所有文档都已在学习集中，可切换到「全部已导入」重新组合'
                : '没有匹配的文档'}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {visibleCandidates.map((item) => {
                const checked = selectedKeys.has(item.key);
                const readStr = formatReadingTime(item.doc.readSeconds);
                return (
                  <div
                    key={item.key}
                    onClick={() => toggleKey(item.key)}
                    className={`group flex cursor-pointer items-center gap-3 rounded-[12px] border p-2.5 transition-all ${
                      checked
                        ? dark
                          ? 'border-white/35 bg-white/[0.07]'
                          : 'border-[#111114] bg-[#fafafa] shadow-[0_4px_12px_-6px_rgba(0,0,0,0.12)]'
                        : dark
                          ? 'border-white/[0.07] bg-white/[0.02] hover:border-white/[0.16] hover:bg-white/[0.04]'
                          : 'border-[#ececf0] bg-white hover:border-[#d4d4dc]'
                    }`}
                  >
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="shrink-0"
                    >
                      <SpringCheckbox
                        checked={checked}
                        onChange={() => toggleKey(item.key)}
                        dark={dark}
                        ariaLabel={`选择 ${item.doc.title || item.doc.filename}`}
                      />
                    </div>

                    <div
                      className={`h-[52px] w-[39px] shrink-0 overflow-hidden rounded-[6px] border ${
                        dark ? 'border-white/10 bg-[#222228]' : 'border-[#e6e6eb] bg-[#f4f4f6]'
                      }`}
                    >
                      <PdfCoverThumb
                        studySetId={item.setId}
                        docId={item.doc.id}
                        docSize={item.doc.size}
                        title={item.doc.title || item.doc.filename}
                        format={item.doc.format}
                        hasCover={item.doc.hasCover}
                        theme={theme}
                        className="h-full w-full"
                      />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12.5px] font-semibold">
                        {item.doc.title || item.doc.filename}
                      </div>
                      <div className={`mt-1 flex items-center gap-1.5 text-[10.5px] ${mutedCls}`}>
                        <span
                          className={`truncate rounded px-1.5 py-[1px] ${
                            item.isStandalone
                              ? dark
                                ? 'bg-white/[0.07] text-[#c8c8d0]'
                                : 'bg-[#f4f4f6] text-[#52525b]'
                              : dark
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-amber-500/12 text-amber-700'
                          }`}
                        >
                          {item.setName}
                        </span>
                        {item.doc.lastPage && item.doc.lastPage > 1 && (
                          <span className="shrink-0 font-mono">P.{item.doc.lastPage}</span>
                        )}
                        {readStr && <span className="shrink-0 font-mono">· {readStr}</span>}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className={`flex flex-wrap items-center justify-between gap-2 border-t px-5 py-3.5 ${borderCls}`}>
          <div className={`text-[12px] ${mutedCls}`}>
            已选择 <strong className={dark ? 'text-white' : 'text-[#111114]'}>{selectedList.length}</strong> 份文档
            {selectedList.some((c) => !c.isStandalone) && (
              <span className="ml-2 text-[11px] opacity-80">（含其他学习集文档，将迁移至新集）</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className={`h-[34px] rounded-[10px] border px-3.5 text-[12px] font-medium transition-colors ${
                dark
                  ? 'border-white/[0.12] text-[#c8c8d0] hover:bg-white/[0.06]'
                  : 'border-[#dcdce4] text-[#52525b] hover:bg-[#f4f4f6]'
              }`}
            >
              取消
            </button>
            <button
              type="button"
              disabled={selectedList.length === 0 || submitting}
              onClick={() => void handleSubmit(false)}
              className={`inline-flex h-[34px] items-center gap-1.5 rounded-[10px] border px-3.5 text-[12px] font-medium transition-colors disabled:opacity-40 ${
                dark
                  ? 'border-white/25 bg-white/[0.08] text-white hover:bg-white/[0.14]'
                  : 'border-[#111114] bg-white text-[#111114] hover:bg-[#f4f4f6]'
              }`}
            >
              {submitting && <Loader2 size={13} className="animate-spin" />}
              <span>仅创建</span>
            </button>
            <button
              type="button"
              disabled={selectedList.length === 0 || submitting}
              onClick={() => void handleSubmit(true)}
              className="updf-ai-btn inline-flex h-[34px] items-center gap-1.5 rounded-[10px] px-4 text-[12px] font-medium disabled:opacity-40"
            >
              {submitting ? <Loader2 size={13} className="animate-spin" /> : <FolderPlus size={13.5} />}
              <span>创建并打开</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
