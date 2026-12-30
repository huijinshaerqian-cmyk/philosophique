// Standalone Android / Capacitor Offline-First Storage, Parser, AI, Dictionary & WebDAV Engine
// Powers `philosophique` completely standalone on Android tablets without requiring the Windows PC server!

import { Capacitor } from '@capacitor/core';
import { createMobileGoogleDriveApi } from './mobileGoogleDrive';
import { marked } from 'marked';
import type {
  AiAgentPermissions,
  AiAgentResponse,
  AiOutlineNode,
  AiQuizQuestion,
  AiSettings,
  DocFormat,
  DocumentInkData,
  Excerpt,
  FeynmanGradeResult,
  Flashcard,
  GoogleDriveItem,
  GoogleDriveSettings,
  LookupHistoryEntry,
  MarkdownNoteDoc,
  MarkdownNotesMap,
  MindmapDraftNode,
  ParsedDocChapter,
  ParsedDocContent,
  PomodoroData,
  PomodoroSession,
  PomodoroSettings,
  RecallHintResponse,
  StudyDoc,
  StudySet,
  StudyCompanionData,
  SyncResult,
  TranslateLookupResult,
  WebDavSyncSettings,
} from '../../shared/types';
import { createInitialSm2 } from '../utils/sm2';

export function isStandaloneMobileRuntime(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// IndexedDB Binary Store (PDFs, EPUBs, DOCX, Covers) + In-Memory Blob URL Map
// ---------------------------------------------------------------------------

const IDB_NAME = 'philosophique_blobs_v1';
const IDB_STORE = 'blobs';
const blobUrlCache = new Map<string, string>();
// LRU cap for active PDF ObjectURLs in RAM so 30-300+ PDFs never bloat Android WebView memory
const MAX_ACTIVE_PDF_BLOB_URLS = 10;
const activePdfKeysOrder: string[] = [];
const pinnedPdfKeys = new Set<string>();
let idbPromise: Promise<IDBDatabase> | null = null;

function openBlobDb(): Promise<IDBDatabase> {
  if (!idbPromise) {
    idbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return idbPromise;
}

async function idbPutBlob(key: string, blob: Blob, cacheUrl = true): Promise<string> {
  const db = await openBlobDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(blob, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  if (!cacheUrl) return '';
  const old = blobUrlCache.get(key);
  if (old) URL.revokeObjectURL(old);
  const url = URL.createObjectURL(blob);
  blobUrlCache.set(key, url);
  if (key.startsWith('doc:')) touchPdfBlobLru(key);
  return url;
}

function touchPdfBlobLru(key: string): void {
  const idx = activePdfKeysOrder.indexOf(key);
  if (idx >= 0) activePdfKeysOrder.splice(idx, 1);
  activePdfKeysOrder.push(key);
  let attempts = activePdfKeysOrder.length;
  while (activePdfKeysOrder.length > MAX_ACTIVE_PDF_BLOB_URLS && attempts > 0) {
    attempts -= 1;
    const evictKey = activePdfKeysOrder.shift();
    if (!evictKey) continue;
    // NEVER evict the currently active/pinned reader PDF or the key just touched!
    if (evictKey === key || pinnedPdfKeys.has(evictKey)) {
      activePdfKeysOrder.push(evictKey);
      continue;
    }
    const oldUrl = blobUrlCache.get(evictKey);
    if (oldUrl) {
      URL.revokeObjectURL(oldUrl);
      blobUrlCache.delete(evictKey);
    }
  }
}

async function idbPutValue(key: string, value: unknown): Promise<void> {
  const db = await openBlobDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbGetValue<T>(key: string): Promise<T | null> {
  const db = await openBlobDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(key);
    req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbGetBlob(key: string): Promise<Blob | null> {
  const db = await openBlobDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(key);
    req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbDeleteBlob(key: string): Promise<void> {
  const old = blobUrlCache.get(key);
  if (old) {
    URL.revokeObjectURL(old);
    blobUrlCache.delete(key);
  }
  const db = await openBlobDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function hydrateDocUrls(sets: StudySet[]): Promise<void> {
  // Only hydrate tiny non-PDF cover images at startup; PDF blobs are loaded lazily on demand
  // via resolvePdfUrl() so importing 30-300+ PDFs never freezes or exhausts Android WebView RAM.
  for (const s of sets) {
    for (const d of s.docs) {
      if (d.hasCover) {
        const covKey = `cover:${s.id}:${d.id}`;
        if (!blobUrlCache.has(covKey)) {
          const cblob = await idbGetBlob(covKey).catch(() => null);
          if (cblob) blobUrlCache.set(covKey, URL.createObjectURL(cblob));
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// LocalStorage JSON Metadata Persistence
// ---------------------------------------------------------------------------

const LS_PREFIX = 'philosophique.v1.';

function lsGet<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(LS_PREFIX + key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function lsSet<T>(key: string, value: T): void {
  try {
    localStorage.setItem(LS_PREFIX + key, JSON.stringify(value));
  } catch {
    // ignore quota edge cases
  }
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function detectDocFormat(filename: string): DocFormat {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'epub') return 'epub';
  if (ext === 'docx') return 'docx';
  if (ext === 'md' || ext === 'markdown') return 'md';
  if (ext === 'txt') return 'txt';
  if (ext === 'html' || ext === 'htm') return 'html';
  return 'pdf';
}

function ensureStudySets(): StudySet[] {
  const sets = lsGet<StudySet[]>('studysets', []);
  if (sets.length > 0) return sets;
  const now = Date.now();
  const initial: StudySet = {
    id: makeId('set'),
    name: '单本 PDF',
    description: '__standalone_pdf__',
    createdAt: now,
    updatedAt: now,
    docs: [],
  };
  lsSet('studysets', [initial]);
  return [initial];
}

function saveStudySets(sets: StudySet[]): void {
  lsSet('studysets', sets);
}

// ---------------------------------------------------------------------------
// Direct AI Completion Helper (Zero-CORS on Android via CapacitorHttp!)
// ---------------------------------------------------------------------------

function loadMobileAiSettings(): AiSettings {
  return lsGet<AiSettings>('ai_settings', {
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
    visionModel: '',
  });
}

async function mobileChatCompletion(
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  opts?: {
    temperature?: number;
    maxTokens?: number;
    reasoningEffort?: 'none' | 'low' | 'high' | 'max';
  }
): Promise<{ content: string; reasoning?: string; model: string }> {
  const settings = loadMobileAiSettings();
  const baseUrl = (settings.baseUrl || '').trim().replace(/\/+$/, '');
  if (!baseUrl) {
    throw new Error('请先在「设置 → AI 模型」中填写接口地址与 API Key。');
  }
  const model = (settings.model || 'deepseek-flash').trim();
  const isDeepSeek = /deepseek/i.test(baseUrl) || /deepseek/i.test(model);

  const buildPayload = (withThinking: boolean): Record<string, unknown> => {
    const payload: Record<string, unknown> = {
      model,
      messages,
    };
    const effort = withThinking && isDeepSeek ? opts?.reasoningEffort : undefined;
    if (effort === 'none') {
      payload.thinking = { type: 'disabled' };
      payload.reasoning_effort = 'none';
      payload.temperature = opts?.temperature ?? 0.45;
    } else if (effort) {
      payload.thinking = { type: 'enabled' };
      payload.reasoning_effort = effort;
    } else {
      payload.temperature = opts?.temperature ?? 0.45;
    }
    if (opts?.maxTokens) payload.max_tokens = opts.maxTokens;
    return payload;
  };

  const doPost = (withThinking: boolean) =>
    fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey.trim()}` } : {}),
      },
      body: JSON.stringify(buildPayload(withThinking)),
    });

  let res = await doPost(Boolean(opts?.reasoningEffort));
  if (res.status === 400 && isDeepSeek && opts?.reasoningEffort) {
    res = await doPost(false);
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`AI 请求失败 (${res.status})：${errText.slice(0, 160)}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string; reasoning_content?: string; reasoning?: string } }>;
  };
  const msg = data.choices?.[0]?.message;
  const content = msg?.content?.trim() ?? '';
  const reasoning = (msg?.reasoning_content || msg?.reasoning || '').trim() || undefined;
  if (!content) throw new Error('AI 返回内容为空，请重试。');
  return { content, reasoning, model };
}

function extractLooseJson(raw: string): unknown {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.search(/[\[{]/);
    const end = Math.max(cleaned.lastIndexOf('}'), cleaned.lastIndexOf(']'));
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

// ---------------------------------------------------------------------------
// Reflowable Document Client-Side Parser (MD / TXT / HTML / DOCX)
// ---------------------------------------------------------------------------

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function parseBlobToChapters(
  blob: Blob,
  doc: StudyDoc
): Promise<ParsedDocContent> {
  const fmt = doc.format ?? detectDocFormat(doc.filename);
  const title = doc.title || doc.filename;

  if (fmt === 'md') {
    const text = await blob.text();
    const html = await marked.parse(text);
    return {
      format: 'md',
      title,
      chapters: [{ index: 1, title, html }],
    };
  }

  if (fmt === 'html') {
    const raw = await blob.text();
    const bodyMatch = raw.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    return {
      format: 'html',
      title,
      chapters: [{ index: 1, title, html: bodyMatch ? bodyMatch[1] : raw }],
    };
  }

  if (fmt === 'txt') {
    const buf = await blob.arrayBuffer();
    let text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
    if ((text.match(/\uFFFD/g) || []).length > 8) {
      try {
        text = new TextDecoder('gb18030').decode(buf);
      } catch {
        // keep utf-8
      }
    }
    const paras = text
      .replace(/\r\n/g, '\n')
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    const chunkSize = 80;
    const chapters: ParsedDocChapter[] = [];
    for (let i = 0; i < Math.max(1, paras.length); i += chunkSize) {
      const slice = paras.slice(i, i + chunkSize);
      const idx = chapters.length + 1;
      chapters.push({
        index: idx,
        title: chapters.length === 0 ? title : `第 ${idx} 节`,
        html: slice.map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br/>')}</p>`).join('\n'),
      });
    }
    return { format: 'txt', title, chapters };
  }

  if (fmt === 'docx') {
    try {
      // @ts-expect-error mammoth browser bundle ships without .d.ts
      const mammothMod = await import('mammoth/mammoth.browser');
      const convert =
        (mammothMod as unknown as { convertToHtml?: (input: { arrayBuffer: ArrayBuffer }) => Promise<{ value: string }> }).convertToHtml ??
        (mammothMod.default as unknown as { convertToHtml?: (input: { arrayBuffer: ArrayBuffer }) => Promise<{ value: string }> })?.convertToHtml;
      if (convert) {
        const ab = await blob.arrayBuffer();
        const res = await convert({ arrayBuffer: ab });
        return {
          format: 'docx',
          title,
          chapters: [{ index: 1, title, html: res.value || '<p>（空白文档）</p>' }],
        };
      }
    } catch {
      // fall through
    }
  }

  return {
    format: fmt,
    title,
    chapters: [
      {
        index: 1,
        title,
        html: `<p>当前离线平板端暂未展开此 ${fmt.toUpperCase()} 文件的内部结构。建议优先导入 PDF、Markdown、TXT、HTML 或 DOCX，或通过坚果云从桌面端同步。</p>`,
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Direct Jianguoyun WebDAV Sync (100% compatible with Desktop /StudyReader layout)
// ---------------------------------------------------------------------------

function loadMobileSyncSettings(): WebDavSyncSettings {
  return lsGet<WebDavSyncSettings>('sync_settings', {
    enabled: false,
    url: 'https://dav.jianguoyun.com/dav/',
    username: '',
    password: '',
    remotePath: '/StudyReader',
    syncPdfs: true,
    autoSync: true,
  });
}

function davAuthHeader(cfg: WebDavSyncSettings): string {
  return 'Basic ' + btoa(`${cfg.username.trim()}:${cfg.password.trim()}`);
}

function davJoin(cfg: WebDavSyncSettings, rel = ''): string {
  const base = cfg.url.replace(/\/+$/, '');
  const root = '/' + cfg.remotePath.replace(/^\/+|\/+$/g, '');
  const suffix = rel ? '/' + rel.replace(/^\/+/, '') : '';
  return `${base}${root}${suffix}`;
}

async function davMkcol(cfg: WebDavSyncSettings, rel = ''): Promise<void> {
  await fetch(davJoin(cfg, rel), {
    method: 'MKCOL',
    headers: { Authorization: davAuthHeader(cfg) },
  }).catch(() => {});
}

async function davGetJson<T>(cfg: WebDavSyncSettings, rel: string): Promise<T | null> {
  const res = await fetch(davJoin(cfg, rel), {
    method: 'GET',
    headers: { Authorization: davAuthHeader(cfg) },
  });
  if (!res.ok) return null;
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function davPutJson(cfg: WebDavSyncSettings, rel: string, data: unknown): Promise<void> {
  const res = await fetch(davJoin(cfg, rel), {
    method: 'PUT',
    headers: {
      Authorization: davAuthHeader(cfg),
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify(data),
  });
  if (!res.ok && res.status !== 201 && res.status !== 204) {
    throw new Error(`上传 ${rel} 失败 (HTTP ${res.status})`);
  }
}

function mergeByIdUpdatedAt<T extends { id: string; updatedAt?: number; createdAt?: number }>(
  localList: T[],
  remoteList: T[]
): T[] {
  const map = new Map<string, T>();
  for (const item of remoteList) map.set(item.id, item);
  for (const item of localList) {
    const prev = map.get(item.id);
    if (!prev || (item.updatedAt ?? item.createdAt ?? 0) >= (prev.updatedAt ?? prev.createdAt ?? 0)) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

// ---------------------------------------------------------------------------
// Standalone Mobile API Implementation (Drop-in mirror of src/api/client.ts)
// ---------------------------------------------------------------------------

export const mobileApi = {
  getServerInfo: async () => ({
    port: 0,
    lanUrls: [],
    dataDir: 'Android 本地离线存储 (IndexedDB)',
  }),

  listStudySets: async (): Promise<StudySet[]> => {
    const sets = ensureStudySets();
    await hydrateDocUrls(sets);
    return sets;
  },

  createStudySet: async (name: string, description = ''): Promise<StudySet> => {
    const sets = ensureStudySets();
    const now = Date.now();
    const created: StudySet = {
      id: makeId('set'),
      name: name.trim() || '未命名学习集',
      description,
      createdAt: now,
      updatedAt: now,
      docs: [],
    };
    sets.push(created);
    saveStudySets(sets);
    return created;
  },

  updateStudySet: async (
    setId: string,
    patch: Partial<Pick<StudySet, 'name' | 'description'>>
  ): Promise<StudySet> => {
    const sets = ensureStudySets();
    const idx = sets.findIndex((s) => s.id === setId);
    if (idx < 0) throw new Error('学习集不存在');
    const updated: StudySet = { ...sets[idx], ...patch, updatedAt: Date.now() };
    sets[idx] = updated;
    saveStudySets(sets);
    return updated;
  },

  deleteStudySet: async (setId: string): Promise<void> => {
    const sets = ensureStudySets();
    const target = sets.find((s) => s.id === setId);
    const now = Date.now();
    // Record deletion tombstone so cloud auto-sync NEVER resurrects deleted Study Sets!
    const delSets = lsGet<Record<string, number>>('deleted_set_ids', {});
    delSets[setId] = now;
    lsSet('deleted_set_ids', delSets);
    if (target) {
      const delDocs = lsGet<Record<string, number>>('deleted_doc_ids', {});
      for (const d of target.docs) {
        delDocs[d.id] = now;
        await idbDeleteBlob(`doc:${setId}:${d.id}`).catch(() => {});
        await idbDeleteBlob(`cover:${setId}:${d.id}`).catch(() => {});
        await idbDeleteBlob(`thumb:${setId}:${d.id}:${d.size}:${d.format ?? 'pdf'}`).catch(() => {});
      }
      lsSet('deleted_doc_ids', delDocs);
    }
    saveStudySets(sets.filter((s) => s.id !== setId));
  },

  uploadPdf: async (setId: string, file: File): Promise<StudyDoc> => {
    const setsCheck = ensureStudySets();
    if (!setsCheck.some((s) => s.id === setId)) throw new Error('学习集不存在');
    const docId = makeId('doc');
    const format = detectDocFormat(file.name);
    const title = file.name.replace(/\.(pdf|epub|docx|md|markdown|txt|html|htm)$/i, '').trim() || file.name;
    const blobKey = `doc:${setId}:${docId}`;
    await idbPutBlob(blobKey, file, false);
    // Re-read latest study sets AFTER async IndexedDB write so rapid consecutive uploads never overwrite each other
    const latestSets = ensureStudySets();
    const latestSet = latestSets.find((s) => s.id === setId);
    if (!latestSet) {
      await idbDeleteBlob(blobKey).catch(() => {});
      throw new Error('学习集不存在');
    }
    const doc: StudyDoc = {
      id: docId,
      title,
      filename: file.name,
      format,
      size: file.size,
      addedAt: Date.now(),
      lastPage: 1,
      lastScrollFraction: 0,
      lastReadAt: Date.now(),
    };
    latestSet.docs.push(doc);
    latestSet.updatedAt = Date.now();
    saveStudySets(latestSets);
    return doc;
  },

  importDirectoryToSet: async () => {
    throw new Error('安卓平板请直接多选文件或选择文件夹导入');
  },

  createStudySetFromDirectory: async () => {
    throw new Error('安卓平板请直接多选文件或选择文件夹导入');
  },

  updateDocMeta: async (
    setId: string,
    docId: string,
    patch: Partial<
      Pick<StudyDoc, 'title' | 'lastPage' | 'lastScrollFraction' | 'lastReadAt' | 'progressUpdatedAt' | 'readSeconds' | 'pageCount'>
    >
  ): Promise<StudyDoc> => {
    const sets = ensureStudySets();
    const set = sets.find((s) => s.id === setId);
    if (!set) throw new Error('学习集不存在');
    const idx = set.docs.findIndex((d) => d.id === docId);
    if (idx < 0) throw new Error('文档不存在');
    const updated: StudyDoc = { ...set.docs[idx], ...patch };
    set.docs[idx] = updated;
    set.updatedAt = Date.now();
    saveStudySets(sets);
    return updated;
  },

  deleteDoc: async (setId: string, docId: string): Promise<void> => {
    const sets = ensureStudySets();
    const set = sets.find((s) => s.id === setId);
    if (!set) return;
    const doomed = set.docs.find((d) => d.id === docId);
    set.docs = set.docs.filter((d) => d.id !== docId);
    set.updatedAt = Date.now();
    saveStudySets(sets);
    // Record deletion tombstone so cloud auto-sync NEVER resurrects deleted docs!
    const delDocs = lsGet<Record<string, number>>('deleted_doc_ids', {});
    delDocs[docId] = Date.now();
    lsSet('deleted_doc_ids', delDocs);
    await idbDeleteBlob(`doc:${setId}:${docId}`).catch(() => {});
    await idbDeleteBlob(`cover:${setId}:${docId}`).catch(() => {});
    if (doomed) {
      await idbDeleteBlob(
        `thumb:${setId}:${docId}:${doomed.size}:${doomed.format ?? 'pdf'}`
      ).catch(() => {});
    }
  },

  getPdfUrl: (setId: string, docId: string): string => {
    return blobUrlCache.get(`doc:${setId}:${docId}`) ?? '';
  },

  resolvePdfUrl: async (setId: string, docId: string): Promise<string> => {
    const key = `doc:${setId}:${docId}`;
    const existing = blobUrlCache.get(key);
    if (existing) {
      touchPdfBlobLru(key);
      return existing;
    }
    const blob = await idbGetBlob(key).catch(() => null);
    if (!blob || blob.size === 0) return '';
    const url = URL.createObjectURL(blob);
    blobUrlCache.set(key, url);
    touchPdfBlobLru(key);
    return url;
  },

  pinPdfUrl: (setId: string, docId: string): void => {
    const key = `doc:${setId}:${docId}`;
    pinnedPdfKeys.add(key);
    touchPdfBlobLru(key);
  },

  unpinPdfUrl: (setId: string, docId: string): void => {
    pinnedPdfKeys.delete(`doc:${setId}:${docId}`);
  },

  releasePdfUrl: (setId: string, docId: string): void => {
    const key = `doc:${setId}:${docId}`;
    const existing = blobUrlCache.get(key);
    if (existing) {
      URL.revokeObjectURL(existing);
      blobUrlCache.delete(key);
      const idx = activePdfKeysOrder.indexOf(key);
      if (idx >= 0) activePdfKeysOrder.splice(idx, 1);
    }
  },

  getCachedThumb: async (cacheKey: string): Promise<string | null> => {
    const val = await idbGetValue<string>(`thumb:${cacheKey}`).catch(() => null);
    return typeof val === 'string' && val.startsWith('data:image/') ? val : null;
  },

  saveCachedThumb: async (cacheKey: string, dataUrl: string): Promise<void> => {
    if (!dataUrl || dataUrl.length > 260_000) return;
    await idbPutValue(`thumb:${cacheKey}`, dataUrl).catch(() => {});
  },

  getDocCoverUrl: (setId: string, docId: string): string => {
    return blobUrlCache.get(`cover:${setId}:${docId}`) ?? '';
  },

  getDocContent: async (setId: string, docId: string): Promise<ParsedDocContent> => {
    const sets = ensureStudySets();
    const doc = sets.find((s) => s.id === setId)?.docs.find((d) => d.id === docId);
    if (!doc) throw new Error('文档不存在');
    const blob = await idbGetBlob(`doc:${setId}:${docId}`);
    if (!blob) throw new Error('本地尚未缓存此文档内容，请重新导入或从云盘同步。');
    return parseBlobToChapters(blob, doc);
  },

  // Excerpts
  listExcerpts: async (setId: string): Promise<Excerpt[]> =>
    lsGet<Excerpt[]>(`excerpts_${setId}`, []),

  createExcerpt: async (
    setId: string,
    payload: Omit<Excerpt, 'id' | 'studySetId' | 'createdAt' | 'updatedAt' | 'cropUrl'> & {
      cropDataUrl?: string;
    }
  ): Promise<Excerpt> => {
    const list = lsGet<Excerpt[]>(`excerpts_${setId}`, []);
    const now = Date.now();
    const { cropDataUrl, ...rest } = payload;
    const created: Excerpt = {
      ...rest,
      id: makeId('ex'),
      studySetId: setId,
      cropUrl: cropDataUrl || undefined,
      tags: rest.tags ?? [],
      createdAt: now,
      updatedAt: now,
    };
    list.push(created);
    lsSet(`excerpts_${setId}`, list);
    return created;
  },

  updateExcerpt: async (
    setId: string,
    excerptId: string,
    patch: Partial<Excerpt>
  ): Promise<Excerpt> => {
    const list = lsGet<Excerpt[]>(`excerpts_${setId}`, []);
    const idx = list.findIndex((e) => e.id === excerptId);
    if (idx < 0) throw new Error('摘录不存在');
    const updated: Excerpt = { ...list[idx], ...patch, updatedAt: Date.now() };
    list[idx] = updated;
    lsSet(`excerpts_${setId}`, list);
    return updated;
  },

  deleteExcerpt: async (setId: string, excerptId: string): Promise<void> => {
    const list = lsGet<Excerpt[]>(`excerpts_${setId}`, []);
    lsSet(
      `excerpts_${setId}`,
      list.filter((e) => e.id !== excerptId)
    );
  },

  createExcerptsBatch: async (
    setId: string,
    payload: {
      nodes: MindmapDraftNode[];
      replaceDocId?: string | null;
      replaceAllInSet?: boolean;
    }
  ): Promise<{ created: Excerpt[]; allExcerpts: Excerpt[] }> => {
    let list = lsGet<Excerpt[]>(`excerpts_${setId}`, []);
    if (payload.replaceAllInSet) list = [];
    else if (payload.replaceDocId) {
      list = list.filter((e) => e.anchor.docId !== payload.replaceDocId);
    }
    const now = Date.now();
    const tempToReal = new Map<string, string>();
    for (const n of payload.nodes) tempToReal.set(n.tempId, makeId('ex'));
    const created: Excerpt[] = payload.nodes.map((n, i) => ({
      id: tempToReal.get(n.tempId)!,
      studySetId: setId,
      anchor: n.anchor,
      kind: 'text',
      title: n.title,
      isTitleOnly: n.isTitleOnly,
      parentId: n.parentTempId ? tempToReal.get(n.parentTempId) ?? null : null,
      text: n.text,
      comment: n.comment,
      color: n.color,
      tags: n.tags ?? [],
      createdAt: now + i,
      updatedAt: now + i,
    }));
    const allExcerpts = [...list, ...created];
    lsSet(`excerpts_${setId}`, allExcerpts);
    return { created, allExcerpts };
  },

  // Markdown Notes
  listMarkdownNotes: async (setId: string): Promise<MarkdownNotesMap> =>
    lsGet<MarkdownNotesMap>(`mdnotes_${setId}`, {}),

  saveMarkdownNote: async (
    setId: string,
    scopeKey: string,
    content: string
  ): Promise<MarkdownNoteDoc> => {
    const map = lsGet<MarkdownNotesMap>(`mdnotes_${setId}`, {});
    const doc: MarkdownNoteDoc = { scopeKey, content, updatedAt: Date.now() };
    map[scopeKey] = doc;
    lsSet(`mdnotes_${setId}`, map);
    return doc;
  },

  // Ink
  getDocInk: async (setId: string, docId: string): Promise<DocumentInkData> =>
    lsGet<DocumentInkData>(`ink_${setId}_${docId}`, {}),

  saveDocInk: async (
    setId: string,
    docId: string,
    ink: DocumentInkData
  ): Promise<{ ok: boolean }> => {
    lsSet(`ink_${setId}_${docId}`, ink);
    return { ok: true };
  },

  // Flashcards
  listFlashcards: async (setId: string): Promise<Flashcard[]> =>
    lsGet<Flashcard[]>(`cards_${setId}`, []),

  createFlashcard: async (
    setId: string,
    payload: Omit<Flashcard, 'id' | 'studySetId' | 'createdAt' | 'updatedAt'>
  ): Promise<Flashcard> => {
    const list = lsGet<Flashcard[]>(`cards_${setId}`, []);
    const now = Date.now();
    const created: Flashcard = {
      ...payload,
      id: makeId('card'),
      studySetId: setId,
      createdAt: now,
      updatedAt: now,
    };
    list.unshift(created);
    lsSet(`cards_${setId}`, list);
    return created;
  },

  importFlashcardsBatch: async (
    setId: string,
    cards: Array<{
      type: 'qa' | 'cloze' | 'occlusion';
      front: string;
      back: string;
      tags?: string[];
    }>
  ): Promise<{ cards: Flashcard[] }> => {
    const list = lsGet<Flashcard[]>(`cards_${setId}`, []);
    const now = Date.now();
    const created: Flashcard[] = cards.map((c, i) => ({
      id: makeId('card'),
      studySetId: setId,
      type: c.type,
      front: c.front,
      back: c.back,
      anchors: [],
      tags: c.tags ?? ['导入闪卡'],
      sm2: createInitialSm2(now),
      createdAt: now + i,
      updatedAt: now + i,
    }));
    lsSet(`cards_${setId}`, [...created, ...list]);
    return { cards: created };
  },

  updateFlashcard: async (
    setId: string,
    cardId: string,
    patch: Partial<Flashcard>
  ): Promise<Flashcard> => {
    const list = lsGet<Flashcard[]>(`cards_${setId}`, []);
    const idx = list.findIndex((c) => c.id === cardId);
    if (idx < 0) throw new Error('闪卡不存在');
    const updated: Flashcard = { ...list[idx], ...patch, updatedAt: Date.now() };
    list[idx] = updated;
    lsSet(`cards_${setId}`, list);
    return updated;
  },

  deleteFlashcard: async (setId: string, cardId: string): Promise<void> => {
    const list = lsGet<Flashcard[]>(`cards_${setId}`, []);
    lsSet(
      `cards_${setId}`,
      list.filter((c) => c.id !== cardId)
    );
  },

  // AI Settings & Local LLM/OCR stubs on mobile
  getAiSettings: async (): Promise<AiSettings> => loadMobileAiSettings(),
  saveAiSettings: async (settings: AiSettings): Promise<AiSettings> => {
    lsSet('ai_settings', settings);
    return settings;
  },
  getLocalLlmStatus: async () => ({
    running: false,
    endpoint: '',
    modelAlias: 'qwen3.5-9b-uncensored',
    managedByApp: false,
    available: false,
    source: 'android',
  }),
  startLocalLlm: async () => {
    throw new Error('安卓平板请配置云端 AI API（如 DeepSeek / Gemini）或填写同一局域网下电脑端 Qwen 地址');
  },
  stopLocalLlm: async () => ({
    running: false,
    endpoint: '',
    modelAlias: 'qwen3.5-9b-uncensored',
    managedByApp: false,
    available: false,
    source: 'android',
  }),
  getOcrStatus: async () => ({ available: false, warm: false, engine: 'mobile' }),
  ocrImage: async () => ({ text: '', elapsedMs: 0, engine: 'mobile' }),
  aiOcrExcerpt: async () => {
    throw new Error('离线扫描 OCR 需在电脑端或视觉模型中运行');
  },

  // Direct AI Features
  aiChat: async (payload: {
    setId: string;
    docId?: string;
    docTitle?: string;
    question: string;
    history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    attachedImageDataUrl?: string;
    attachedOcrText?: string;
    page?: number;
    totalPages?: number;
    methodName?: string;
    methodInstruction?: string;
    reasoningEffort?: 'none' | 'low' | 'high' | 'max';
  }) => {
    const excerpts = lsGet<Excerpt[]>(`excerpts_${payload.setId}`, []);
    const docEx = payload.docId
      ? excerpts.filter((e) => e.anchor.docId === payload.docId)
      : excerpts;
    const ctx = (docEx.length > 0 ? docEx : excerpts)
      .slice(0, 15)
      .map((e) => `[P.${e.anchor.page}] ${e.text}`)
      .join('\n');
    const p = payload.page || 1;
    const progressText =
      payload.totalPages && payload.totalPages > 0
        ? `第 ${p} / ${payload.totalPages} 页（约 ${Math.min(100, Math.round((p / payload.totalPages) * 100))}%）`
        : `第 ${p} 页`;
    const methodBlock = payload.methodInstruction?.trim()
      ? `\n\n【用户导入的伴读方法与出题规范${payload.methodName ? `：${payload.methodName}` : ''} — 请全程严格遵循】\n${payload.methodInstruction.trim().slice(0, 8000)}`
      : '';
    const msgs: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      {
        role: 'system',
        content: `你是 philosophique 研学阅读助手，回答简洁严谨，引用来源页码。版面保持干净克制，避免堆砌多余星号、装饰性分隔线或 emoji。\n当前文档：《${payload.docTitle || '当前文档'}》（阅读进度：${progressText}；除非用户明确要求，出题与伴读请严格围绕截至此页已读内容）\n已有摘录：\n${ctx || '暂无'}${methodBlock}`,
      },
      ...(payload.history ?? []).slice(-8),
      { role: 'user', content: payload.question },
    ];
    const { content, reasoning, model } = await mobileChatCompletion(msgs, {
      temperature: 0.45,
      reasoningEffort: payload.reasoningEffort,
    });
    return { answer: content, reasoning, model };
  },

  aiGenerateFlashcards: async (setId: string, excerptIds: string[], count = 5) => {
    const all = lsGet<Excerpt[]>(`excerpts_${setId}`, []);
    const picked = excerptIds.length > 0 ? all.filter((e) => excerptIds.includes(e.id)) : all.slice(0, 12);
    const src = picked.map((e) => `[${e.id}][P.${e.anchor.page}] ${e.text}`).join('\n');
    const { content } = await mobileChatCompletion(
      [
        {
          role: 'system',
          content:
            '请基于摘录生成复习闪卡，只输出严格 JSON：{"cards":[{"type":"qa","front":"问题","back":"答案","excerptIds":["ID"]}]}',
        },
        { role: 'user', content: `生成 ${count} 张闪卡：\n${src}` },
      ],
      { temperature: 0.4 }
    );
    const parsed = extractLooseJson(content) as { cards?: Array<Record<string, unknown>> } | null;
    const rawCards = Array.isArray(parsed?.cards) ? parsed!.cards : [];
    const now = Date.now();
    const created: Flashcard[] = rawCards
      .filter((c) => typeof c.front === 'string' && typeof c.back === 'string')
      .map((c, i) => ({
        id: makeId('card'),
        studySetId: setId,
        type: 'qa',
        front: String(c.front),
        back: String(c.back),
        anchors: picked[0] ? [picked[0].anchor] : [],
        tags: ['AI制卡'],
        sm2: createInitialSm2(now),
        createdAt: now + i,
        updatedAt: now + i,
      }));
    const existing = lsGet<Flashcard[]>(`cards_${setId}`, []);
    lsSet(`cards_${setId}`, [...created, ...existing]);
    return { cards: created };
  },

  aiGenerateOutline: async (setId: string, excerptIds: string[]) => {
    const all = lsGet<Excerpt[]>(`excerpts_${setId}`, []);
    const picked = excerptIds.length > 0 ? all.filter((e) => excerptIds.includes(e.id)) : all.slice(0, 15);
    const src = picked.map((e) => `[${e.id}][P.${e.anchor.page}] ${e.text}`).join('\n');
    const { content } = await mobileChatCompletion(
      [
        {
          role: 'system',
          content:
            '整理分层知识大纲，只输出严格 JSON：{"nodes":[{"title":"标题","summary":"概括","excerptIds":["ID"],"children":[]}]}',
        },
        { role: 'user', content: src },
      ],
      { temperature: 0.4 }
    );
    const parsed = extractLooseJson(content) as { nodes?: AiOutlineNode[] } | null;
    const nodes = Array.isArray(parsed?.nodes) ? parsed!.nodes : [];
    return { nodes, markdown: nodes.map((n) => `## ${n.title}\n${n.summary}`).join('\n\n') };
  },

  aiGenerateQuiz: async (setId: string, excerptIds: string[], count = 5) => {
    const all = lsGet<Excerpt[]>(`excerpts_${setId}`, []);
    const picked = excerptIds.length > 0 ? all.filter((e) => excerptIds.includes(e.id)) : all.slice(0, 12);
    const src = picked.map((e) => `[${e.id}][P.${e.anchor.page}] ${e.text}`).join('\n');
    const { content } = await mobileChatCompletion(
      [
        {
          role: 'system',
          content:
            '生成测验题，只输出严格 JSON：{"questions":[{"kind":"short","question":"题目","answer":"答案","explanation":"解析","excerptIds":["ID"]}]}',
        },
        { role: 'user', content: `生成 ${count} 题：\n${src}` },
      ],
      { temperature: 0.45 }
    );
    const parsed = extractLooseJson(content) as { questions?: AiQuizQuestion[] } | null;
    return { questions: Array.isArray(parsed?.questions) ? parsed!.questions : [] };
  },

  aiRecallHint: async (payload: {
    title?: string;
    text: string;
    comment?: string;
    childrenSummary?: string;
    kind?: 'card' | 'branch' | 'excerpt';
    level: 1 | 2 | 3;
    previousHints?: string[];
  }): Promise<RecallHintResponse> => {
    const levelDesc =
      payload.level === 1
        ? '第 1 级温和启发（25-50字，绝不泄露答案关键词）'
        : payload.level === 2
          ? '第 2 级骨架线索（35-70字，点出逻辑维度但别照抄原文）'
          : '第 3 级深度点拨（50-90字，用类比讲透核心道理）';
    const { content, model } = await mobileChatCompletion(
      [
        {
          role: 'system',
          content: '你是克制的学术私教，在不剧透原文前提下给出简短中文启发提示。',
        },
        {
          role: 'user',
          content: `${levelDesc}\n标题：${payload.title || ''}\n原文：${payload.text}\n下层分支：${payload.childrenSummary || ''}\n已有提示：${(payload.previousHints || []).join(' / ')}`,
        },
      ],
      { temperature: 0.45, maxTokens: 200 }
    );
    return { hint: content, level: payload.level, model };
  },

  aiFeynmanGrade: async (payload: {
    title?: string;
    referenceText: string;
    referenceComment?: string;
    childrenSummary?: string;
    userAnswer: string;
    mode?: 'write' | 'oral';
  }): Promise<FeynmanGradeResult> => {
    const { content, model } = await mobileChatCompletion(
      [
        {
          role: 'system',
          content:
            '你是费曼考官。只输出严格 JSON：{"score":0到100整数,"mastery":"again"|"hard"|"good"|"easy","verdict":"总评","coveredPoints":[],"missedPoints":[],"corrections":[],"followUpQuestion":"追问"}',
        },
        {
          role: 'user',
          content: `标题：${payload.title || ''}\n参考：${payload.referenceText}\n分支：${payload.childrenSummary || ''}\n作答：${payload.userAnswer}`,
        },
      ],
      { temperature: 0.3, maxTokens: 600 }
    );
    const obj = (extractLooseJson(content) ?? {}) as Record<string, unknown>;
    const score = Math.max(0, Math.min(100, Math.round(Number(obj.score) || 65)));
    const mastery =
      obj.mastery === 'again' || obj.mastery === 'hard' || obj.mastery === 'good' || obj.mastery === 'easy'
        ? obj.mastery
        : score < 50
          ? 'again'
          : score < 73
            ? 'hard'
            : score < 90
              ? 'good'
              : 'easy';
    const toList = (v: unknown) =>
      Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    return {
      score,
      mastery,
      verdict: typeof obj.verdict === 'string' ? obj.verdict : '已对照原文完成评估',
      coveredPoints: toList(obj.coveredPoints),
      missedPoints: toList(obj.missedPoints),
      corrections: toList(obj.corrections),
      followUpQuestion:
        typeof obj.followUpQuestion === 'string'
          ? obj.followUpQuestion
          : '你能举一个具体例子来验证这个观点吗？',
      model,
    };
  },

  // Dictionary & Translation (Direct HTTP on Android)
  translateLookup: async (
    text: string,
    targetLang = 'zh-CN',
    meta?: { docId?: string; docTitle?: string; page?: number }
  ): Promise<TranslateLookupResult> => {
    const clean = text.trim();
    let translation = '';
    let detectedLang = 'auto';
    let phonetic: string | undefined;
    let audioUrl: string | undefined;
    let definitions: Array<{ pos: string; meanings: string[] }> | undefined;
    let examples: string[] | undefined;

    // 1. Google Translate quick endpoint
    try {
      const gtUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(clean)}`;
      const res = await fetch(gtUrl);
      if (res.ok) {
        const data = (await res.json()) as unknown[];
        if (Array.isArray(data[0])) {
          translation = (data[0] as unknown[][])
            .map((seg) => (Array.isArray(seg) ? String(seg[0] ?? '') : ''))
            .join('');
        }
        if (typeof data[2] === 'string') detectedLang = data[2];
      }
    } catch {
      // ignore
    }

    // 2. English dictionary for single word
    if (/^[a-zA-Z-]{2,32}$/.test(clean)) {
      try {
        const dres = await fetch(
          `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(clean.toLowerCase())}`
        );
        if (dres.ok) {
          const arr = (await dres.json()) as Array<{
            phonetic?: string;
            phonetics?: Array<{ text?: string; audio?: string }>;
            meanings?: Array<{
              partOfSpeech?: string;
              definitions?: Array<{ definition?: string; example?: string }>;
            }>;
          }>;
          const entry = arr[0];
          phonetic =
            entry?.phonetic || entry?.phonetics?.find((p) => p.text)?.text || undefined;
          audioUrl = entry?.phonetics?.find((p) => p.audio)?.audio || undefined;
          definitions = (entry?.meanings ?? []).slice(0, 3).map((m) => ({
            pos: m.partOfSpeech || '',
            meanings: (m.definitions ?? [])
              .slice(0, 3)
              .map((d) => d.definition || '')
              .filter(Boolean),
          }));
          examples = (entry?.meanings ?? [])
            .flatMap((m) => (m.definitions ?? []).map((d) => d.example || ''))
            .filter(Boolean)
            .slice(0, 2);
        }
      } catch {
        // ignore
      }
    }

    const result: TranslateLookupResult = {
      sourceText: clean,
      detectedLang,
      targetLang,
      translation: translation || clean,
      phonetic,
      audioUrl,
      definitions,
      examples,
      engine: 'direct-mobile',
    };

    if (clean.length <= 120) {
      const hist = lsGet<LookupHistoryEntry[]>('lookup_history', []);
      const entry: LookupHistoryEntry = {
        id: makeId('lk'),
        sourceText: clean,
        detectedLang,
        targetLang,
        translation: result.translation,
        phonetic,
        definitions,
        docId: meta?.docId,
        docTitle: meta?.docTitle,
        page: meta?.page,
        createdAt: Date.now(),
      };
      lsSet('lookup_history', [entry, ...hist.filter((h) => h.sourceText !== clean)].slice(0, 200));
    }

    return result;
  },

  listLookupHistory: async (): Promise<LookupHistoryEntry[]> =>
    lsGet<LookupHistoryEntry[]>('lookup_history', []),

  deleteLookupHistory: async (id: string): Promise<void> => {
    const hist = lsGet<LookupHistoryEntry[]>('lookup_history', []);
    lsSet(
      'lookup_history',
      hist.filter((h) => h.id !== id)
    );
  },

  moveDoc: async (fromSetId: string, docId: string, toSetId: string) => {
    if (fromSetId === toSetId) {
      const sets = ensureStudySets();
      const doc = sets.find((s) => s.id === fromSetId)?.docs.find((d) => d.id === docId);
      if (!doc) throw new Error('文档不存在');
      return { doc, movedExcerpts: 0, movedCards: 0 };
    }
    const sets = ensureStudySets();
    const fromSet = sets.find((s) => s.id === fromSetId);
    const toSet = sets.find((s) => s.id === toSetId);
    if (!fromSet || !toSet) throw new Error('学习集不存在');
    const doc = fromSet.docs.find((d) => d.id === docId);
    if (!doc) throw new Error('文档不存在');

    // Move PDF/document blob without bloating RAM ObjectURLs
    const blob = await idbGetBlob(`doc:${fromSetId}:${docId}`);
    if (blob) {
      await idbPutBlob(`doc:${toSetId}:${docId}`, blob, false);
      await idbDeleteBlob(`doc:${fromSetId}:${docId}`);
    }
    // Move cover image & cached thumbnail
    const covBlob = await idbGetBlob(`cover:${fromSetId}:${docId}`);
    if (covBlob) {
      await idbPutBlob(`cover:${toSetId}:${docId}`, covBlob, false);
      await idbDeleteBlob(`cover:${fromSetId}:${docId}`);
    }
    const oldThumbKey = `thumb:${fromSetId}:${docId}:${doc.size}:${doc.format ?? 'pdf'}`;
    const newThumbKey = `thumb:${toSetId}:${docId}:${doc.size}:${doc.format ?? 'pdf'}`;
    const thumbVal = await idbGetValue<string>(oldThumbKey).catch(() => null);
    if (thumbVal) {
      await idbPutValue(newThumbKey, thumbVal).catch(() => {});
      await idbDeleteBlob(oldThumbKey).catch(() => {});
    }

    // Move ink strokes
    const inkKeyFrom = `ink_${fromSetId}_${docId}`;
    const inkData = lsGet<DocumentInkData | null>(inkKeyFrom, null);
    if (inkData) {
      lsSet(`ink_${toSetId}_${docId}`, inkData);
      try {
        localStorage.removeItem(LS_PREFIX + inkKeyFrom);
      } catch {
        // ignore
      }
    }

    // Move excerpts bound to this document
    const fromExcerpts = lsGet<Excerpt[]>(`excerpts_${fromSetId}`, []);
    const movingExcerpts = fromExcerpts.filter((e) => e.anchor?.docId === docId);
    if (movingExcerpts.length > 0) {
      const toExcerpts = lsGet<Excerpt[]>(`excerpts_${toSetId}`, []);
      const migrated = movingExcerpts.map((e) => ({ ...e, studySetId: toSetId }));
      lsSet(`excerpts_${toSetId}`, [...migrated, ...toExcerpts]);
      lsSet(
        `excerpts_${fromSetId}`,
        fromExcerpts.filter((e) => e.anchor?.docId !== docId)
      );
    }

    // Move flashcards bound to this document
    const fromCards = lsGet<Flashcard[]>(`flashcards_${fromSetId}`, []);
    const movingCards = fromCards.filter((c) => c.anchors?.some((a) => a.docId === docId));
    if (movingCards.length > 0) {
      const toCards = lsGet<Flashcard[]>(`flashcards_${toSetId}`, []);
      const migrated = movingCards.map((c) => ({ ...c, studySetId: toSetId }));
      lsSet(`flashcards_${toSetId}`, [...migrated, ...toCards]);
      lsSet(
        `flashcards_${fromSetId}`,
        fromCards.filter((c) => !c.anchors?.some((a) => a.docId === docId))
      );
    }

    // Move doc-bound markdown note
    const fromNotes = lsGet<MarkdownNotesMap>(`mdnotes_${fromSetId}`, {});
    if (fromNotes[docId]) {
      const toNotes = lsGet<MarkdownNotesMap>(`mdnotes_${toSetId}`, {});
      toNotes[docId] = fromNotes[docId];
      lsSet(`mdnotes_${toSetId}`, toNotes);
      delete fromNotes[docId];
      lsSet(`mdnotes_${fromSetId}`, fromNotes);
    }

    fromSet.docs = fromSet.docs.filter((d) => d.id !== docId);
    fromSet.updatedAt = Date.now();
    if (!toSet.docs.some((d) => d.id === doc.id)) {
      toSet.docs.push(doc);
    }
    toSet.updatedAt = Date.now();
    saveStudySets(sets);
    return { doc, movedExcerpts: movingExcerpts.length, movedCards: movingCards.length };
  },

  // Pomodoro
  getPomodoro: async (): Promise<PomodoroData> =>
    lsGet<PomodoroData>('pomodoro', {
      settings: {
        focusMinutes: 25,
        shortBreakMinutes: 5,
        longBreakMinutes: 15,
        soundEnabled: true,
        autoStartBreak: false,
      },
      sessions: [],
    }),
  getStudyCompanion: async (): Promise<StudyCompanionData> => {
    const parseRaw = <T>(k: string, fb: T): T => {
      try {
        const raw = localStorage.getItem(k);
        return raw ? (JSON.parse(raw) as T) : fb;
      } catch {
        return fb;
      }
    };
    return {
      memory: parseRaw('philosophique.longTermMemory.v1', {
        includeInAiChat: true,
        learnerProfile: '',
        concepts: [],
        openQuestions: [],
        updatedAt: 0,
      }),
      readingMethods: {
        methods: parseRaw('philosophique.readingMethods.v1', []),
        bindings: parseRaw('philosophique.readingMethodBindings.v1', {
          globalId: null,
          bySetId: {},
          byDocId: {},
        }),
        updatedAt: Date.now(),
      },
      studyPlans: parseRaw('philosophique.home.studyPlan.v1', []),
      aiHome: parseRaw('philosophique.aiHomeState.v1', undefined),
    };
  },
  saveStudyCompanion: async (payload: StudyCompanionData): Promise<StudyCompanionData> => {
    try {
      localStorage.setItem('philosophique.longTermMemory.v1', JSON.stringify(payload.memory));
      localStorage.setItem(
        'philosophique.readingMethods.v1',
        JSON.stringify(payload.readingMethods.methods)
      );
      localStorage.setItem(
        'philosophique.readingMethodBindings.v1',
        JSON.stringify(payload.readingMethods.bindings)
      );
      localStorage.setItem('philosophique.home.studyPlan.v1', JSON.stringify(payload.studyPlans));
      if (payload.aiHome) {
        localStorage.setItem('philosophique.aiHomeState.v1', JSON.stringify(payload.aiHome));
      }
    } catch {
      /* ignore quota */
    }
    return payload;
  },

  updatePomodoroSettings: async (patch: Partial<PomodoroSettings>): Promise<PomodoroData> => {
    const cur = await mobileApi.getPomodoro();
    const next: PomodoroData = {
      ...cur,
      settings: { ...cur.settings, ...patch },
    };
    lsSet('pomodoro', next);
    return next;
  },

  recordPomodoroSession: async (
    payload: Omit<PomodoroSession, 'id' | 'completedAt'>
  ): Promise<PomodoroSession> => {
    const cur = await mobileApi.getPomodoro();
    const session: PomodoroSession = {
      ...payload,
      id: makeId('pomo'),
      completedAt: Date.now(),
    };
    cur.sessions = [session, ...cur.sessions].slice(0, 300);
    lsSet('pomodoro', cur);
    return session;
  },

  // AI Agent
  runAgent: async (payload: {
    message: string;
    activeSetId?: string;
    activeDocId?: string;
    history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    permissions?: Partial<AiAgentPermissions>;
  }): Promise<AiAgentResponse> => {
    const sets = ensureStudySets();
    const summary = sets
      .map((s) => `学习集「${s.name}」(${s.docs.length} 份文档)`)
      .join('；');
    const { content, model } = await mobileChatCompletion([
      {
        role: 'system',
        content: `你是 philosophique 智能研学助手。当前用户书架：${summary}。请直接、简洁地回答用户的问题或提供学习规划与梳理建议。`,
      },
      ...(payload.history ?? []).slice(-8),
      { role: 'user', content: payload.message },
    ]);
    return { reply: content, actions: [], mutated: false, model };
  },

  // Jianguoyun WebDAV Sync
  getSyncSettings: async (): Promise<WebDavSyncSettings> => loadMobileSyncSettings(),

  saveSyncSettings: async (
    patch: Partial<WebDavSyncSettings>
  ): Promise<WebDavSyncSettings> => {
    const cur = loadMobileSyncSettings();
    const next = { ...cur, ...patch };
    lsSet('sync_settings', next);
    return next;
  },

  testSync: async (
    patch: Partial<WebDavSyncSettings>
  ): Promise<{ ok: boolean; message: string }> => {
    const cfg = { ...loadMobileSyncSettings(), ...patch };
    if (!cfg.url || !cfg.username || !cfg.password) {
      throw new Error('请填写坚果云 WebDAV 地址、账号和应用密码。');
    }
    const res = await fetch(cfg.url, {
      method: 'PROPFIND',
      headers: {
        Authorization: davAuthHeader(cfg),
        Depth: '0',
      },
    });
    if (!res.ok && res.status !== 207) {
      throw new Error(`坚果云连接失败 (HTTP ${res.status})，请检查账号与应用密码。`);
    }
    return { ok: true, message: '坚果云 WebDAV 连接成功！' };
  },

  syncNow: async (): Promise<SyncResult> => {
    const cfg = loadMobileSyncSettings();
    if (!cfg.username || !cfg.password) {
      throw new Error('请先在设置中填写坚果云账号与应用密码。');
    }
    await davMkcol(cfg, '');
    await davMkcol(cfg, 'sets');

    const localSets = ensureStudySets();
    const remoteSets = (await davGetJson<StudySet[]>(cfg, 'studysets.json')) ?? [];
    const mergedSets = mergeByIdUpdatedAt(localSets, remoteSets);
    let mergedExcerpts = 0;
    let mergedFlashcards = 0;
    let uploadedFiles = 0;
    let downloadedFiles = 0;

    // Merge doc progress per set
    for (const s of mergedSets) {
      const lSet = localSets.find((x) => x.id === s.id);
      const rSet = remoteSets.find((x) => x.id === s.id);
      const docMap = new Map<string, StudyDoc>();
      for (const d of rSet?.docs ?? []) docMap.set(d.id, d);
      for (const d of lSet?.docs ?? []) {
        const prev = docMap.get(d.id);
        if (!prev || (d.lastReadAt ?? 0) >= (prev.lastReadAt ?? 0)) {
          docMap.set(d.id, d);
        }
      }
      s.docs = Array.from(docMap.values());

      await davMkcol(cfg, `sets/${s.id}`);
      const rEx = (await davGetJson<Excerpt[]>(cfg, `sets/${s.id}/excerpts.json`)) ?? [];
      const lEx = lsGet<Excerpt[]>(`excerpts_${s.id}`, []);
      const mEx = mergeByIdUpdatedAt(lEx, rEx);
      lsSet(`excerpts_${s.id}`, mEx);
      await davPutJson(cfg, `sets/${s.id}/excerpts.json`, mEx);
      mergedExcerpts += mEx.length;
      uploadedFiles += 1;

      const rCards = (await davGetJson<Flashcard[]>(cfg, `sets/${s.id}/flashcards.json`)) ?? [];
      const lCards = lsGet<Flashcard[]>(`cards_${s.id}`, []);
      const mCards = mergeByIdUpdatedAt(lCards, rCards);
      lsSet(`cards_${s.id}`, mCards);
      await davPutJson(cfg, `sets/${s.id}/flashcards.json`, mCards);
      mergedFlashcards += mCards.length;
      uploadedFiles += 1;

      const rMd = (await davGetJson<MarkdownNotesMap>(cfg, `sets/${s.id}/markdown-notes.json`)) ?? {};
      const lMd = lsGet<MarkdownNotesMap>(`mdnotes_${s.id}`, {});
      const mMd: MarkdownNotesMap = { ...rMd };
      for (const [k, v] of Object.entries(lMd)) {
        if (!mMd[k] || v.updatedAt >= mMd[k].updatedAt) mMd[k] = v;
      }
      lsSet(`mdnotes_${s.id}`, mMd);
      await davPutJson(cfg, `sets/${s.id}/markdown-notes.json`, mMd);
      uploadedFiles += 1;

      if (cfg.syncPdfs) {
        await davMkcol(cfg, `sets/${s.id}/docs`);
        for (const d of s.docs) {
          const blobKey = `doc:${s.id}:${d.id}`;
          const localBlob = await idbGetBlob(blobKey);
          const remoteFileUrl = davJoin(cfg, `sets/${s.id}/docs/${d.id}_${encodeURIComponent(d.filename)}`);
          if (!localBlob) {
            const resp = await fetch(remoteFileUrl, {
              method: 'GET',
              headers: { Authorization: davAuthHeader(cfg) },
            }).catch(() => null);
            if (resp && resp.ok) {
              const dl = await resp.blob();
              await idbPutBlob(blobKey, dl);
              downloadedFiles += 1;
            }
          }
        }
      }
    }

    saveStudySets(mergedSets);
    await davPutJson(cfg, 'studysets.json', mergedSets);
    await hydrateDocUrls(mergedSets);

    const syncedAt = Date.now();
    const summary = `同步完成：${mergedSets.length} 个学习集 · ${mergedExcerpts} 条摘录 · ${mergedFlashcards} 张闪卡`;
    lsSet('sync_settings', { ...cfg, lastSyncedAt: syncedAt, lastSyncSummary: summary });
    return {
      ok: true,
      syncedAt,
      uploadedFiles,
      downloadedFiles,
      mergedSets: mergedSets.length,
      mergedExcerpts,
      mergedFlashcards,
      updatedProgressDocs: mergedSets.reduce((a, b) => a + b.docs.length, 0),
      summary,
    };
  },

  // Full Native Android Google Drive OAuth2, Browser, Import & Bidirectional Sync
  ...createMobileGoogleDriveApi({
    lsGet,
    lsSet,
    idbGetBlob,
    idbPutBlob,
    idbDeleteBlob,
    ensureStudySets,
    saveStudySets,
    makeId,
    detectDocFormat,
  }),
};
