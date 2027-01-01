import { Capacitor, registerPlugin } from '@capacitor/core';
import type { StudyDoc, StudySet } from '../../shared/types';
import { api } from '../api/client';
import { getDisplayStudySetName, isSystemStandaloneShelf } from '../utils/studySetHelpers';

export type WidgetThemeMode = 'auto' | 'light' | 'dark';

export interface WidgetRecentBookItem {
  studySetId: string;
  docId: string;
  title: string;
  subtitle: string;
  updatedAt: number;
}

export interface WidgetStudySetItem {
  studySetId: string;
  name: string;
  docCount: number;
  coverDocId?: string;
}

export interface NativeLaunchAction {
  action: 'open_doc' | 'open_set' | 'import_file' | 'import_shared_file';
  studySetId?: string;
  docId?: string;
  filePath?: string;
  fileName?: string;
  mimeType?: string;
  size?: number;
}

interface WidgetBridgePluginApi {
  updateWidgetData(opts: {
    recentBooks?: WidgetRecentBookItem[];
    studySets?: WidgetStudySetItem[];
    opacity?: number;
    themeMode?: WidgetThemeMode;
  }): Promise<{ ok: boolean }>;
  getWidgetPrefs(): Promise<{ opacity: number; themeMode: WidgetThemeMode }>;
  saveCoverThumbnail(opts: { docId: string; base64: string }): Promise<{ ok: boolean }>;
  getPendingLaunchActions(): Promise<{ actions: NativeLaunchAction[] }>;
  readSharedImportChunk(opts: {
    filePath: string;
    offset: number;
    length: number;
  }): Promise<{ base64: string; totalSize: number; bytesRead: number; done: boolean }>;
  deleteSharedImportFile(opts: { filePath: string }): Promise<{ ok: boolean }>;
}

const WidgetBridge = registerPlugin<WidgetBridgePluginApi>('WidgetBridge');

export function isAndroidNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

const syncedCovers = new Set<string>();

function formatShortDate(ts?: number): string {
  if (!ts || !Number.isFinite(ts)) return '';
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function formatBookSubtitle(doc: StudyDoc): string {
  const page = Math.max(1, doc.lastPage ?? 1);
  const total = doc.pageCount && doc.pageCount > 0 ? `/${doc.pageCount}` : '';
  const pagePart = `第 ${page}${total} 页`;
  const datePart = formatShortDate(doc.lastReadAt ?? doc.addedAt);
  return datePart ? `${pagePart} · ${datePart}` : pagePart;
}

function cleanDocTitle(doc: StudyDoc): string {
  return (doc.title || doc.filename || '未命名文档')
    .replace(/\.(pdf|epub|docx|md|markdown|txt|html|htm)$/i, '')
    .trim();
}

export async function syncAndroidHomeWidgets(studySets: StudySet[]): Promise<void> {
  if (!isAndroidNativeApp()) return;

  const flatDocs: Array<{ setId: string; doc: StudyDoc; ts: number }> = [];
  for (const set of studySets) {
    for (const doc of set.docs) {
      flatDocs.push({
        setId: set.id,
        doc,
        ts: Math.max(doc.lastReadAt ?? 0, doc.progressUpdatedAt ?? 0, doc.addedAt ?? 0),
      });
    }
  }
  flatDocs.sort((a, b) => b.ts - a.ts);

  const recentBooks: WidgetRecentBookItem[] = flatDocs.slice(0, 14).map(({ setId, doc, ts }) => ({
    studySetId: setId,
    docId: doc.id,
    title: cleanDocTitle(doc),
    subtitle: formatBookSubtitle(doc),
    updatedAt: ts,
  }));

  const realSets = studySets
    .filter((s) => !isSystemStandaloneShelf(s))
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));

  const widgetStudySets: WidgetStudySetItem[] = realSets.slice(0, 16).map((s) => ({
    studySetId: s.id,
    name: getDisplayStudySetName(s),
    docCount: s.docs.length,
    coverDocId: s.docs[0]?.id,
  }));

  try {
    await WidgetBridge.updateWidgetData({
      recentBooks,
      studySets: widgetStudySets,
    });
  } catch {
    // non-fatal
  }

  // Push any already-cached PDF thumbnails to native widget storage (zero extra PDF decode!)
  const coverTargets = new Map<string, { setId: string; doc: StudyDoc }>();
  for (const item of flatDocs.slice(0, 10)) {
    coverTargets.set(item.doc.id, { setId: item.setId, doc: item.doc });
  }
  for (const s of realSets.slice(0, 8)) {
    if (s.docs[0]) coverTargets.set(s.docs[0].id, { setId: s.id, doc: s.docs[0] });
  }

  for (const { setId, doc } of coverTargets.values()) {
    const fmt = doc.format ?? 'pdf';
    const cacheKey = `${setId}:${doc.id}:${doc.size ?? 0}:${fmt}`;
    if (syncedCovers.has(cacheKey)) continue;
    try {
      const thumb = await api.getCachedThumb(cacheKey);
      if (thumb) {
        await WidgetBridge.saveCoverThumbnail({ docId: doc.id, base64: thumb });
        syncedCovers.add(cacheKey);
      }
    } catch {
      // ignore individual thumb failure
    }
  }
}

