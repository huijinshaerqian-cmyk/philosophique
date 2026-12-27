import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronRight,
  Cloud,
  Download,
  FileText,
  Folder,
  FolderPlus,
  FolderUp,
  Loader2,
  RefreshCw,
  Search,
  Settings2,
  X,
} from 'lucide-react';
import type {
  GoogleDriveItem,
  GoogleDriveSettings,
  StudyDoc,
  StudySet,
  UiTheme,
} from '../../shared/types';
import { api } from '../api/client';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatBadge(item: GoogleDriveItem): string {
  if (item.isGoogleDoc) return 'GDOC';
  const m = /\.([a-z0-9]+)$/i.exec(item.name);
  return m ? m[1].toUpperCase() : 'DOC';
}

function normDriveName(name: string): string {
  return name.normalize('NFC').trim().toLowerCase();
}

export interface GoogleDrivePageProps {
  theme: UiTheme;
  activeStudySet: StudySet | null;
  studySets: StudySet[];
  onOpenSettings: () => void;
  onImportedDoc: (doc: StudyDoc, openImmediately: boolean) => Promise<void> | void;
  onOpenExistingDoc?: (setId: string, docId: string) => void;
  onImportedFolder: (
    res: {
      studySet: StudySet;
      added: StudyDoc[];
      skipped: number;
      failed?: number;
      lastError?: string;
      folderName: string;
    },
    createdNew: boolean
  ) => Promise<void> | void;
  onSyncCompleted: () => Promise<void> | void;
  onNotify: (msg: string, kind?: 'info' | 'success' | 'error') => void;
}

