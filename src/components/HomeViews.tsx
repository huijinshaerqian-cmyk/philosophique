import { useMemo, useRef, useState, type DragEvent } from 'react';
import {
  ArrowLeft,
  BookOpen,
  FileText,
  FileUp,
  Folder,
  FolderOpen,
  FolderUp,
  LayoutGrid,
  Layers,
  List,
  Pencil,
  Plus,
  Quote,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { Excerpt, StudyDoc, StudySet, UiTheme } from '../../shared/types';
import {
  ACCEPTED_DOC_EXT_RE,
  ACCEPTED_DOC_INPUT,
  FOLDER_INPUT_ATTRS,
  extractDroppedFiles,
  pickNativeDirectory,
} from '../utils/folderImport';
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

export interface PdfLibraryPageProps {
  theme: UiTheme;
  studySet: StudySet | null;
  excerpts: Excerpt[];
  dueCount?: number;
  flashcardCount?: number;
  booting: boolean;
  /** 'all' = Home with Quick Tools & all formats; 'pdf' = Pure PDF library only */
  mode?: 'all' | 'pdf';
  onOpenDoc: (docId: string) => void;
  onUploadPdf: (file: File) => Promise<void>;
  onImportFolder?: (payload: FolderImportPayload) => Promise<void>;
  onDeleteDoc: (docId: string) => Promise<void>;
  onQuickNavigate?: (target: 'review' | 'excerpts' | 'cards' | 'ai' | 'mindmap') => void;
}

export function PdfLibraryPage({
  theme,
  studySet,
  excerpts,
  dueCount = 0,
  flashcardCount = 0,
  booting,
  mode = 'all',
  onOpenDoc,
  onUploadPdf,
  onImportFolder,
  onDeleteDoc,
  onQuickNavigate,
}: PdfLibraryPageProps) {
  const dark = theme === 'dark';
  const pdfOnly = mode === 'pdf';
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const excerptCountByDoc = useMemo(() => {
    const map = new Map<string, number>();
    for (const ex of excerpts) {
      map.set(ex.anchor.docId, (map.get(ex.anchor.docId) ?? 0) + 1);
    }
    return map;
  }, [excerpts]);

  const docs = useMemo(() => {
    if (!studySet) return [];
    const base = pdfOnly
      ? studySet.docs.filter((d) => (d.format ?? (/\.pdf$/i.test(d.filename) ? 'pdf' : 'other')) === 'pdf')
      : studySet.docs;
    const q = search.trim().toLowerCase();
    const filtered = q
      ? base.filter((d) => (d.title || d.filename).toLowerCase().includes(q))
      : base;
    return sortDocsByRecentRead(filtered);
  }, [studySet, search, pdfOnly]);

  const uploadFiles = async (files: File[]) => {
    const supported = files.filter((f) =>
      pdfOnly
        ? f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
        : f.type === 'application/pdf' || ACCEPTED_DOC_EXT_RE.test(f.name)
    );
    if (supported.length === 0) return;
    setUploading(true);
    try {
      for (const f of supported) await onUploadPdf(f);
    } finally {
      setUploading(false);
    }
  };

  const handlePickFolder = async () => {
    if (!studySet || uploading) return;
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
    if (files.length === 0 || !studySet) return;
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

  const handleRemove = async (doc: StudyDoc, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!window.confirm(`确定删除文档「${doc.title || doc.filename}」？`)) return;
    await onDeleteDoc(doc.id);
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
        ref={fileInputRef}
        type="file"
        accept={pdfOnly ? 'application/pdf,.pdf' : ACCEPTED_DOC_INPUT}
        multiple
        className="hidden"
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = '';
          void uploadFiles(files);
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
                disabled={!studySet || uploading}
                onClick={() => fileInputRef.current?.click()}
                className={`flex h-[88px] flex-col items-center justify-center gap-2 rounded-[14px] transition-all ${tileCls}`}
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-blue-500/12 text-blue-500">
                  <FileUp size={19} strokeWidth={1.8} />
                </span>
                <span className="text-[12.5px] font-medium">
                  {uploading ? '导入中…' : '导入书籍/文档'}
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
          <div>
            <div className="mb-3.5 flex items-center justify-between">
              <div className="flex items-center gap-4">
                <span className="text-[15px] font-semibold">
                  {pdfOnly ? `${studySet ? studySet.name : '当前'} · PDF` : studySet ? studySet.name : '全部书籍'}
                </span>
                <span className={`text-[12px] tabular-nums ${textMuted}`}>
                  {docs.length} {pdfOnly ? '本 PDF' : '份文档'} · {excerpts.length} 条批注
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!studySet || uploading}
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

            {!studySet ? (
              <div className={`py-16 text-center text-[13px] ${textMuted}`}>
                {booting ? '正在加载书架…' : '请先在左侧选择学习集'}
              </div>
            ) : docs.length === 0 ? (
              <div
                className={`flex flex-col items-center justify-center gap-3 rounded-[16px] py-16 text-center transition-all ${tileCls}`}
              >
                <FileText size={32} strokeWidth={1.3} className={textMuted} />
                <div className="text-[13px] font-medium">
                  {search ? '没有找到匹配的文档' : '导入文档或直接拖入整个文件夹开始阅读'}
                </div>
                <div className={`text-[12px] ${textMuted}`}>
                  支持 PDF · EPUB · DOCX · Markdown · TXT · HTML
                </div>
                {!search && (
                  <div className="mt-1 flex items-center gap-2">
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => fileInputRef.current?.click()}
                      className="updf-ai-btn inline-flex h-[32px] items-center gap-1.5 rounded-full px-4 text-[12px] font-medium"
                    >
                      <FileUp size={13.5} /> 选择文档
                    </button>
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
                {docs.map((doc) => {
                  const exCount = excerptCountByDoc.get(doc.id) ?? 0;
                  return (
                    <div
                      key={doc.id}
                      onClick={() => onOpenDoc(doc.id)}
                      className="group flex cursor-pointer flex-col"
                    >
                      <div className="relative transition-transform duration-200 group-hover:-translate-y-1">
                        <PdfCoverThumb
                          studySetId={studySet.id}
                          docId={doc.id}
                          docSize={doc.size}
                          title={doc.title || doc.filename}
                          format={doc.format}
                          hasCover={doc.hasCover}
                          theme={theme}
                          className="group-hover:shadow-[0_10px_24px_rgba(0,0,0,0.12)]"
                        />
                        <button
                          type="button"
                          title="删除文档"
                          onClick={(e) => void handleRemove(doc, e)}
                          className={`absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full opacity-0 backdrop-blur-md transition-opacity group-hover:opacity-100 ${
                            dark
                              ? 'bg-black/60 text-white hover:bg-rose-500'
                              : 'bg-white/85 text-[#555] shadow-sm hover:bg-rose-500 hover:text-white'
                          }`}
                        >
                          <Trash2 size={12} />
                        </button>
                        {exCount > 0 && (
                          <span
                            className={`pointer-events-none absolute bottom-2 right-2 rounded-full px-2 py-0.5 text-[10px] font-medium tabular-nums backdrop-blur-md ${
                              dark ? 'bg-black/65 text-white' : 'bg-white/88 text-[#1c1c1e] shadow-sm'
                            }`}
                          >
                            {exCount} 摘录
                          </span>
                        )}
                      </div>
                      <div className="mt-2 px-0.5">
                        <div className="line-clamp-2 text-[12.5px] font-medium leading-snug">
                          {doc.title || doc.filename}
                        </div>
                        <div className={`mt-0.5 text-[11px] tabular-nums ${textMuted}`}>
                          {doc.lastPage && doc.lastPage > 1
                            ? `读至 P.${doc.lastPage}${doc.pageCount ? `/${doc.pageCount}` : ''}${doc.lastReadAt ? ` · ${formatRecentTime(doc.lastReadAt)}` : ''}`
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
              /* UPDF Exact Clean Cover-Row List (Screenshot 1 bottom style!) */
              <div className={`divide-y overflow-hidden rounded-[16px] ${dark ? 'divide-white/[0.06] bg-[#222226]' : 'divide-black/[0.05] bg-white/90 shadow-[0_2px_10px_rgba(0,0,0,0.035)]'}`}>
                {docs.map((doc) => {
                  const exCount = excerptCountByDoc.get(doc.id) ?? 0;
                  return (
                    <div
                      key={doc.id}
                      onClick={() => onOpenDoc(doc.id)}
                      className={`group flex cursor-pointer items-center gap-3.5 px-4 py-3 transition-colors ${
                        dark ? 'hover:bg-white/[0.04]' : 'hover:bg-black/[0.025]'
                      }`}
                    >
                      <div className="w-[38px] shrink-0">
                        <PdfCoverThumb
                          studySetId={studySet.id}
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
                        <div className={`mt-0.5 flex items-center gap-2 text-[11.5px] tabular-nums ${textMuted}`}>
                          <span>{formatSize(doc.size)}</span>
                          <span>·</span>
                          <span>{doc.lastReadAt ? formatRecentTime(doc.lastReadAt) : formatDate(doc.addedAt)}</span>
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
                        </div>
                      </div>
                      <button
                        type="button"
                        title="删除文档"
                        onClick={(e) => void handleRemove(doc, e)}
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full opacity-0 transition-opacity group-hover:opacity-100 ${
                          dark ? 'text-[#8e8e93] hover:bg-rose-500/20 hover:text-rose-300' : 'text-[#8e8e93] hover:bg-rose-50 hover:text-rose-600'
                        }`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Signature UPDF Floating Bottom-Right "+" Squircle FAB */}
      <button
        type="button"
        disabled={!studySet || uploading}
        onClick={() => fileInputRef.current?.click()}
        aria-label="导入 PDF"
        className="updf-fab fixed bottom-6 right-6 z-30 flex h-[50px] w-[50px] items-center justify-center rounded-[16px] transition-all disabled:opacity-50 md:absolute"
      >
        <Plus size={24} strokeWidth={2.2} />
      </button>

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
  onRenameStudySet: (setId: string, name: string) => Promise<void>;
  onDeleteStudySet: (setId: string) => Promise<void>;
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
  onRenameStudySet,
  onDeleteStudySet,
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

  const sortedStudySets = useMemo(() => sortStudySetsByRecentRead(studySets), [studySets]);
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
                  onClick={() => setOpenedSetId(null)}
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
              <div className="grid grid-cols-2 gap-x-5 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                {openedSetDocs.map((doc) => (
                  <div
                    key={doc.id}
                    onClick={() => onOpenDocFromSet(openedSet.id, doc.id)}
                    className="group flex cursor-pointer flex-col"
                  >
                    <div className="transition-transform duration-200 group-hover:-translate-y-1">
                      <PdfCoverThumb
                        studySetId={openedSet.id}
                        docId={doc.id}
                        docSize={doc.size}
                        title={doc.title || doc.filename}
                        format={doc.format}
                        hasCover={doc.hasCover}
                        theme={theme}
                      />
                    </div>
                    <div className="mt-2 line-clamp-2 text-[12.5px] font-medium leading-snug">
                      {doc.title || doc.filename}
                    </div>
                    <div className={`mt-0.5 text-[11px] tabular-nums ${textMuted}`}>
                      {doc.lastPage && doc.lastPage > 1
                        ? `读至 P.${doc.lastPage}${doc.pageCount ? `/${doc.pageCount}` : ''}`
                        : doc.lastReadAt
                          ? formatRecentTime(doc.lastReadAt)
                          : `${formatSize(doc.size)}${doc.pageCount ? ` · ${doc.pageCount} 页` : ''}`}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          aria-label="添加文档到此学习集"
          className="updf-fab fixed bottom-6 right-6 z-30 flex h-[50px] w-[50px] items-center justify-center rounded-[16px] transition-all md:absolute"
        >
          <Plus size={24} strokeWidth={2.2} />
        </button>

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
                  <button
                    type="button"
                    disabled={creatingFromFiles || importingFolder}
                    onClick={() =>
                      onCreateStudySetFromFiles
                        ? newSetFilesRef.current?.click()
                        : setCreating(true)
                    }
                    className="updf-ai-btn inline-flex h-[34px] items-center gap-1.5 rounded-full px-4 text-[12.5px] font-medium disabled:opacity-50"
                  >
                    <FileUp size={14} />
                    <span>{creatingFromFiles ? '正在创建…' : '选文档新建学习集'}</span>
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
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-5 gap-y-6 sm:grid-cols-3 md:grid-cols-4">
            {sortedStudySets.map((set, idx) => {
              const active = set.id === activeStudySetId;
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
                    className={`relative aspect-[4/4.3] w-full overflow-hidden rounded-[16px] p-2.5 transition-all duration-200 group-hover:-translate-y-1 ${tileCls} ${
                      active ? (dark ? 'ring-1 ring-[#7463ff]/65' : 'ring-1 ring-[#6d5dfc]/50') : ''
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

                    {/* Hover actions: Manage folder docs / Rename / Delete */}
                    <div
                      className={`absolute right-2 top-2 flex items-center gap-0.5 rounded-full p-0.5 opacity-0 backdrop-blur-md transition-opacity group-hover:opacity-100 ${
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
                      {studySets.length > 1 && (
                        <button
                          type="button"
                          data-tip="删除"
                          data-tip-pos="top"
                          onClick={() => {
                            if (window.confirm(`确定删除学习集「${set.name}」及其所有资料？`)) {
                              void onDeleteStudySet(set.id);
                            }
                          }}
                          className="rounded-full p-1.5 hover:bg-rose-500/20 hover:text-rose-500"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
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
                          dark ? 'border-[#7463ff] bg-[#1c1c1e] text-white' : 'border-[#6d5dfc] bg-white'
                        }`}
                      />
                    ) : (
                      <div className="line-clamp-2 text-[13px] font-medium leading-snug">
                        {set.name}
                      </div>
                    )}
                    <div className={`mt-0.5 text-[11px] tabular-nums ${textMuted}`}>
                      {set.docs.length} 份文档
                      {setLastRead > 0 ? ` · ${formatRecentTime(setLastRead)}` : ''}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Signature UPDF Floating "+" FAB: Pick PDFs directly to create a Study Set named after the 1st PDF! */}
      <button
        type="button"
        disabled={creatingFromFiles || importingFolder}
        onClick={() =>
          onCreateStudySetFromFiles ? newSetFilesRef.current?.click() : setCreating(true)
        }
        aria-label="选择文档新建学习集"
        className="updf-fab fixed bottom-6 right-6 z-30 flex h-[50px] w-[50px] items-center justify-center rounded-[16px] transition-all disabled:opacity-50 md:absolute"
      >
        <Plus size={24} strokeWidth={2.2} />
      </button>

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
