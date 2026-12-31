import { useMemo, useRef, useState, type DragEvent } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  CheckSquare,
  Clock,
  FileText,
  FileUp,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderUp,
  LayoutGrid,
  Layers,
  List,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { Excerpt, StudyDoc, StudySet, UiTheme } from '../../shared/types';
import { formatReadingTime, getStudySetReadSeconds } from '../utils/readingTime';
import {
  ACCEPTED_DOC_EXT_RE,
  ACCEPTED_DOC_INPUT,
  FOLDER_INPUT_ATTRS,
  extractDroppedFiles,
  pickNativeDirectory,
} from '../utils/folderImport';
import { isSystemStandaloneShelf } from '../utils/studySetHelpers';
import PdfCoverThumb from './PdfCoverThumb';

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(ts: number): string {
  if (!ts) return '—';
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function formatRecentTime(ts?: number): string {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚阅读';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  return formatDate(ts);
}

function sortDocsByRecentRead(list: StudyDoc[]): StudyDoc[] {
  return [...list].sort((a, b) => {
    const readDiff = (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0);
    if (readDiff !== 0) return readDiff;
    return (b.addedAt ?? 0) - (a.addedAt ?? 0);
  });
}

function getStudySetLastReadAt(set: StudySet): number {
  let maxTs = 0;
  for (const d of set.docs) {
    if (d.lastReadAt && d.lastReadAt > maxTs) maxTs = d.lastReadAt;
  }
  return maxTs;
}

function sortStudySetsByRecentRead(sets: StudySet[]): StudySet[] {
  return [...sets].sort((a, b) => {
    const readDiff = getStudySetLastReadAt(b) - getStudySetLastReadAt(a);
    if (readDiff !== 0) return readDiff;
    return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
  });
}

/* ============================================================================
 * 1. UPDF Home Page (Quick Tools 4 white tiles + Real PDF Covers / Recent + FAB)
 * ========================================================================== */

export interface FolderImportPayload {
  dirPath?: string;
  files?: File[];
  folderName?: string | null;
  pdfOnly?: boolean;
  onProgress?: (done: number, total: number) => void;
}

export interface DocRef {
  setId: string;
  docId: string;
}

export interface PdfLibraryPageProps {
  theme: UiTheme;
  studySet: StudySet | null;
  studySets: StudySet[];
  standaloneSetId: string | null;
  excerpts: Excerpt[];
  dueCount?: number;
  flashcardCount?: number;
  booting: boolean;
  /** 'all' = Home with Quick Tools & all formats; 'pdf' = Pure PDF library (priority standalone PDF entry) */
  mode?: 'all' | 'pdf';
  onOpenDoc: (setId: string, docId: string) => void;
  onUploadPdf: (file: File, options?: { preferStandalonePdf?: boolean }) => Promise<void>;
  onImportFolder?: (payload: FolderImportPayload) => Promise<void>;
  onDeleteDoc: (docId: string, setId?: string) => Promise<void>;
  onDeleteDocs?: (items: DocRef[]) => Promise<void>;
  onCreateStudySetFromExistingDocs?: (items: DocRef[]) => Promise<void>;
  onOpenCreateStudySetFromLibrary?: () => void;
  onQuickNavigate?: (target: 'review' | 'excerpts' | 'cards' | 'ai' | 'mindmap' | 'pdfs') => void;
}

export function PdfLibraryPage({
  theme,
  studySet,
  studySets,
  standaloneSetId,
  excerpts,
  dueCount = 0,
  flashcardCount = 0,
  booting,
  mode = 'all',
  onOpenDoc,
  onUploadPdf,
  onImportFolder,
  onDeleteDoc,
  onDeleteDocs,
  onCreateStudySetFromExistingDocs,
  onOpenCreateStudySetFromLibrary,
  onQuickNavigate,
}: PdfLibraryPageProps) {
  const dark = theme === 'dark';
  const pdfOnly = mode === 'pdf';
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'standalone'>('all');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [batchBusy, setBatchBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null);
  const pdfFileInputRef = useRef<HTMLInputElement | null>(null);
  const anyFileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const excerptCountByDoc = useMemo(() => {
    const map = new Map<string, number>();
    for (const ex of excerpts) {
      map.set(ex.anchor.docId, (map.get(ex.anchor.docId) ?? 0) + 1);
    }
    return map;
  }, [excerpts]);

  const docs = useMemo(() => {
    const entries: Array<{ doc: StudyDoc; setId: string; setName: string; isStandalone: boolean }> = [];
    const targetSets =
      scopeFilter === 'standalone' && standaloneSetId
        ? studySets.filter((s) => s.id === standaloneSetId)
        : studySets;

    for (const set of targetSets) {
      const isStandalone = set.id === standaloneSetId;
      for (const d of set.docs) {
        if (pdfOnly) {
          const fmt = d.format ?? (/\.pdf$/i.test(d.filename) ? 'pdf' : 'other');
          if (fmt !== 'pdf') continue;
        }
        entries.push({ doc: d, setId: set.id, setName: set.name, isStandalone });
      }
    }

    const q = search.trim().toLowerCase();
    const filtered = q
      ? entries.filter(
          (e) =>
            (e.doc.title || e.doc.filename).toLowerCase().includes(q) ||
            e.setName.toLowerCase().includes(q)
        )
      : entries;

    return filtered.sort((a, b) => {
      const readDiff = (b.doc.lastReadAt ?? 0) - (a.doc.lastReadAt ?? 0);
      if (readDiff !== 0) return readDiff;
      return (b.doc.addedAt ?? 0) - (a.doc.addedAt ?? 0);
    });
  }, [studySets, standaloneSetId, scopeFilter, search, pdfOnly]);

  const standalonePdfCount = useMemo(() => {
    if (!standaloneSetId) return 0;
    const s = studySets.find((x) => x.id === standaloneSetId);
    if (!s) return 0;
    return pdfOnly
      ? s.docs.filter((d) => (d.format ?? (/\.pdf$/i.test(d.filename) ? 'pdf' : 'other')) === 'pdf').length
      : s.docs.length;
  }, [studySets, standaloneSetId, pdfOnly]);

  const makeKey = (setId: string, docId: string) => `${setId}::${docId}`;

  const toggleSelectKey = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedKeys(new Set());
  };

  const visibleSelectedRefs = useMemo<DocRef[]>(() => {
    const out: DocRef[] = [];
    for (const item of docs) {
      if (selectedKeys.has(makeKey(item.setId, item.doc.id))) {
        out.push({ setId: item.setId, docId: item.doc.id });
      }
    }
    return out;
  }, [docs, selectedKeys]);

  const allVisibleSelected = docs.length > 0 && visibleSelectedRefs.length === docs.length;

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(docs.map((item) => makeKey(item.setId, item.doc.id))));
    }
  };

  const handleBatchDeleteDocs = async () => {
    if (visibleSelectedRefs.length === 0 || batchBusy) return;
    if (
      !window.confirm(
        `确定永久删除选中的 ${visibleSelectedRefs.length} 份文档？此操作不可撤销。`
      )
    ) {
      return;
    }
    setBatchBusy(true);
    try {
      if (onDeleteDocs) {
        await onDeleteDocs(visibleSelectedRefs);
      } else {
        for (const ref of visibleSelectedRefs) {
          await onDeleteDoc(ref.docId, ref.setId);
        }
      }
      exitSelectMode();
    } finally {
      setBatchBusy(false);
    }
  };

  const handleBatchCreateStudySet = async () => {
    if (visibleSelectedRefs.length === 0 || batchBusy || !onCreateStudySetFromExistingDocs) return;
    setBatchBusy(true);
    try {
      await onCreateStudySetFromExistingDocs(visibleSelectedRefs);
      exitSelectMode();
    } finally {
      setBatchBusy(false);
    }
  };

  const uploadFiles = async (files: File[], forcePdfOnly = false) => {
    const onlyPdf = pdfOnly || forcePdfOnly;
    const supported = files.filter((f) =>
      onlyPdf
        ? f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
        : f.type === 'application/pdf' || ACCEPTED_DOC_EXT_RE.test(f.name)
    );
    if (supported.length === 0) return;
    setUploading(true);
    try {
      for (const f of supported) {
        await onUploadPdf(f, { preferStandalonePdf: true });
      }
    } finally {
      setUploading(false);
    }
  };

  const handlePickFolder = async () => {
    if (uploading) return;
    const native = await pickNativeDirectory();
    if (native.supported) {
      if (!native.dirPath || !onImportFolder) return;
      setUploading(true);
      try {
        await onImportFolder({ dirPath: native.dirPath, pdfOnly });
      } finally {
        setUploading(false);
      }
      return;
    }
    folderInputRef.current?.click();
  };

  const handleFolderFilesSelected = async (files: File[], folderName?: string | null) => {
    if (files.length === 0) return;
    setUploading(true);
    setImportProgress(null);
    try {
      if (onImportFolder) {
        await onImportFolder({
          files,
          folderName,
          pdfOnly,
          onProgress: (done, total) => setImportProgress({ done, total }),
        });
      } else {
        await uploadFiles(files);
      }
    } finally {
      setUploading(false);
      setImportProgress(null);
    }
  };

  const handleDrop = async (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setDragOver(false);
    const { files, folderName } = await extractDroppedFiles(e.dataTransfer);
    if (files.length === 0) return;
    if (folderName || files.length > 1) {
      await handleFolderFilesSelected(files, folderName);
    } else {
      await uploadFiles(files);
    }
  };

  const handleRemove = async (setId: string, doc: StudyDoc, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!window.confirm(`确定删除文档「${doc.title || doc.filename}」？`)) return;
    await onDeleteDoc(doc.id, setId);
  };

  const tileCls = dark ? 'updf-tile-dark' : 'updf-tile-light';
  const textMuted = dark ? 'text-[#8e8e93]' : 'text-[#8e8e93]';

  return (
    <section
      className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => void handleDrop(e)}
    >
      <input
        ref={pdfFileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = '';
          void uploadFiles(files, true);
        }}
      />
      <input
        ref={anyFileInputRef}
        type="file"
        accept={ACCEPTED_DOC_INPUT}
        multiple
        className="hidden"
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = '';
          void uploadFiles(files, false);
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        {...FOLDER_INPUT_ATTRS}
        multiple
        className="hidden"
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = '';
          void handleFolderFilesSelected(files);
        }}
      />

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6 sm:px-9 sm:py-7">
        <div className="mx-auto max-w-5xl space-y-7">
          {/* ============ UPDF Quick Tools Grid (Home only) OR Pure PDF Header ============ */}
          <div>
            <div className="mb-3.5 flex items-center justify-between">
              <h1 className="text-[22px] font-bold tracking-tight">
                {pdfOnly ? 'PDF' : '快速工具'}
              </h1>
              <div className="relative w-[170px] sm:w-[220px]">
                <Search size={13} className={`pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 ${textMuted}`} />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={pdfOnly ? '搜索 PDF…' : '搜索书籍与文档…'}
                  className={`h-[32px] w-full rounded-full border pl-8 pr-7 text-[12px] outline-none transition-colors ${
                    dark
                      ? 'border-white/10 bg-[#242428] text-[#f2f2f7] placeholder:text-[#6e6e73] focus:border-white/25'
                      : 'border-black/[0.06] bg-white/90 text-[#1c1c1e] placeholder:text-[#98989d] focus:border-black/20'
                  }`}
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className={`absolute right-2.5 top-1/2 -translate-y-1/2 ${textMuted}`}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            </div>

            {!pdfOnly && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <button
                type="button"
                disabled={uploading}
                onClick={() => pdfFileInputRef.current?.click()}
                className={`flex h-[88px] flex-col items-center justify-center gap-2 rounded-[14px] transition-all ${tileCls}`}
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-blue-500/12 text-blue-500">
                  <FileUp size={19} strokeWidth={1.8} />
                </span>
                <span className="text-[12.5px] font-medium">
                  {uploading ? '导入中…' : '导入 PDF（单本阅读）'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => onQuickNavigate?.('review')}
                className={`flex h-[88px] flex-col items-center justify-center gap-2 rounded-[14px] transition-all ${tileCls}`}
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-emerald-500/12 text-emerald-500">
                  <BookOpen size={19} strokeWidth={1.8} />
                </span>
                <span className="text-[12.5px] font-medium">
                  FSRS 复习{dueCount > 0 ? ` (${dueCount})` : ''}
                </span>
              </button>

              <button
                type="button"
                onClick={() => onQuickNavigate?.('cards')}
                className={`flex h-[88px] flex-col items-center justify-center gap-2 rounded-[14px] transition-all ${tileCls}`}
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-amber-500/12 text-amber-500">
                  <Layers size={19} strokeWidth={1.8} />
                </span>
                <span className="text-[12.5px] font-medium">
                  闪卡与遮挡{flashcardCount > 0 ? ` (${flashcardCount})` : ''}
                </span>
              </button>

              <button
                type="button"
                onClick={() => onQuickNavigate?.('ai')}
                className={`flex h-[88px] flex-col items-center justify-center gap-2 rounded-[14px] transition-all ${tileCls}`}
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-violet-500/12 text-violet-500">
                  <Sparkles size={19} strokeWidth={1.8} />
                </span>
                <span className="text-[12.5px] font-medium">AI 大纲与测验</span>
              </button>
            </div>
            )}
          </div>

          {/* ============ Bookshelf / Recent Section ============ */}
          <div className={selectMode ? 'pb-20' : ''}>
            <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-[15px] font-semibold">
                  {pdfOnly ? 'PDF 书架' : '全部文档'}
                </span>
                {studySets.length > 1 && standaloneSetId && (
                  <div
                    className={`inline-flex rounded-full p-0.5 text-[11px] font-medium ${
                      dark ? 'bg-white/[0.06]' : 'bg-black/[0.05]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setScopeFilter('all')}
                      className={`rounded-full px-2.5 py-0.5 transition-colors ${
                        scopeFilter === 'all'
                          ? dark
                            ? 'bg-white/15 text-white'
                            : 'bg-white text-[#1c1c1e] shadow-xs'
                          : textMuted
                      }`}
                    >
                      全部
                    </button>
                    <button
                      type="button"
                      onClick={() => setScopeFilter('standalone')}
                      className={`rounded-full px-2.5 py-0.5 transition-colors ${
                        scopeFilter === 'standalone'
                          ? dark
                            ? 'bg-white/15 text-white'
                            : 'bg-white text-[#1c1c1e] shadow-xs'
                          : textMuted
                      }`}
                    >
                      单本 ({standalonePdfCount})
                    </button>
                  </div>
                )}
                <span className={`text-[12px] tabular-nums ${textMuted}`}>
                  {docs.length} {pdfOnly ? '本 PDF' : '份文档'} · 点封面单独阅读
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => pdfFileInputRef.current?.click()}
                  className="updf-ai-btn inline-flex h-[30px] items-center gap-1.5 rounded-full px-3 text-[12px] font-medium disabled:opacity-50"
                >
                  <FileUp size={13} />
                  <span>导入 PDF</span>
                </button>
                {onOpenCreateStudySetFromLibrary && docs.length > 0 && (
                  <button
                    type="button"
                    onClick={onOpenCreateStudySetFromLibrary}
                    className={`inline-flex h-[30px] items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium transition-colors ${
                      dark
                        ? 'border-white/[0.12] bg-white/[0.06] text-[#f2f2f5] hover:bg-white/[0.12]'
                        : 'border-[#dcdce4] bg-white text-[#111114] shadow-xs hover:bg-[#f4f4f6]'
                    }`}
                  >
                    <FolderPlus size={13} />
                    <span>选书建学习集</span>
                  </button>
                )}
                {!pdfOnly && (
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => anyFileInputRef.current?.click()}
                    className={`inline-flex h-[30px] items-center gap-1 rounded-full px-2.5 text-[12px] font-medium transition-colors disabled:opacity-50 ${
                      dark
                        ? 'bg-white/[0.08] text-[#e5e5ea] hover:bg-white/[0.14]'
                        : 'bg-white text-[#1c1c1e] shadow-xs hover:bg-black/[0.03]'
                    }`}
                  >
                    <span>多格式</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => void handlePickFolder()}
                  className={`inline-flex h-[30px] items-center gap-1.5 rounded-full px-3 text-[12px] font-medium transition-colors disabled:opacity-50 ${
                    dark
                      ? 'bg-white/[0.08] text-[#e5e5ea] hover:bg-white/[0.14]'
                      : 'bg-white text-[#1c1c1e] shadow-xs hover:bg-black/[0.03]'
                  }`}
                >
                  <FolderUp size={13.5} />
                  <span>
                    {uploading
                      ? importProgress
                        ? `导入中 ${importProgress.done}/${importProgress.total}`
                        : '导入中…'
                      : '导入文件夹'}
                  </span>
                </button>
                {docs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
                    className={`inline-flex h-[30px] items-center gap-1 rounded-full px-3 text-[12px] font-medium transition-colors ${
                      selectMode
                        ? 'updf-ai-btn'
                        : dark
                          ? 'bg-white/[0.08] text-[#e5e5ea] hover:bg-white/[0.14]'
                          : 'bg-white text-[#1c1c1e] shadow-xs hover:bg-black/[0.03]'
                    }`}
                  >
                    <CheckSquare size={13} />
                    <span>{selectMode ? '退出多选' : '多选'}</span>
                  </button>
                )}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="封面书架视图"
                    onClick={() => setViewMode('grid')}
                    className={`flex h-7 w-7 items-center justify-center rounded-[8px] transition-colors ${
                      viewMode === 'grid'
                        ? dark
                          ? 'bg-white/12 text-white'
                          : 'bg-white text-[#1c1c1e] shadow-sm'
                        : textMuted
                    }`}
                  >
                    <LayoutGrid size={14} />
                  </button>
                  <button
                    type="button"
                    aria-label="封面列表视图"
                    onClick={() => setViewMode('list')}
                    className={`flex h-7 w-7 items-center justify-center rounded-[8px] transition-colors ${
                      viewMode === 'list'
                        ? dark
                          ? 'bg-white/12 text-white'
                          : 'bg-white text-[#1c1c1e] shadow-sm'
                        : textMuted
                    }`}
                  >
                    <List size={14} />
                  </button>
                </div>
              </div>
            </div>

            {booting && studySets.length === 0 ? (
              <div className={`py-16 text-center text-[13px] ${textMuted}`}>正在加载书架…</div>
            ) : docs.length === 0 ? (
              <div
                className={`flex flex-col items-center justify-center gap-3 rounded-[16px] py-16 text-center transition-all ${tileCls}`}
              >
                <FileText size={32} strokeWidth={1.3} className={textMuted} />
                <div className="text-[13px] font-medium">
                  {search ? '没有找到匹配的文档' : '从这里单独导入 PDF，随时打开逐本精读'}
                </div>
                <div className={`text-[12px] ${textMuted}`}>
                  优先支持 PDF 单本导入，也可导入 EPUB · DOCX · Markdown · TXT · HTML
                </div>
                {!search && (
                  <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => pdfFileInputRef.current?.click()}
                      className="updf-ai-btn inline-flex h-[32px] items-center gap-1.5 rounded-full px-4 text-[12px] font-medium"
                    >
                      <FileUp size={13.5} /> 导入 PDF
                    </button>
                    {!pdfOnly && (
                      <button
                        type="button"
                        disabled={uploading}
                        onClick={() => anyFileInputRef.current?.click()}
                        className={`inline-flex h-[32px] items-center gap-1.5 rounded-full px-4 text-[12px] font-medium transition-colors ${
                          dark
                            ? 'bg-white/10 text-white hover:bg-white/16'
                            : 'bg-black/[0.06] text-[#1c1c1e] hover:bg-black/[0.1]'
                        }`}
                      >
                        其他格式
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => void handlePickFolder()}
                      className={`inline-flex h-[32px] items-center gap-1.5 rounded-full px-4 text-[12px] font-medium transition-colors ${
                        dark
                          ? 'bg-white/10 text-white hover:bg-white/16'
                          : 'bg-black/[0.06] text-[#1c1c1e] hover:bg-black/[0.1]'
                      }`}
                    >
                      <FolderUp size={13.5} /> 导入文件夹
                    </button>
                  </div>
                )}
              </div>
            ) : viewMode === 'grid' ? (
              /* Real PDF Cover Grid */
              <div className="grid grid-cols-2 gap-x-5 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                {docs.map(({ doc, setId, setName, isStandalone }) => {
                  const key = makeKey(setId, doc.id);
                  const isSelected = selectedKeys.has(key);
                  const exCount = excerptCountByDoc.get(doc.id) ?? 0;
                  return (
                    <div
                      key={key}
                      onClick={() =>
                        selectMode ? toggleSelectKey(key) : onOpenDoc(setId, doc.id)
                      }
                      className="group flex cursor-pointer flex-col"
                    >
                      <div
                        className={`relative rounded-[9px] transition-transform duration-200 ${
                          selectMode
                            ? isSelected
                              ? 'ring-2 ring-[var(--sr-accent)] ring-offset-2 ring-offset-transparent'
                              : 'opacity-85 hover:opacity-100'
                            : 'group-hover:-translate-y-1'
                        }`}
                      >
                        <PdfCoverThumb
                          studySetId={setId}
                          docId={doc.id}
                          docSize={doc.size}
                          title={doc.title || doc.filename}
                          format={doc.format}
                          hasCover={doc.hasCover}
                          theme={theme}
                          className="group-hover:shadow-[0_10px_24px_rgba(0,0,0,0.12)]"
                        />
                        {selectMode ? (
                          <span
                            className={`absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-full border transition-all ${
                              isSelected
                                ? 'border-[var(--sr-accent)] bg-[var(--sr-accent)] text-white shadow-sm'
                                : dark
                                  ? 'border-white/50 bg-black/45 text-transparent backdrop-blur-sm'
                                  : 'border-black/25 bg-white/85 text-transparent shadow-xs backdrop-blur-sm'
                            }`}
                          >
                            <Check size={13} strokeWidth={2.8} />
                          </span>
                        ) : (
                          <button
                            type="button"
                            aria-label="删除文档"
                            onClick={(e) => void handleRemove(setId, doc, e)}
                            className={`absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full opacity-0 backdrop-blur-md transition-opacity group-hover:opacity-100 ${
                              dark
                                ? 'bg-black/60 text-white hover:bg-rose-500'
                                : 'bg-white/85 text-[#555] shadow-sm hover:bg-rose-500 hover:text-white'
                            }`}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                        {exCount > 0 && (
                          <span
                            className={`pointer-events-none absolute bottom-2 right-2 rounded-full px-2 py-0.5 text-[10px] font-medium tabular-nums backdrop-blur-md ${
                              dark ? 'bg-black/65 text-white' : 'bg-white/88 text-[#1c1c1e] shadow-sm'
                            }`}
                          >
                            {exCount} 摘录
                          </span>
                        )}
                        {!isStandalone && studySets.length > 1 && (
                          <span
                            className={`pointer-events-none absolute bottom-2 left-2 max-w-[68%] truncate rounded-full px-2 py-0.5 text-[9.5px] font-medium backdrop-blur-md ${
                              dark ? 'bg-black/65 text-[#d1d1d6]' : 'bg-white/88 text-[#3a3a3c] shadow-sm'
                            }`}
                          >
                            {setName}
                          </span>
                        )}
                      </div>
                      <div className="mt-2 px-0.5">
                        <div className="line-clamp-2 text-[12.5px] font-medium leading-snug">
                          {doc.title || doc.filename}
                        </div>
                        <div className={`mt-0.5 text-[11px] tabular-nums ${textMuted}`}>
                          {doc.lastPage && doc.lastPage > 1
                            ? `P.${doc.lastPage}${doc.pageCount ? `/${doc.pageCount}` : ''}${formatReadingTime(doc.readSeconds) ? ` · ${formatReadingTime(doc.readSeconds)}` : doc.lastReadAt ? ` · ${formatRecentTime(doc.lastReadAt)}` : ''}`
                            : formatReadingTime(doc.readSeconds)
                              ? `已读 ${formatReadingTime(doc.readSeconds)}${doc.lastReadAt ? ` · ${formatRecentTime(doc.lastReadAt)}` : ''}`
                              : doc.lastReadAt
                                ? `${formatRecentTime(doc.lastReadAt)}${doc.pageCount ? ` · ${doc.pageCount} 页` : ''}`
                                : `${formatSize(doc.size)}${doc.pageCount ? ` · ${doc.pageCount} 页` : ''}`}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              /* UPDF Exact Clean Cover-Row List */
              <div className={`divide-y overflow-hidden rounded-[16px] ${dark ? 'divide-white/[0.06] bg-[#222226]' : 'divide-black/[0.05] bg-white/90 shadow-[0_2px_10px_rgba(0,0,0,0.035)]'}`}>
                {docs.map(({ doc, setId, setName, isStandalone }) => {
                  const key = makeKey(setId, doc.id);
                  const isSelected = selectedKeys.has(key);
                  const exCount = excerptCountByDoc.get(doc.id) ?? 0;
                  return (
                    <div
                      key={key}
                      onClick={() =>
                        selectMode ? toggleSelectKey(key) : onOpenDoc(setId, doc.id)
                      }
                      className={`group flex cursor-pointer items-center gap-3.5 px-4 py-3 transition-colors ${
                        selectMode && isSelected
                          ? dark
                            ? 'bg-[var(--sr-accent)]/15'
                            : 'bg-[var(--sr-accent)]/8'
                          : dark
                            ? 'hover:bg-white/[0.04]'
                            : 'hover:bg-black/[0.025]'
                      }`}
                    >
                      {selectMode && (
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-all ${
                            isSelected
                              ? 'border-[var(--sr-accent)] bg-[var(--sr-accent)] text-white'
                              : dark
                                ? 'border-white/35 bg-white/5 text-transparent'
                                : 'border-black/25 bg-white text-transparent'
                          }`}
                        >
                          <Check size={12} strokeWidth={2.8} />
                        </span>
                      )}
                      <div className="w-[38px] shrink-0">
                        <PdfCoverThumb
                          studySetId={setId}
                          docId={doc.id}
                          docSize={doc.size}
                          title={doc.title || doc.filename}
                          format={doc.format}
                          hasCover={doc.hasCover}
                          theme={theme}
                          className="rounded-[4px]"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13.5px] font-medium">
                          {doc.title || doc.filename}
                        </div>
                        <div className={`mt-0.5 flex flex-wrap items-center gap-2 text-[11.5px] tabular-nums ${textMuted}`}>
                          <span>{formatSize(doc.size)}</span>
                          <span>·</span>
                          <span>{doc.lastReadAt ? formatRecentTime(doc.lastReadAt) : formatDate(doc.addedAt)}</span>
                          {!isStandalone && studySets.length > 1 && (
                            <>
                              <span>·</span>
                              <span className="max-w-[140px] truncate">{setName}</span>
                            </>
                          )}
                          {doc.pageCount && (
                            <>
                              <span>·</span>
                              <span>
                                {doc.lastPage && doc.lastPage > 1
                                  ? `读至 P.${doc.lastPage} / ${doc.pageCount}`
                                  : `${doc.pageCount} 页`}
                              </span>
                            </>
                          )}
                          {exCount > 0 && (
                            <>
                              <span>·</span>
                              <span>{exCount} 摘录</span>
                            </>
                          )}
                          {formatReadingTime(doc.readSeconds) && (
                            <>
                              <span>·</span>
                              <span className="inline-flex items-center gap-0.5 text-[var(--sr-accent)]">
                                <Clock size={10.5} />
                                {formatReadingTime(doc.readSeconds)}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                      {!selectMode && (
                        <button
                          type="button"
                          aria-label="删除文档"
                          onClick={(e) => void handleRemove(setId, doc, e)}
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full opacity-0 transition-opacity group-hover:opacity-100 ${
                            dark ? 'text-[#8e8e93] hover:bg-rose-500/20 hover:text-rose-300' : 'text-[#8e8e93] hover:bg-rose-50 hover:text-rose-600'
                          }`}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Floating Frosted Batch Action Bar for File Multi-Select */}
      {selectMode && (
        <div
          className={`fixed bottom-[62px] left-1/2 z-40 flex max-w-[calc(100%-24px)] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-full border px-3.5 py-2 shadow-xl backdrop-blur-xl md:absolute md:bottom-6 ${
            dark
              ? 'border-white/15 bg-[#222228]/92 text-white'
              : 'border-black/10 bg-white/92 text-[#1c1c1e]'
          }`}
        >
          <span className="px-1.5 text-[12px] font-semibold tabular-nums">
            已选 {visibleSelectedRefs.length} 份
          </span>
          <button
            type="button"
            onClick={toggleSelectAllVisible}
            className={`h-[30px] rounded-full px-3 text-[12px] font-medium transition-colors ${
              dark ? 'bg-white/10 hover:bg-white/16' : 'bg-black/[0.06] hover:bg-black/[0.1]'
            }`}
          >
            {allVisibleSelected ? '取消全选' : '全选'}
          </button>
          {onCreateStudySetFromExistingDocs && (
            <button
              type="button"
              disabled={visibleSelectedRefs.length === 0 || batchBusy}
              onClick={() => void handleBatchCreateStudySet()}
              className="updf-ai-btn inline-flex h-[30px] items-center gap-1 rounded-full px-3 text-[12px] font-medium disabled:opacity-40"
            >
              <FolderPlus size={13} />
              <span>组成学习集</span>
            </button>
          )}
          <button
            type="button"
            disabled={visibleSelectedRefs.length === 0 || batchBusy}
            onClick={() => void handleBatchDeleteDocs()}
            className="inline-flex h-[30px] items-center gap-1 rounded-full bg-rose-500 px-3 text-[12px] font-medium text-white transition-colors hover:bg-rose-600 disabled:opacity-40"
          >
            <Trash2 size={13} />
            <span>{batchBusy ? '处理中…' : `批量删除 (${visibleSelectedRefs.length})`}</span>
          </button>
          <button
            type="button"
            onClick={exitSelectMode}
            className={`h-[30px] rounded-full px-2.5 text-[12px] ${textMuted} hover:text-current`}
          >
            完成
          </button>
        </div>
      )}

      {/* Signature UPDF Floating Bottom-Right "+" Squircle FAB (Prioritizes direct PDF import!) */}
      {!selectMode && (
        <button
          type="button"
          disabled={uploading}
          onClick={() => pdfFileInputRef.current?.click()}
          aria-label="导入 PDF"
          className="updf-fab fixed bottom-[64px] right-5 z-30 flex h-[50px] w-[50px] items-center justify-center rounded-[16px] transition-all disabled:opacity-50 md:absolute md:bottom-6 md:right-6"
        >
          <Plus size={24} strokeWidth={2.2} />
        </button>
      )}

      {dragOver && (
        <div
          className={`pointer-events-none absolute inset-0 z-20 flex items-center justify-center border-2 border-dashed backdrop-blur-sm ${
            dark ? 'border-blue-400 bg-black/50 text-blue-300' : 'border-blue-500 bg-white/75 text-blue-600'
          }`}
        >
          <div className="text-[14px] font-medium">松开即可导入文档或整个文件夹</div>
        </div>
      )}
    </section>
  );
}

/* ============================================================================
 * 2. UPDF Files / Study Sets Page (Exact Screenshot 2 Big White Folder Tiles!)
 * ========================================================================== */

export interface StudySetsPageProps {
  theme: UiTheme;
  studySets: StudySet[];
  activeStudySetId: string | null;
  onSelectStudySet: (setId: string) => void;
  onCreateStudySet: (name: string) => Promise<void>;
  onCreateStudySetFromFiles?: (files: File[]) => Promise<void>;
  onCreateStudySetFromFolder?: (payload: FolderImportPayload) => Promise<void>;
  onOpenCreateStudySetFromLibrary?: () => void;
  onRenameStudySet: (setId: string, name: string) => Promise<void>;
  onDeleteStudySet: (setId: string) => Promise<void>;
  onDeleteStudySets?: (setIds: string[]) => Promise<void>;
  onDeleteDocs?: (items: DocRef[]) => Promise<void>;
  onOpenDocFromSet: (setId: string, docId: string) => void;
  onEnterStudySet?: (setId: string) => void;
  onUploadPdfToSet: (setId: string, file: File) => Promise<void>;
  onImportFolderToSet?: (setId: string, payload: FolderImportPayload) => Promise<void>;
}

const FOLDER_ACCENTS = [
  'text-[#3b82f6] bg-[#3b82f6]/12',
  'text-[#10b981] bg-[#10b981]/12',
  'text-[#8b5cf6] bg-[#8b5cf6]/12',
  'text-[#f59e0b] bg-[#f59e0b]/12',
  'text-[#ec4899] bg-[#ec4899]/12',
];

export function StudySetsPage({
  theme,
  studySets,
  activeStudySetId,
  onSelectStudySet,
  onCreateStudySet,
  onCreateStudySetFromFiles,
  onCreateStudySetFromFolder,
  onOpenCreateStudySetFromLibrary,
  onRenameStudySet,
  onDeleteStudySet,
  onDeleteStudySets,
  onDeleteDocs,
  onOpenDocFromSet,
  onEnterStudySet,
  onUploadPdfToSet,
  onImportFolderToSet,
}: StudySetsPageProps) {
  const dark = theme === 'dark';
  const [openedSetId, setOpenedSetId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [creatingFromFiles, setCreatingFromFiles] = useState(false);
  const [importingFolder, setImportingFolder] = useState(false);
  const [folderProgress, setFolderProgress] = useState<{ done: number; total: number } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [selectSetMode, setSelectSetMode] = useState(false);
  const [selectedSetIds, setSelectedSetIds] = useState<Set<string>>(() => new Set());
  const [selectDocMode, setSelectDocMode] = useState(false);
  const [selectedDocIds, setSelectedDocIds] = useState<Set<string>>(() => new Set());
  const [batchDeleting, setBatchDeleting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const setFolderInputRef = useRef<HTMLInputElement | null>(null);
  const newSetFilesRef = useRef<HTMLInputElement | null>(null);
  const newSetFolderRef = useRef<HTMLInputElement | null>(null);

  const handlePickFolderForSet = async (setId: string) => {
    if (importingFolder) return;
    const native = await pickNativeDirectory();
    if (native.supported) {
      if (!native.dirPath || !onImportFolderToSet) return;
      setImportingFolder(true);
      try {
        await onImportFolderToSet(setId, { dirPath: native.dirPath });
      } finally {
        setImportingFolder(false);
      }
      return;
    }
    setFolderInputRef.current?.click();
  };

  const handlePickFolderForNewSet = async () => {
    if (creatingFromFiles || importingFolder) return;
    const native = await pickNativeDirectory();
    if (native.supported) {
      if (!native.dirPath || !onCreateStudySetFromFolder) return;
      setImportingFolder(true);
      try {
        await onCreateStudySetFromFolder({ dirPath: native.dirPath });
      } finally {
        setImportingFolder(false);
      }
      return;
    }
    newSetFolderRef.current?.click();
  };

  const openedSet = useMemo(
    () => (openedSetId ? studySets.find((s) => s.id === openedSetId) ?? null : null),
    [openedSetId, studySets]
  );

  // Only show real user-created Study Sets here (internal "单本 PDF" / "默认学习集" shelves belong in the PDF tab!)
  const userStudySets = useMemo(
    () => studySets.filter((s) => !isSystemStandaloneShelf(s)),
    [studySets]
  );
  const sortedStudySets = useMemo(() => sortStudySetsByRecentRead(userStudySets), [userStudySets]);
  const openedSetDocs = useMemo(
    () => (openedSet ? sortDocsByRecentRead(openedSet.docs) : []),
    [openedSet]
  );

  const tileCls = dark ? 'updf-tile-dark' : 'updf-tile-light';
  const textMuted = 'text-[#8e8e93]';

  const handleCreate = async () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    await onCreateStudySet(trimmed);
    setNewName('');
    setCreating(false);
  };

  const handleRename = async (setId: string) => {
    const trimmed = editName.trim();
    if (trimmed) await onRenameStudySet(setId, trimmed);
    setEditingId(null);
  };

  const toggleSetSelected = (id: string) => {
    setSelectedSetIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleDocSelected = (id: string) => {
    setSelectedDocIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBatchDeleteStudySets = async () => {
    const ids = sortedStudySets.filter((s) => selectedSetIds.has(s.id)).map((s) => s.id);
    if (ids.length === 0 || batchDeleting) return;
    if (
      !window.confirm(
        `确定删除选中的 ${ids.length} 个学习集？（里面的 PDF 与文档会自动保留在「PDF」书架中，不会被删除）`
      )
    ) {
      return;
    }
    setBatchDeleting(true);
    try {
      if (onDeleteStudySets) {
        await onDeleteStudySets(ids);
      } else {
        for (const id of ids) await onDeleteStudySet(id);
      }
      setSelectSetMode(false);
      setSelectedSetIds(new Set());
    } finally {
      setBatchDeleting(false);
    }
  };

  const handleBatchDeleteOpenedDocs = async () => {
    if (!openedSet || batchDeleting) return;
    const items = openedSetDocs
      .filter((d) => selectedDocIds.has(d.id))
      .map((d) => ({ setId: openedSet.id, docId: d.id }));
    if (items.length === 0) return;
    if (
      !window.confirm(`确定永久删除「${openedSet.name}」中选中的 ${items.length} 份文档？`)
    ) {
      return;
    }
    setBatchDeleting(true);
    try {
      if (onDeleteDocs) await onDeleteDocs(items);
      setSelectDocMode(false);
      setSelectedDocIds(new Set());
    } finally {
      setBatchDeleting(false);
    }
  };

  // Inside a clicked Study Set folder: spacious PDF cover shelf!
  if (openedSet) {
    return (
      <section
        className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setDragOver(true);
          }
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={async (e) => {
          e.preventDefault();
          setDragOver(false);
          const { files, folderName } = await extractDroppedFiles(e.dataTransfer);
          if (files.length === 0) return;
          if (onImportFolderToSet) {
            setImportingFolder(true);
            setFolderProgress(null);
            try {
              await onImportFolderToSet(openedSet.id, {
                files,
                folderName,
                onProgress: (done, total) => setFolderProgress({ done, total }),
              });
            } finally {
              setImportingFolder(false);
              setFolderProgress(null);
            }
          } else {
            for (const f of files) await onUploadPdfToSet(openedSet.id, f);
          }
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPTED_DOC_INPUT}
          multiple
          className="hidden"
          onChange={async (e) => {
            const files = e.target.files ? Array.from(e.target.files) : [];
            e.target.value = '';
            for (const f of files) await onUploadPdfToSet(openedSet.id, f);
          }}
        />
        <input
          ref={setFolderInputRef}
          type="file"
          {...FOLDER_INPUT_ATTRS}
          multiple
          className="hidden"
          onChange={async (e) => {
            const files = e.target.files ? Array.from(e.target.files) : [];
            e.target.value = '';
            if (files.length === 0 || !onImportFolderToSet) return;
            setImportingFolder(true);
            setFolderProgress(null);
            try {
              await onImportFolderToSet(openedSet.id, {
                files,
                onProgress: (done, total) => setFolderProgress({ done, total }),
              });
            } finally {
              setImportingFolder(false);
              setFolderProgress(null);
            }
          }}
        />
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6 sm:px-9 sm:py-7">
          <div className="mx-auto max-w-5xl">
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setOpenedSetId(null);
                    setSelectDocMode(false);
                    setSelectedDocIds(new Set());
                  }}
                  className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
                    dark ? 'bg-white/10 hover:bg-white/15' : 'bg-white shadow-sm hover:bg-white/80'
                  }`}
                >
                  <ArrowLeft size={16} />
                </button>
                <div>
                  <h1 className="text-[20px] font-bold tracking-tight">{openedSet.name}</h1>
                  <div className={`text-[12px] ${textMuted}`}>{openedSet.docs.length} 份学习资料</div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {openedSet.docs.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      onEnterStudySet
                        ? onEnterStudySet(openedSet.id)
                        : onOpenDocFromSet(openedSet.id, openedSet.docs[0].id)
                    }
                    className="updf-ai-btn inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[12.5px] font-medium"
                  >
                    <BookOpen size={14} /> 进入学习集（同时打开 {openedSet.docs.length} 份）
                  </button>
                )}
                <button
                  type="button"
                  disabled={importingFolder}
                  onClick={() => void handlePickFolderForSet(openedSet.id)}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[12.5px] font-medium transition-all disabled:opacity-50 ${
                    dark ? 'bg-white/12 text-white hover:bg-white/18' : 'bg-white text-[#1c1c1e] shadow-sm hover:bg-white/80'
                  }`}
                >
                  <FolderUp size={14} />
                  <span>
                    {importingFolder
                      ? folderProgress
                        ? `导入中 ${folderProgress.done}/${folderProgress.total}`
                        : '导入中…'
                      : '导入文件夹'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[12.5px] font-medium transition-all ${
                    dark ? 'bg-white/12 text-white hover:bg-white/18' : 'bg-white text-[#1c1c1e] shadow-sm hover:bg-white/80'
                  }`}
                >
                  <FileUp size={14} /> 添加文档
                </button>
                {openedSet.docs.length > 0 && onDeleteDocs && (
                  <button
                    type="button"
                    onClick={() => {
                      if (selectDocMode) {
                        setSelectDocMode(false);
                        setSelectedDocIds(new Set());
                      } else {
                        setSelectDocMode(true);
                      }
                    }}
                    className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-medium transition-all ${
                      selectDocMode
                        ? 'updf-ai-btn'
                        : dark
                          ? 'bg-white/12 text-white hover:bg-white/18'
                          : 'bg-white text-[#1c1c1e] shadow-sm hover:bg-white/80'
                    }`}
                  >
                    <CheckSquare size={14} />
                    <span>{selectDocMode ? '退出多选' : '多选'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    if (
                      !window.confirm(
                        `确定删除学习集「${openedSet.name}」？（里面的 PDF 与文档会自动保留在「PDF」书架中，不会被删除）`
                      )
                    ) {
                      return;
                    }
                    const targetId = openedSet.id;
                    setOpenedSetId(null);
                    setSelectDocMode(false);
                    setSelectedDocIds(new Set());
                    await onDeleteStudySet(targetId);
                  }}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-medium transition-all ${
                    dark
                      ? 'bg-rose-500/18 text-rose-300 hover:bg-rose-500 hover:text-white'
                      : 'bg-rose-50 text-rose-600 shadow-xs hover:bg-rose-500 hover:text-white'
                  }`}
                >
                  <Trash2 size={14} />
                  <span>删除学习集</span>
                </button>
              </div>
            </div>

            {openedSet.docs.length === 0 ? (
              <div
                className={`flex flex-col items-center justify-center gap-3 rounded-[16px] py-16 text-center ${tileCls}`}
              >
                <FileText size={30} strokeWidth={1.3} className={textMuted} />
                <div className="text-[13px] font-medium">这个学习集还是空的</div>
                <div className={`text-[12px] ${textMuted}`}>可单选文档，或一键导入整个文件夹（也支持直接拖入文件夹）</div>
                <div className="mt-1 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="updf-ai-btn inline-flex h-[32px] items-center gap-1.5 rounded-full px-4 text-[12px] font-medium"
                  >
                    <FileUp size={13.5} /> 添加文档
                  </button>
                  <button
                    type="button"
                    disabled={importingFolder}
                    onClick={() => void handlePickFolderForSet(openedSet.id)}
                    className={`inline-flex h-[32px] items-center gap-1.5 rounded-full px-4 text-[12px] font-medium transition-colors ${
                      dark ? 'bg-white/10 text-white hover:bg-white/16' : 'bg-black/[0.06] text-[#1c1c1e] hover:bg-black/[0.1]'
                    }`}
                  >
                    <FolderUp size={13.5} /> 导入文件夹
                  </button>
                </div>
              </div>
            ) : (
              <div className={`grid grid-cols-2 gap-x-5 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 ${selectDocMode ? 'pb-20' : ''}`}>
                {openedSetDocs.map((doc) => {
                  const isSel = selectedDocIds.has(doc.id);
                  return (
                  <div
                    key={doc.id}
                    onClick={() =>
                      selectDocMode
                        ? toggleDocSelected(doc.id)
                        : onOpenDocFromSet(openedSet.id, doc.id)
                    }
                    className="group flex cursor-pointer flex-col"
                  >
                    <div
                      className={`relative rounded-[9px] transition-transform duration-200 ${
                        selectDocMode
                          ? isSel
                            ? 'ring-2 ring-[var(--sr-accent)] ring-offset-2 ring-offset-transparent'
                            : 'opacity-85 hover:opacity-100'
                          : 'group-hover:-translate-y-1'
                      }`}
                    >
                      <PdfCoverThumb
                        studySetId={openedSet.id}
                        docId={doc.id}
                        docSize={doc.size}
                        title={doc.title || doc.filename}
                        format={doc.format}
                        hasCover={doc.hasCover}
                        theme={theme}
                      />
                      {selectDocMode ? (
                        <span
                          className={`absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-full border transition-all ${
                            isSel
                              ? 'border-[var(--sr-accent)] bg-[var(--sr-accent)] text-white shadow-sm'
                              : dark
                                ? 'border-white/50 bg-black/45 text-transparent backdrop-blur-sm'
                                : 'border-black/25 bg-white/85 text-transparent shadow-xs backdrop-blur-sm'
                          }`}
                        >
                          <Check size={13} strokeWidth={2.8} />
                        </span>
                      ) : (
                        onDeleteDocs && (
                          <button
                            type="button"
                            aria-label="删除文档"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (window.confirm(`确定删除文档「${doc.title || doc.filename}」？`)) {
                                void onDeleteDocs([{ setId: openedSet.id, docId: doc.id }]);
                              }
                            }}
                            className={`absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full opacity-0 backdrop-blur-md transition-opacity group-hover:opacity-100 ${
                              dark
                                ? 'bg-black/60 text-white hover:bg-rose-500'
                                : 'bg-white/85 text-[#555] shadow-sm hover:bg-rose-500 hover:text-white'
                            }`}
                          >
                            <Trash2 size={12} />
                          </button>
                        )
                      )}
                    </div>
                    <div className="mt-2 line-clamp-2 text-[12.5px] font-medium leading-snug">
                      {doc.title || doc.filename}
                    </div>
                    <div className={`mt-0.5 text-[11px] tabular-nums ${textMuted}`}>
                      {doc.lastPage && doc.lastPage > 1
                        ? `P.${doc.lastPage}${doc.pageCount ? `/${doc.pageCount}` : ''}${formatReadingTime(doc.readSeconds) ? ` · ${formatReadingTime(doc.readSeconds)}` : ''}`
                        : formatReadingTime(doc.readSeconds)
                          ? `已读 ${formatReadingTime(doc.readSeconds)}`
                          : doc.lastReadAt
                            ? formatRecentTime(doc.lastReadAt)
                            : `${formatSize(doc.size)}${doc.pageCount ? ` · ${doc.pageCount} 页` : ''}`}
                    </div>
                  </div>
                );
                })}
              </div>
            )}
          </div>
        </div>

        {selectDocMode ? (
          <div
            className={`fixed bottom-[62px] left-1/2 z-40 flex max-w-[calc(100%-24px)] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-full border px-3.5 py-2 shadow-xl backdrop-blur-xl md:absolute md:bottom-6 ${
              dark
                ? 'border-white/15 bg-[#222228]/92 text-white'
                : 'border-black/10 bg-white/92 text-[#1c1c1e]'
            }`}
          >
            <span className="px-1.5 text-[12px] font-semibold tabular-nums">
              已选 {selectedDocIds.size} 份
            </span>
            <button
              type="button"
              onClick={() =>
                selectedDocIds.size === openedSetDocs.length
                  ? setSelectedDocIds(new Set())
                  : setSelectedDocIds(new Set(openedSetDocs.map((d) => d.id)))
              }
              className={`h-[30px] rounded-full px-3 text-[12px] font-medium ${
                dark ? 'bg-white/10 hover:bg-white/16' : 'bg-black/[0.06] hover:bg-black/[0.1]'
              }`}
            >
              {selectedDocIds.size === openedSetDocs.length ? '取消全选' : '全选'}
            </button>
            <button
              type="button"
              disabled={selectedDocIds.size === 0 || batchDeleting}
              onClick={() => void handleBatchDeleteOpenedDocs()}
              className="inline-flex h-[30px] items-center gap-1 rounded-full bg-rose-500 px-3 text-[12px] font-medium text-white hover:bg-rose-600 disabled:opacity-40"
            >
              <Trash2 size={13} />
              <span>{batchDeleting ? '删除中…' : `批量删除 (${selectedDocIds.size})`}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectDocMode(false);
                setSelectedDocIds(new Set());
              }}
              className={`h-[30px] rounded-full px-2.5 text-[12px] ${textMuted} hover:text-current`}
            >
              完成
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label="添加文档到此学习集"
            className="updf-fab fixed bottom-[64px] right-5 z-30 flex h-[50px] w-[50px] items-center justify-center rounded-[16px] transition-all md:absolute md:bottom-6 md:right-6"
          >
            <Plus size={24} strokeWidth={2.2} />
          </button>
        )}

        {dragOver && (
          <div
            className={`pointer-events-none absolute inset-0 z-20 flex items-center justify-center border-2 border-dashed backdrop-blur-sm ${
              dark ? 'border-blue-400 bg-black/50 text-blue-300' : 'border-blue-500 bg-white/75 text-blue-600'
            }`}
          >
            <div className="text-[14px] font-medium">松开即可将文档或文件夹加入「{openedSet.name}」</div>
          </div>
        )}
      </section>
    );
  }

  // Root Study Sets visual collage grid (Real Multi-PDF Cover Collage per Study Set!)
  return (
    <section
      className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={async (e) => {
        e.preventDefault();
        setDragOver(false);
        const { files, folderName } = await extractDroppedFiles(e.dataTransfer);
        if (files.length === 0) return;
        if (folderName && onCreateStudySetFromFolder) {
          setImportingFolder(true);
          setFolderProgress(null);
          try {
            await onCreateStudySetFromFolder({
              files,
              folderName,
              onProgress: (done, total) => setFolderProgress({ done, total }),
            });
          } finally {
            setImportingFolder(false);
            setFolderProgress(null);
          }
        } else if (onCreateStudySetFromFiles) {
          setCreatingFromFiles(true);
          try {
            await onCreateStudySetFromFiles(files);
          } finally {
            setCreatingFromFiles(false);
          }
        }
      }}
    >
      <input
        ref={newSetFilesRef}
        type="file"
        accept={ACCEPTED_DOC_INPUT}
        multiple
        className="hidden"
        onChange={async (e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = '';
          if (files.length === 0 || !onCreateStudySetFromFiles) return;
          setCreatingFromFiles(true);
          try {
            await onCreateStudySetFromFiles(files);
          } finally {
            setCreatingFromFiles(false);
          }
        }}
      />
      <input
        ref={newSetFolderRef}
        type="file"
        {...FOLDER_INPUT_ATTRS}
        multiple
        className="hidden"
        onChange={async (e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = '';
          if (files.length === 0 || !onCreateStudySetFromFolder) return;
          setImportingFolder(true);
          setFolderProgress(null);
          try {
            await onCreateStudySetFromFolder({
              files,
              onProgress: (done, total) => setFolderProgress({ done, total }),
            });
          } finally {
            setImportingFolder(false);
            setFolderProgress(null);
          }
        }}
      />

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6 sm:px-9 sm:py-7">
        <div className="mx-auto max-w-5xl">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-[22px] font-bold tracking-tight">学习集</h1>
              <p className={`mt-0.5 text-[12px] ${textMuted}`}>
                点击卡片直接同时打开全部文档研学 · 新建时自动以第一份文档命名
              </p>
            </div>
            <div className="flex items-center gap-2">
              {creating ? (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    autoFocus
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleCreate();
                      if (e.key === 'Escape') setCreating(false);
                    }}
                    placeholder="输入空学习集名称…"
                    className={`h-8 w-[180px] rounded-full border px-3 text-[12px] outline-none ${
                      dark
                        ? 'border-white/15 bg-[#242428] text-white'
                        : 'border-black/10 bg-white text-[#1c1c1e]'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => void handleCreate()}
                    className="updf-ai-btn h-8 rounded-full px-3.5 text-[12px] font-medium"
                  >
                    创建
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreating(false)}
                    className={`flex h-7 w-7 items-center justify-center rounded-full ${textMuted}`}
                  >
                    <X size={14} />
                  </button>
                </div>
              ) : (
                <>
                  {onOpenCreateStudySetFromLibrary && (
                    <button
                      type="button"
                      disabled={creatingFromFiles || importingFolder}
                      onClick={onOpenCreateStudySetFromLibrary}
                      className="updf-ai-btn inline-flex h-[34px] items-center gap-1.5 rounded-full px-4 text-[12.5px] font-medium disabled:opacity-50"
                    >
                      <FolderPlus size={14} />
                      <span>从已导入 PDF 建集</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={creatingFromFiles || importingFolder}
                    onClick={() =>
                      onCreateStudySetFromFiles
                        ? newSetFilesRef.current?.click()
                        : setCreating(true)
                    }
                    className={`inline-flex h-[34px] items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-medium transition-colors disabled:opacity-50 ${
                      onOpenCreateStudySetFromLibrary
                        ? dark
                          ? 'bg-white/[0.1] text-white hover:bg-white/[0.16]'
                          : 'border border-[#dcdce4] bg-white text-[#111114] shadow-xs hover:bg-[#f4f4f6]'
                        : 'updf-ai-btn px-4'
                    }`}
                  >
                    <FileUp size={14} />
                    <span>{creatingFromFiles ? '正在创建…' : '导入本地文档建集'}</span>
                  </button>
                  {onCreateStudySetFromFolder && (
                    <button
                      type="button"
                      disabled={creatingFromFiles || importingFolder}
                      onClick={() => void handlePickFolderForNewSet()}
                      className={`inline-flex h-[34px] items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-medium transition-colors disabled:opacity-50 ${
                        dark
                          ? 'bg-white/[0.1] text-white hover:bg-white/[0.16]'
                          : 'bg-white text-[#1c1c1e] shadow-xs hover:bg-black/[0.03]'
                      }`}
                    >
                      <FolderUp size={14} />
                      <span>
                        {importingFolder
                          ? folderProgress
                            ? `导入中 ${folderProgress.done}/${folderProgress.total}`
                            : '导入文件夹…'
                          : '导入文件夹建集'}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setCreating(true)}
                    className={`inline-flex h-[34px] items-center gap-1 rounded-full px-3 text-[12px] font-medium transition-colors ${
                      dark
                        ? 'bg-white/[0.08] text-[#d1d1d6] hover:bg-white/[0.14]'
                        : 'bg-white text-[#3a3a3c] shadow-xs hover:bg-black/[0.03]'
                    }`}
                  >
                    <Plus size={13.5} />
                    <span>空学习集</span>
                  </button>
                  {sortedStudySets.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (selectSetMode) {
                          setSelectSetMode(false);
                          setSelectedSetIds(new Set());
                        } else {
                          setSelectSetMode(true);
                        }
                      }}
                      className={`inline-flex h-[34px] items-center gap-1 rounded-full px-3 text-[12px] font-medium transition-colors ${
                        selectSetMode
                          ? 'updf-ai-btn'
                          : dark
                            ? 'bg-white/[0.08] text-[#d1d1d6] hover:bg-white/[0.14]'
                            : 'bg-white text-[#3a3a3c] shadow-xs hover:bg-black/[0.03]'
                      }`}
                    >
                      <CheckSquare size={13.5} />
                      <span>{selectSetMode ? '退出多选' : '多选'}</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {sortedStudySets.length === 0 ? (
            <div className={`flex flex-col items-center justify-center rounded-[18px] px-6 py-16 text-center ${tileCls}`}>
              <FolderOpen size={34} className="mb-3 opacity-35" />
              <div className="text-[14px] font-medium">还没有创建学习集</div>
              <div className={`mt-1.5 max-w-sm text-[12px] ${textMuted}`}>
                单独阅读的 PDF 会安静保存在左侧「PDF」书架里；需要把多本书打包在一起研读时，点击右上角「选文档新建学习集」或「空学习集」即可。
              </div>
            </div>
          ) : (
          <div className={`grid grid-cols-2 gap-x-5 gap-y-6 sm:grid-cols-3 md:grid-cols-4 ${selectSetMode ? 'pb-20' : ''}`}>
            {sortedStudySets.map((set, idx) => {
              const active = set.id === activeStudySetId;
              const isSetSelected = selectedSetIds.has(set.id);
              const accent = FOLDER_ACCENTS[idx % FOLDER_ACCENTS.length];
              const isEditing = editingId === set.id;
              const sortedDocs = sortDocsByRecentRead(set.docs);
              const previewDocs = sortedDocs.slice(0, 4);
              const extraCount = Math.max(0, set.docs.length - 4);
              const setLastRead = getStudySetLastReadAt(set);

              return (
                <div
                  key={set.id}
                  onClick={() => {
                    if (selectSetMode) {
                      toggleSetSelected(set.id);
                      return;
                    }
                    if (set.docs.length > 0 && onEnterStudySet) {
                      onEnterStudySet(set.id);
                    } else {
                      onSelectStudySet(set.id);
                      setOpenedSetId(set.id);
                    }
                  }}
                  className="group relative flex cursor-pointer flex-col"
                >
                  {/* Visual Multi-PDF Cover Collage Card */}
                  <div
                    className={`relative aspect-[4/4.3] w-full overflow-hidden rounded-[16px] p-2.5 transition-all duration-200 ${tileCls} ${
                      selectSetMode
                        ? isSetSelected
                          ? 'ring-2 ring-[var(--sr-accent)]'
                          : 'opacity-85 hover:opacity-100'
                        : `group-hover:-translate-y-1 ${
                            active ? (dark ? 'ring-1 ring-white/55' : 'ring-1 ring-[#111114]/65') : ''
                          }`
                    }`}
                  >
                    {previewDocs.length === 0 ? (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-2">
                        <div className={`flex h-12 w-12 items-center justify-center rounded-[14px] ${accent}`}>
                          <Folder size={24} strokeWidth={1.7} />
                        </div>
                        <span className={`text-[11px] ${textMuted}`}>点击添加文档</span>
                      </div>
                    ) : previewDocs.length === 1 ? (
                      <div className="mx-auto flex h-full w-[76%] items-center justify-center">
                        <PdfCoverThumb
                          studySetId={set.id}
                          docId={previewDocs[0].id}
                          docSize={previewDocs[0].size}
                          title={previewDocs[0].title || previewDocs[0].filename}
                          format={previewDocs[0].format}
                          hasCover={previewDocs[0].hasCover}
                          theme={theme}
                          className="h-full w-full"
                        />
                      </div>
                    ) : previewDocs.length === 2 ? (
                      <div className="grid h-full w-full grid-cols-2 items-center gap-2">
                        {previewDocs.map((d) => (
                          <PdfCoverThumb
                            key={d.id}
                            studySetId={set.id}
                            docId={d.id}
                            docSize={d.size}
                            title={d.title || d.filename}
                            format={d.format}
                            hasCover={d.hasCover}
                            theme={theme}
                            className="rounded-[6px]"
                          />
                        ))}
                      </div>
                    ) : (
                      <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-1.5">
                        {previewDocs.map((d, ci) => (
                          <div key={d.id} className="relative h-full w-full overflow-hidden rounded-[6px]">
                            <PdfCoverThumb
                              studySetId={set.id}
                              docId={d.id}
                              docSize={d.size}
                              title={d.title || d.filename}
                              format={d.format}
                              hasCover={d.hasCover}
                              theme={theme}
                              className="h-full w-full rounded-[6px]"
                            />
                            {ci === 3 && extraCount > 0 && (
                              <div className="absolute inset-0 flex items-center justify-center bg-black/55 text-[13px] font-semibold text-white backdrop-blur-[1px]">
                                +{extraCount}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {selectSetMode ? (
                      <span
                        className={`absolute left-2.5 top-2.5 flex h-6 w-6 items-center justify-center rounded-full border transition-all ${
                          isSetSelected
                            ? 'border-[var(--sr-accent)] bg-[var(--sr-accent)] text-white shadow-sm'
                            : dark
                              ? 'border-white/50 bg-black/45 text-transparent backdrop-blur-sm'
                              : 'border-black/25 bg-white/85 text-transparent shadow-xs backdrop-blur-sm'
                        }`}
                      >
                        <Check size={13} strokeWidth={2.8} />
                      </span>
                    ) : (
                      /* Actions: Manage folder docs / Rename / Delete (always visible on touchscreens!) */
                      <div
                        className={`absolute right-2 top-2 flex items-center gap-0.5 rounded-full p-0.5 opacity-95 backdrop-blur-md transition-opacity md:opacity-0 md:group-hover:opacity-100 ${
                          dark ? 'bg-black/65 text-white' : 'bg-white/90 text-[#3a3a3c] shadow-sm'
                        }`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          data-tip="管理文档"
                          data-tip-pos="top"
                          onClick={() => {
                            onSelectStudySet(set.id);
                            setOpenedSetId(set.id);
                          }}
                          className="rounded-full p-1.5 hover:bg-black/10 dark:hover:bg-white/15"
                        >
                          <FolderOpen size={12.5} />
                        </button>
                        <button
                          type="button"
                          data-tip="重命名"
                          data-tip-pos="top"
                          onClick={() => {
                            setEditingId(set.id);
                            setEditName(set.name);
                          }}
                          className="rounded-full p-1.5 hover:bg-black/10 dark:hover:bg-white/15"
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          type="button"
                          data-tip="删除学习集"
                          data-tip-pos="top"
                          aria-label={`删除学习集 ${set.name}`}
                          onClick={() => {
                            if (
                              window.confirm(
                                `确定删除学习集「${set.name}」？（里面的 PDF 与文档会自动保留在「PDF」书架中，不会被删除）`
                              )
                            ) {
                              void onDeleteStudySet(set.id);
                            }
                          }}
                          className="rounded-full p-1.5 text-rose-500 hover:bg-rose-500/20"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Study Set Title & Doc Count below Collage */}
                  <div className="mt-2 px-0.5">
                    {isEditing ? (
                      <input
                        type="text"
                        autoFocus
                        value={editName}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setEditName(e.target.value)}
                        onBlur={() => void handleRename(set.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleRename(set.id);
                          if (e.key === 'Escape') setEditingId(null);
                        }}
                        className={`h-6 w-full rounded border px-1.5 text-[12.5px] outline-none ${
                          dark ? 'border-white/50 bg-[#1c1c1e] text-white' : 'border-[#111114] bg-white'
                        }`}
                      />
                    ) : (
                      <div className="line-clamp-2 text-[13px] font-medium leading-snug">
                        {set.name}
                      </div>
                    )}
                    <div className={`mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums ${textMuted}`}>
                      <span>{set.docs.length} 份</span>
                      {formatReadingTime(getStudySetReadSeconds(set)) && (
                        <>
                          <span>·</span>
                          <span className="inline-flex items-center gap-0.5 font-medium text-[var(--sr-accent)]">
                            <Clock size={10.5} />
                            {formatReadingTime(getStudySetReadSeconds(set))}
                          </span>
                        </>
                      )}
                      {setLastRead > 0 && (
                        <>
                          <span>·</span>
                          <span>{formatRecentTime(setLastRead)}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          )}
        </div>
      </div>

      {/* Floating Batch Action Bar for StudySet Multi-Select OR Signature UPDF "+" FAB */}
      {selectSetMode ? (
        <div
          className={`fixed bottom-[62px] left-1/2 z-40 flex max-w-[calc(100%-24px)] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-full border px-3.5 py-2 shadow-xl backdrop-blur-xl md:absolute md:bottom-6 ${
            dark
              ? 'border-white/15 bg-[#222228]/92 text-white'
              : 'border-black/10 bg-white/92 text-[#1c1c1e]'
          }`}
        >
          <span className="px-1.5 text-[12px] font-semibold tabular-nums">
            已选 {selectedSetIds.size} 个学习集
          </span>
          <button
            type="button"
            onClick={() =>
              selectedSetIds.size === sortedStudySets.length
                ? setSelectedSetIds(new Set())
                : setSelectedSetIds(new Set(sortedStudySets.map((s) => s.id)))
            }
            className={`h-[30px] rounded-full px-3 text-[12px] font-medium ${
              dark ? 'bg-white/10 hover:bg-white/16' : 'bg-black/[0.06] hover:bg-black/[0.1]'
            }`}
          >
            {selectedSetIds.size === sortedStudySets.length ? '取消全选' : '全选'}
          </button>
          <button
            type="button"
            disabled={selectedSetIds.size === 0 || batchDeleting}
            onClick={() => void handleBatchDeleteStudySets()}
            className="inline-flex h-[30px] items-center gap-1 rounded-full bg-rose-500 px-3 text-[12px] font-medium text-white hover:bg-rose-600 disabled:opacity-40"
          >
            <Trash2 size={13} />
            <span>{batchDeleting ? '删除中…' : `批量删除 (${selectedSetIds.size})`}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectSetMode(false);
              setSelectedSetIds(new Set());
            }}
            className={`h-[30px] rounded-full px-2.5 text-[12px] ${textMuted} hover:text-current`}
          >
            完成
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={creatingFromFiles || importingFolder}
          onClick={() =>
            onCreateStudySetFromFiles ? newSetFilesRef.current?.click() : setCreating(true)
          }
          aria-label="选择文档新建学习集"
          className="updf-fab fixed bottom-[64px] right-5 z-30 flex h-[50px] w-[50px] items-center justify-center rounded-[16px] transition-all disabled:opacity-50 md:absolute md:bottom-6 md:right-6"
        >
          <Plus size={24} strokeWidth={2.2} />
        </button>
      )}

      {dragOver && (
        <div
          className={`pointer-events-none absolute inset-0 z-20 flex items-center justify-center border-2 border-dashed backdrop-blur-sm ${
            dark ? 'border-blue-400 bg-black/50 text-blue-300' : 'border-blue-500 bg-white/75 text-blue-600'
          }`}
        >
          <div className="text-[14px] font-medium">松开即可直接新建学习集</div>
        </div>
      )}
    </section>
  );
}