export async function pushCoverThumbnailToWidget(docId: string, dataUrl: string): Promise<void> {
  if (!isAndroidNativeApp() || !docId || !dataUrl) return;
  if (syncedCovers.has(`doc:${docId}`)) return;
  syncedCovers.add(`doc:${docId}`);
  try {
    await WidgetBridge.saveCoverThumbnail({ docId, base64: dataUrl });
  } catch {
    syncedCovers.delete(`doc:${docId}`);
  }
}

export async function getAndroidWidgetPrefs(): Promise<{ opacity: number; themeMode: WidgetThemeMode }> {
  if (!isAndroidNativeApp()) return { opacity: 76, themeMode: 'auto' };
  try {
    return await WidgetBridge.getWidgetPrefs();
  } catch {
    return { opacity: 76, themeMode: 'auto' };
  }
}

export async function updateAndroidWidgetStyle(opts: {
  opacity?: number;
  themeMode?: WidgetThemeMode;
}): Promise<void> {
  if (!isAndroidNativeApp()) return;
  try {
    await WidgetBridge.updateWidgetData(opts);
  } catch {
    // ignore
  }
}

export async function consumeNativeLaunchActions(): Promise<NativeLaunchAction[]> {
  if (!isAndroidNativeApp()) return [];
  try {
    const res = await WidgetBridge.getPendingLaunchActions();
    return Array.isArray(res?.actions) ? res.actions : [];
  } catch {
    return [];
  }
}

export async function readSharedImportAsFile(action: NativeLaunchAction): Promise<File | null> {
  if (!isAndroidNativeApp() || !action.filePath) return null;
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const chunkLen = 2 * 1024 * 1024;
  try {
    while (true) {
      const res = await WidgetBridge.readSharedImportChunk({
        filePath: action.filePath,
        offset,
        length: chunkLen,
      });
      if (res.base64) {
        const bin = atob(res.base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) {
          bytes[i] = bin.charCodeAt(i);
        }
        chunks.push(bytes);
      }
      offset += res.bytesRead || 0;
      if (res.done || !res.bytesRead) break;
    }
    const name = action.fileName?.trim() || '共享文档.pdf';
    const mime =
      action.mimeType && action.mimeType !== 'application/octet-stream'
        ? action.mimeType
        : name.toLowerCase().endsWith('.pdf')
          ? 'application/pdf'
          : 'application/octet-stream';
    const blobParts: BlobPart[] = chunks.map(
      (c) => c.buffer.slice(c.byteOffset, c.byteOffset + c.byteLength) as ArrayBuffer
    );
    return new File(blobParts, name, { type: mime, lastModified: Date.now() });
  } finally {
    void WidgetBridge.deleteSharedImportFile({ filePath: action.filePath }).catch(() => {});
  }
}