export default function GoogleDrivePage({
  theme,
  activeStudySet,
  studySets,
  onOpenSettings,
  onImportedDoc,
  onOpenExistingDoc,
  onImportedFolder,
  onSyncCompleted,
  onNotify,
}: GoogleDrivePageProps) {
  const dark = theme === 'dark';
  const [settings, setSettings] = useState<GoogleDriveSettings | null>(null);
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [trail, setTrail] = useState<Array<{ id: string; name: string }>>([
    { id: 'root', name: '我的云端硬盘' },
  ]);
  const [items, setItems] = useState<GoogleDriveItem[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [busyFileIds, setBusyFileIds] = useState<Set<string>>(() => new Set());
  const inFlightRef = useRef<Set<string>>(new Set());
  const [busyFolderId, setBusyFolderId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  // Index already-imported docs across ALL study sets by normalized filename so users never double-import!
  const importedByFilename = useMemo(() => {
    const map = new Map<string, { setId: string; setName: string; doc: StudyDoc }>();
    for (const set of studySets) {
      for (const doc of set.docs) {
        const key = normDriveName(doc.filename);
        const existing = map.get(key);
        // Prefer the activeStudySet match if present in both
        if (!existing || set.id === activeStudySet?.id) {
          map.set(key, { setId: set.id, setName: set.name, doc });
        }
      }
    }
    return map;
  }, [studySets, activeStudySet?.id]);

  const currentFolder = trail[trail.length - 1] ?? { id: 'root', name: '我的云端硬盘' };

  const loadFiles = useCallback(async (folderId: string, q = '') => {
    setLoadingFiles(true);
    setError(null);
    try {
      const res = await api.listGoogleDriveFiles(folderId, q);
      setItems(res.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取 Google Drive 失败');
    } finally {
      setLoadingFiles(false);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    setLoadingSettings(true);
    try {
      const cfg = await api.getGoogleDriveSettings();
      setSettings(cfg);
      if (cfg.connected) {
        await loadFiles(currentFolder.id, activeSearch);
      }
    } catch {
      setSettings(null);
    } finally {
      setLoadingSettings(false);
    }
  }, [currentFolder.id, activeSearch, loadFiles]);

  useEffect(() => {
    void refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const enterFolder = (folder: GoogleDriveItem) => {
    setSearch('');
    setActiveSearch('');
    const nextTrail = [...trail, { id: folder.id, name: folder.name }];
    setTrail(nextTrail);
    void loadFiles(folder.id, '');
  };

  const jumpTrail = (index: number) => {
    setSearch('');
    setActiveSearch('');
    const nextTrail = trail.slice(0, index + 1);
    setTrail(nextTrail);
    void loadFiles(nextTrail[nextTrail.length - 1].id, '');
  };

  const handleSearchSubmit = () => {
    const q = search.trim();
    setActiveSearch(q);
    void loadFiles(currentFolder.id, q);
  };

  const handleImportFile = async (item: GoogleDriveItem, openImmediately: boolean) => {
    if (!activeStudySet) {
      onNotify('请先创建一个学习集', 'error');
      return;
    }
    if (inFlightRef.current.has(item.id)) return;

    const expectedFilename =
      item.isGoogleDoc && !/\.docx$/i.test(item.name) ? `${item.name}.docx` : item.name;
    const existing = importedByFilename.get(normDriveName(expectedFilename));

    // Already imported in another study set -> jump straight to it or skip duplicate!
    if (existing && existing.setId !== activeStudySet.id) {
      if (openImmediately && onOpenExistingDoc) {
        onOpenExistingDoc(existing.setId, existing.doc.id);
        return;
      }
      onNotify(
        `《${existing.doc.title}》已在「${existing.setName}」中，无需重复导入`,
        'info'
      );
      return;
    }

    inFlightRef.current.add(item.id);
    setBusyFileIds((prev) => {
      const next = new Set(prev);
      next.add(item.id);
      return next;
    });
    try {
      const res = await api.importGoogleDriveFile(activeStudySet.id, item.id);
      await onImportedDoc(res.doc, openImmediately);
      onNotify(
        res.repaired
          ? `已重新下载修复《${res.doc.title}》`
          : res.skipped
            ? `《${res.doc.title}》已在当前学习集中`
            : `已从 Google Drive 导入《${res.doc.title}》`,
        res.skipped && !res.repaired ? 'info' : 'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '导入失败', 'error');
    } finally {
      inFlightRef.current.delete(item.id);
      setBusyFileIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    }
  };

  const handleImportFolder = async (
    folderId: string,
    folderName: string,
    createNewSet: boolean
  ) => {
    if (!createNewSet && !activeStudySet) {
      onNotify('请先选择一个学习集', 'error');
      return;
    }
    setBusyFolderId(folderId);
    try {
      const res = await api.importGoogleDriveFolder({
        folderId,
        folderName,
        targetSetId: createNewSet ? undefined : activeStudySet?.id,
        createNewSet,
      });
      await onImportedFolder(res, createNewSet);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '导入云盘文件夹失败', 'error');
    } finally {
      setBusyFolderId(null);
    }
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      const res = await api.syncGoogleDriveNow();
      onNotify(res.summary, 'success');
      await onSyncCompleted();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '同步失败', 'error');
    } finally {
      setSyncing(false);
    }
  };

  const tileCls = dark ? 'updf-tile-dark' : 'updf-tile-light';
  const mutedText = dark ? 'text-[#8e8e93]' : 'text-[#6e6e73]';

  if (loadingSettings) {
    return (
      <section className="flex h-full flex-1 items-center justify-center">
        <Loader2 size={20} className="animate-spin text-[#7463ff]" />
      </section>
    );
  }

  if (!settings?.connected) {
    return (
      <section className="flex h-full min-h-0 flex-1 flex-col items-center justify-center px-6">
        <div className={`max-w-md rounded-[20px] p-8 text-center ${tileCls}`}>
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-[16px] bg-[#4a90d9]/14 text-[#4a90d9]">
            <Cloud size={28} strokeWidth={1.7} />
          </div>
          <h1 className="text-[18px] font-bold tracking-tight">连接 Google Drive</h1>
          <p className={`mt-2 text-[12.5px] leading-relaxed ${mutedText}`}>
            绑定一次即可在桌面端与安卓端直接浏览 Google Drive 书库、一键导入单本或整个文件夹，并支持用 Google Drive 自动双向同步阅读进度、批注、脑图与闪卡。
          </p>
          <button
            type="button"
            onClick={onOpenSettings}
            className="updf-ai-btn mt-5 inline-flex h-[38px] items-center gap-2 rounded-full px-6 text-[13px] font-medium"
          >
            <Settings2 size={15} />
            <span>前往绑定 Google Drive</span>
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6 sm:px-9 sm:py-7">
        <div className="mx-auto max-w-5xl space-y-5">
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-[22px] font-bold tracking-tight">Google Drive</h1>
                {settings.email && (
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                      dark ? 'bg-white/[0.08] text-[#c7c7cc]' : 'bg-black/[0.05] text-[#555]'
                    }`}
                  >
                    {settings.email}
                  </span>
                )}
              </div>
              <p className={`mt-0.5 text-[12px] ${mutedText}`}>
                直接调取云盘中的 PDF / EPUB / DOCX / Markdown / TXT / Google Docs
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-[190px] sm:w-[220px]">
                <Search
                  size={13}
                  className={`pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 ${mutedText}`}
                />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSearchSubmit();
                  }}
                  placeholder="搜索云盘文档…（Enter）"
                  className={`h-[32px] w-full rounded-full border pl-8 pr-7 text-[12px] outline-none ${
                    dark
                      ? 'border-white/10 bg-[#242428] text-white placeholder:text-[#6e6e73]'
                      : 'border-black/[0.06] bg-white/90 text-[#1c1c1e] placeholder:text-[#98989d]'
                  }`}
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setActiveSearch('');
                      void loadFiles(currentFolder.id, '');
                    }}
                    className={`absolute right-2.5 top-1/2 -translate-y-1/2 ${mutedText}`}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              <button
                type="button"
                disabled={syncing}
                onClick={() => void handleSyncNow()}
                className="updf-ai-btn inline-flex h-[32px] items-center gap-1.5 rounded-full px-3.5 text-[12px] font-medium disabled:opacity-50"
              >
                {syncing ? <Loader2 size={13} className="animate-spin" /> : <Cloud size={13} />}
                <span>{syncing ? '同步中…' : '云盘双向同步'}</span>
              </button>

              <button
                type="button"
                onClick={() => void loadFiles(currentFolder.id, activeSearch)}
                data-tip="刷新目录"
                className={`flex h-[32px] w-[32px] items-center justify-center rounded-full transition-colors ${
                  dark ? 'bg-white/[0.08] text-[#c7c7cc] hover:text-white' : 'bg-white text-[#555] shadow-xs hover:text-black'
                }`}
              >
                <RefreshCw size={13.5} className={loadingFiles ? 'animate-spin' : ''} />
              </button>

              <button
                type="button"
                onClick={onOpenSettings}
                data-tip="云盘设置"
                className={`flex h-[32px] w-[32px] items-center justify-center rounded-full transition-colors ${
                  dark ? 'bg-white/[0.08] text-[#c7c7cc] hover:text-white' : 'bg-white text-[#555] shadow-xs hover:text-black'
                }`}
              >
                <Settings2 size={13.5} />
              </button>
            </div>
          </div>

          {/* Breadcrumb + Whole-Folder Import Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1 text-[12.5px]">
              {activeSearch ? (
                <span className="font-medium">搜索结果：“{activeSearch}”</span>
              ) : (
                trail.map((node, idx) => (
                  <div key={node.id} className="flex items-center gap-1">
                    {idx > 0 && <ChevronRight size={13} className={mutedText} />}
                    <button
                      type="button"
                      onClick={() => jumpTrail(idx)}
                      className={`rounded-md px-1.5 py-0.5 transition-colors ${
                        idx === trail.length - 1
                          ? 'font-semibold'
                          : `${mutedText} hover:bg-black/[0.05] dark:hover:bg-white/[0.08]`
                      }`}
                    >
                      {node.name}
                    </button>
                  </div>
                ))
              )}
            </div>

            {!activeSearch && currentFolder.id !== 'root' && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busyFolderId !== null}
                  onClick={() =>
                    void handleImportFolder(currentFolder.id, currentFolder.name, false)
                  }
                  className={`inline-flex h-[30px] items-center gap-1.5 rounded-full px-3 text-[12px] font-medium transition-colors disabled:opacity-45 ${
                    dark
                      ? 'bg-white/[0.08] text-white hover:bg-white/[0.15]'
                      : 'bg-white text-[#1c1c1e] shadow-xs hover:bg-black/[0.04]'
                  }`}
                >
                  {busyFolderId === currentFolder.id ? (
                    <Loader2 size={12.5} className="animate-spin" />
                  ) : (
                    <FolderUp size={12.5} />
                  )}
                  <span>导入本文件夹全部文档</span>
                </button>
                <button
                  type="button"
                  disabled={busyFolderId !== null}
                  onClick={() =>
                    void handleImportFolder(currentFolder.id, currentFolder.name, true)
                  }
                  className="updf-ai-btn inline-flex h-[30px] items-center gap-1.5 rounded-full px-3 text-[12px] font-medium disabled:opacity-45"
                >
                  <FolderPlus size={12.5} />
                  <span>以此夹新建学习集</span>
                </button>
              </div>
            )}
          </div>

          {/* File List */}
          {error ? (
            <div className={`rounded-[16px] p-8 text-center ${tileCls}`}>
              <div className="text-[13px] font-medium text-rose-400">{error}</div>
              <button
                type="button"
                onClick={() => void loadFiles(currentFolder.id, activeSearch)}
                className="mt-3 rounded-full bg-white/10 px-4 py-1.5 text-[12px]"
              >
                重试
              </button>
            </div>
          ) : loadingFiles ? (
            <div className={`flex items-center justify-center gap-2 rounded-[16px] py-16 text-[13px] ${mutedText} ${tileCls}`}>
              <Loader2 size={16} className="animate-spin text-[#7463ff]" />
              <span>正在读取 Google Drive…</span>
            </div>
          ) : items.length === 0 ? (
            <div className={`rounded-[16px] py-16 text-center text-[13px] ${mutedText} ${tileCls}`}>
              当前目录没有可导入的文件夹或文档
            </div>
          ) : (
            <div
              className={`divide-y overflow-hidden rounded-[16px] ${
                dark
                  ? 'divide-white/[0.06] bg-[#222226]'
                  : 'divide-black/[0.05] bg-white/92 shadow-[0_2px_10px_rgba(0,0,0,0.035)]'
              }`}
            >
              {items.map((item) => {
                const isBusyFile = busyFileIds.has(item.id);
                const isBusyDir = busyFolderId === item.id;
                const expectedName =
                  item.isGoogleDoc && !/\.docx$/i.test(item.name) ? `${item.name}.docx` : item.name;
                const existingEntry = item.isFolder
                  ? undefined
                  : importedByFilename.get(normDriveName(expectedName));
                return (
                  <div
                    key={item.id}
                    onClick={() => {
                      if (item.isFolder) enterFolder(item);
                    }}
                    className={`group flex items-center gap-3.5 px-4 py-3 transition-colors ${
                      item.isFolder ? 'cursor-pointer' : ''
                    } ${dark ? 'hover:bg-white/[0.04]' : 'hover:bg-black/[0.025]'}`}
                  >
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] ${
                        item.isFolder
                          ? 'bg-[#4a90d9]/14 text-[#4a90d9]'
                          : 'bg-[#7463ff]/12 text-[#7463ff]'
                      }`}
                    >
                      {item.isFolder ? (
                        <Folder size={18} strokeWidth={1.75} />
                      ) : (
                        <FileText size={17} strokeWidth={1.75} />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13.5px] font-medium">{item.name}</div>
                      <div className={`mt-0.5 flex items-center gap-2 text-[11px] tabular-nums ${mutedText}`}>
                        {item.isFolder ? (
                          <span>文件夹</span>
                        ) : (
                          <>
                            <span className="font-semibold">{formatBadge(item)}</span>
                            {item.size > 0 && (
                              <>
                                <span>·</span>
                                <span>{formatBytes(item.size)}</span>
                              </>
                            )}
                            {existingEntry && (
                              <span
                                className={`ml-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                  dark
                                    ? 'bg-emerald-500/15 text-emerald-300'
                                    : 'bg-emerald-500/12 text-emerald-700'
                                }`}
                              >
                                已导入{existingEntry.setId !== activeStudySet?.id ? ` · ${existingEntry.setName}` : ''}
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    {item.isFolder ? (
                      <div
                        className="flex shrink-0 items-center gap-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={busyFolderId !== null}
                          onClick={() => void handleImportFolder(item.id, item.name, false)}
                          className={`inline-flex h-[28px] items-center gap-1 rounded-full px-2.5 text-[11.5px] font-medium transition-colors ${
                            dark
                              ? 'bg-white/[0.07] text-[#e5e5ea] hover:bg-white/[0.14]'
                              : 'bg-black/[0.05] text-[#2c2c2e] hover:bg-black/[0.1]'
                          }`}
                        >
                          {isBusyDir ? (
                            <Loader2 size={12} className="animate-spin" />
                          ) : (
                            <FolderUp size={12} />
                          )}
                          <span>导入整夹</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyFolderId !== null}
                          onClick={() => void handleImportFolder(item.id, item.name, true)}
                          className="updf-ai-btn inline-flex h-[28px] items-center gap-1 rounded-full px-2.5 text-[11.5px] font-medium"
                        >
                          <FolderPlus size={12} />
                          <span>建学习集</span>
                        </button>
                      </div>
                    ) : (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusyFile}
                          onClick={() => void handleImportFile(item, false)}
                          className={`inline-flex h-[28px] items-center gap-1 rounded-full px-3 text-[11.5px] font-medium transition-colors disabled:opacity-45 ${
                            dark
                              ? 'bg-white/[0.08] text-[#e5e5ea] hover:bg-white/[0.15]'
                              : 'bg-black/[0.05] text-[#1c1c1e] hover:bg-black/[0.1]'
                          }`}
                        >
                          {isBusyFile ? (
                            <Loader2 size={12} className="animate-spin" />
                          ) : (
                            <Download size={12} />
                          )}
                          <span>{existingEntry ? '检查/修复' : '导入'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusyFile}
                          onClick={() => void handleImportFile(item, true)}
                          className="updf-ai-btn inline-flex h-[28px] items-center gap-1 rounded-full px-3 text-[11.5px] font-medium disabled:opacity-45"
                        >
                          <BookOpen size={12} />
                          <span>打开阅读</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
