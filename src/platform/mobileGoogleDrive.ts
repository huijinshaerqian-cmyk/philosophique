// Full Native Android Google Drive REST API v3 & Loopback OAuth2 Engine
// Mirrors server/googleDrive.ts 1:1 so Windows Desktop <-> Google Drive <-> Android Tablet stay in full sync.

import { registerPlugin } from '@capacitor/core';
import type {
  AiHomeState,
  DocFormat,
  DocumentInkData,
  Excerpt,
  Flashcard,
  GoogleDriveItem,
  GoogleDriveSettings,
  InkStroke,
  LookupHistoryEntry,
  MarkdownNotesMap,
  PomodoroData,
  StudyCompanionBindings,
  StudyCompanionData,
  StudyCompanionMemory,
  StudyCompanionMethod,
  StudyCompanionPlanItem,
  StudyDoc,
  StudySet,
  SyncResult,
} from '../../shared/types';
import {
  EMPTY_STUDY_COMPANION,
  mergeStudyCompanion,
  renderCompanionMirrorMarkdown,
} from '../utils/companionSync';

import { isSystemStandaloneShelf } from '../utils/studySetHelpers';

interface GoogleOAuthPluginInterface {
  authorize(options: {
    clientId: string;
    port?: number;
    scope?: string;
  }): Promise<{ code: string; redirectUri: string }>;
  cancel(): Promise<void>;
}

const GoogleOAuth = registerPlugin<GoogleOAuthPluginInterface>('GoogleOAuth');

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';
const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
const GOOGLE_DOC_MIME = 'application/vnd.google-apps.document';
const SUPPORTED_EXT_RE = /\.(pdf|epub|docx|md|markdown|txt|html|htm)$/i;
const DEFAULT_REDIRECT_URI = 'http://localhost:3456/api/gdrive/callback';

export interface StoredMobileGDriveConfig extends GoogleDriveSettings {
  accessToken?: string;
  refreshToken?: string;
  tokenExpiresAt?: number;
}

export interface MobileGDriveStorageDeps {
  lsGet: <T>(key: string, fallback: T) => T;
  lsSet: <T>(key: string, value: T) => void;
  idbGetBlob: (key: string) => Promise<Blob | null>;
  idbPutBlob: (key: string, blob: Blob, cacheUrl?: boolean) => Promise<string>;
  idbDeleteBlob?: (key: string) => Promise<void>;
  ensureStudySets: () => StudySet[];
  saveStudySets: (sets: StudySet[]) => void;
  makeId: (prefix: string) => string;
  detectDocFormat: (filename: string) => DocFormat;
}

function formatExt(fmt: DocFormat): string {
  switch (fmt) {
    case 'epub':
      return '.epub';
    case 'docx':
      return '.docx';
    case 'md':
      return '.md';
    case 'txt':
      return '.txt';
    case 'html':
      return '.html';
    default:
      return '.pdf';
  }
}

function escapeDriveQuery(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function normalizeFilenameKey(name: string): string {
  return name.normalize('NFC').trim().toLowerCase();
}

function sanitizeReadableFolderName(name: string): string {
  let clean = (name || '')
    .replace(/:/g, '：')
    .replace(/[\\/*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  if (!clean || clean === '.' || clean === '..') clean = '未命名学习集';
  if (clean.toLowerCase() === 'sets') clean = 'sets_学习集';
  return clean;
}

function sanitizeReadableFilename(filename: string, title: string, fmt: DocFormat): string {
  const raw = (filename || title || 'document').trim();
  let clean = raw
    .replace(/:/g, '：')
    .replace(/[\\/*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  if (!clean) clean = 'document';
  const ext = formatExt(fmt);
  if (ext && !/\.[a-z0-9]{1,8}$/i.test(clean)) {
    clean += ext;
  }
  return clean;
}

function hasPdfMagicHeader(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length - 4, 1024);
  for (let i = 0; i <= limit; i++) {
    // ASCII "%PDF-"
    if (
      bytes[i] === 0x25 &&
      bytes[i + 1] === 0x50 &&
      bytes[i + 2] === 0x44 &&
      bytes[i + 3] === 0x46 &&
      bytes[i + 4] === 0x2d
    ) {
      return true;
    }
  }
  return false;
}

function validateDownloadedBytes(
  buf: ArrayBuffer,
  filename: string,
  contentType: string,
  expectedSize: number,
  isGoogleDoc: boolean
): void {
  if (buf.byteLength === 0) {
    throw new Error(`下载到的「${filename}」为空文件，请检查云盘权限或网络后重试`);
  }
  const lowerName = filename.toLowerCase();
  const lowerCt = (contentType || '').toLowerCase();
  const isBinaryDoc = /\.(pdf|epub|docx)$/i.test(lowerName);
  if (isBinaryDoc && (lowerCt.includes('text/html') || lowerCt.includes('application/json'))) {
    throw new Error(
      `Google Drive 返回了网页或错误提示而非「${filename}」，请确认文件可正常预览且未触发下载限制`
    );
  }
  if (lowerName.endsWith('.pdf')) {
    const head = new Uint8Array(buf, 0, Math.min(buf.byteLength, 1028));
    if (!hasPdfMagicHeader(head)) {
      throw new Error(`「${filename}」文件头异常（不是有效的 PDF），可能下载中断或无权访问，请重试`);
    }
  }
  if (!isGoogleDoc && expectedSize > 0 && buf.byteLength < expectedSize * 0.99) {
    throw new Error(
      `「${filename}」下载不完整（收到 ${Math.round(buf.byteLength / 1024)} KB / 应为 ${Math.round(expectedSize / 1024)} KB），请检查 VPN 后重试`
    );
  }
}

async function isStoredBlobHealthy(
  blob: Blob | null,
  filename: string,
  expectedSize: number
): Promise<boolean> {
  if (!blob || blob.size === 0) return false;
  if (expectedSize > 0 && blob.size < expectedSize * 0.99) return false;
  if (filename.toLowerCase().endsWith('.pdf')) {
    try {
      const slice = blob.slice(0, Math.min(blob.size, 1028));
      const head = new Uint8Array(await slice.arrayBuffer());
      return hasPdfMagicHeader(head);
    } catch {
      return false;
    }
  }
  return true;
}

function isSupportedDriveFile(name: string, mimeType: string): boolean {
  if (mimeType === DRIVE_FOLDER_MIME) return true;
  if (mimeType === GOOGLE_DOC_MIME) return true;
  if (mimeType === 'application/pdf') return true;
  return SUPPORTED_EXT_RE.test(name);
}

function mergeDoc(localDoc: StudyDoc, remoteDoc: StudyDoc): { doc: StudyDoc; progressChanged: boolean } {
  const lAt = localDoc.lastReadAt ?? 0;
  const rAt = remoteDoc.lastReadAt ?? 0;
  const lProgAt = localDoc.progressUpdatedAt ?? 0;
  const rProgAt = remoteDoc.progressUpdatedAt ?? 0;

  let remoteNewer: boolean;
  if (lProgAt > 0 || rProgAt > 0) {
    if (rProgAt !== lProgAt) {
      remoteNewer = rProgAt > lProgAt;
    } else {
      remoteNewer =
        (remoteDoc.lastPage ?? 1) > (localDoc.lastPage ?? 1) ||
        ((remoteDoc.lastPage ?? 1) === (localDoc.lastPage ?? 1) &&
          (remoteDoc.lastScrollFraction ?? 0) > (localDoc.lastScrollFraction ?? 0));
    }
  } else {
    remoteNewer =
      rAt > lAt || (rAt === lAt && (remoteDoc.lastPage ?? 1) > (localDoc.lastPage ?? 1));
  }

  const mergedProgAt = Math.max(lProgAt, rProgAt);
  const mergedReadSec = Math.max(localDoc.readSeconds ?? 0, remoteDoc.readSeconds ?? 0);
  const merged: StudyDoc = {
    ...localDoc,
    title: localDoc.title || remoteDoc.title,
    pageCount: Math.max(localDoc.pageCount ?? 0, remoteDoc.pageCount ?? 0) || undefined,
    addedAt: Math.min(localDoc.addedAt || Date.now(), remoteDoc.addedAt || Date.now()),
    lastPage: remoteNewer ? remoteDoc.lastPage : localDoc.lastPage,
    lastScrollFraction: remoteNewer ? remoteDoc.lastScrollFraction : localDoc.lastScrollFraction,
    lastReadAt: Math.max(lAt, rAt) || undefined,
    ...(mergedProgAt > 0 ? { progressUpdatedAt: mergedProgAt } : {}),
    ...(mergedReadSec > 0 ? { readSeconds: mergedReadSec } : {}),
  };
  const progressChanged =
    remoteNewer &&
    ((remoteDoc.lastPage ?? 1) !== (localDoc.lastPage ?? 1) ||
      Math.abs((remoteDoc.lastScrollFraction ?? 0) - (localDoc.lastScrollFraction ?? 0)) >= 0.01);
  return { doc: merged, progressChanged };
}

interface SyncTombstones {
  sets: Record<string, number>;
  docs: Record<string, number>;
}

function mergeTombstones(local: SyncTombstones, remote: SyncTombstones | null): SyncTombstones {
  const sets: Record<string, number> = { ...(local.sets || {}) };
  const docs: Record<string, number> = { ...(local.docs || {}) };
  if (remote) {
    for (const [id, ts] of Object.entries(remote.sets || {})) {
      if (typeof ts === 'number' && ts > (sets[id] ?? 0)) sets[id] = ts;
    }
    for (const [id, ts] of Object.entries(remote.docs || {})) {
      if (typeof ts === 'number' && ts > (docs[id] ?? 0)) docs[id] = ts;
    }
  }
  return { sets, docs };
}

function mergeStudySets(
  localSets: StudySet[],
  remoteSets: StudySet[],
  tombstones?: SyncTombstones
): { sets: StudySet[]; updatedProgressDocs: number } {
  const delSets = tombstones?.sets ?? {};
  const delDocs = tombstones?.docs ?? {};
  const isSetDeleted = (s: StudySet): boolean => {
    const dt = delSets[s.id];
    return typeof dt === 'number' && dt >= (s.updatedAt ?? 0);
  };
  const isDocDeleted = (d: StudyDoc): boolean => {
    const dt = delDocs[d.id];
    return typeof dt === 'number' && dt >= (d.lastReadAt ?? d.addedAt ?? 0);
  };

  let updatedProgressDocs = 0;
  const map = new Map<string, StudySet>();
  for (const s of localSets) {
    if (isSetDeleted(s)) continue;
    map.set(s.id, { ...s, docs: s.docs.filter((d) => !isDocDeleted(d)) });
  }

  for (const rSet of remoteSets) {
    if (isSetDeleted(rSet)) continue;
    const cleanRemoteDocs = rSet.docs.filter((d) => !isDocDeleted(d));
    // Coalesce duplicate system standalone shelves ("单本 PDF" / "默认学习集") across PC & Tablet into ONE canonical shelf!
    let lSet = map.get(rSet.id);
    if (!lSet && isSystemStandaloneShelf(rSet)) {
      lSet = Array.from(map.values()).find((s) => isSystemStandaloneShelf(s));
    }
    if (!lSet) {
      map.set(rSet.id, { ...rSet, docs: [...cleanRemoteDocs] });
      updatedProgressDocs += cleanRemoteDocs.length;
      continue;
    }
    const targetId = lSet.id;
    const docMap = new Map<string, StudyDoc>();
    const docByNormName = new Map<string, string>();
    for (const d of lSet.docs) {
      docMap.set(d.id, d);
      docByNormName.set(normalizeFilenameKey(d.filename), d.id);
    }
    for (const rDoc of cleanRemoteDocs) {
      let lDoc = docMap.get(rDoc.id);
      if (!lDoc) {
        const matchId = docByNormName.get(normalizeFilenameKey(rDoc.filename));
        if (matchId) lDoc = docMap.get(matchId);
      }
      if (!lDoc) {
        docMap.set(rDoc.id, rDoc);
        docByNormName.set(normalizeFilenameKey(rDoc.filename), rDoc.id);
        updatedProgressDocs += 1;
      } else {
        const { doc, progressChanged } = mergeDoc(lDoc, rDoc);
        docMap.set(lDoc.id, doc);
        if (progressChanged) updatedProgressDocs += 1;
      }
    }
    const isCanonicalSys = isSystemStandaloneShelf(lSet);
    const pickRemoteMeta = !isCanonicalSys && (rSet.updatedAt ?? 0) > (lSet.updatedAt ?? 0);
    map.set(targetId, {
      ...lSet,
      name: isCanonicalSys ? '单本 PDF' : pickRemoteMeta ? rSet.name : lSet.name,
      description: isCanonicalSys
        ? '__standalone_pdf__'
        : pickRemoteMeta
          ? rSet.description
          : lSet.description,
      updatedAt: Math.max(lSet.updatedAt ?? 0, rSet.updatedAt ?? 0),
      docs: Array.from(docMap.values()),
    });
  }
  return { sets: Array.from(map.values()), updatedProgressDocs };
}

function mergeByUpdatedAt<T extends { id: string; updatedAt?: number }>(local: T[], remote: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of local) map.set(item.id, item);
  for (const item of remote) {
    const cur = map.get(item.id);
    if (!cur || (item.updatedAt ?? 0) > (cur.updatedAt ?? 0)) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

function mergeInk(local: DocumentInkData, remote: DocumentInkData): DocumentInkData {
  const merged: DocumentInkData = {};
  const pages = new Set([...Object.keys(local), ...Object.keys(remote)]);
  for (const p of pages) {
    const map = new Map<string, InkStroke>();
    for (const s of local[p] ?? []) map.set(s.id, s);
    for (const s of remote[p] ?? []) {
      if (!map.has(s.id)) map.set(s.id, s);
    }
    const arr = Array.from(map.values());
    if (arr.length > 0) merged[p] = arr;
  }
  return merged;
}

export function createMobileGoogleDriveApi(deps: MobileGDriveStorageDeps) {
  const readCfg = (): StoredMobileGDriveConfig => {
    const raw = deps.lsGet<Partial<StoredMobileGDriveConfig>>('gdrive_settings', {});
    return {
      enabled: Boolean(raw.enabled),
      clientId: typeof raw.clientId === 'string' ? raw.clientId.trim() : '',
      clientSecret: typeof raw.clientSecret === 'string' ? raw.clientSecret.trim() : '',
      connected: Boolean(raw.refreshToken || raw.accessToken),
      email: raw.email,
      displayName: raw.displayName,
      syncFolderName:
        typeof raw.syncFolderName === 'string' && raw.syncFolderName.trim()
          ? raw.syncFolderName.trim()
          : 'StudyReader',
      syncPdfs: raw.syncPdfs !== false,
      autoSync: Boolean(raw.autoSync),
      lastSyncedAt: raw.lastSyncedAt,
      lastSyncSummary: raw.lastSyncSummary,
      accessToken: raw.accessToken,
      refreshToken: raw.refreshToken,
      tokenExpiresAt: raw.tokenExpiresAt,
    };
  };

  const writeCfg = (cfg: StoredMobileGDriveConfig): void => {
    deps.lsSet('gdrive_settings', cfg);
  };

  const toPublic = (cfg: StoredMobileGDriveConfig): GoogleDriveSettings & { redirectUri: string } => ({
    enabled: cfg.enabled,
    clientId: cfg.clientId,
    clientSecret: cfg.clientSecret,
    connected: Boolean(cfg.refreshToken || cfg.accessToken),
    ...(cfg.email ? { email: cfg.email } : {}),
    ...(cfg.displayName ? { displayName: cfg.displayName } : {}),
    syncFolderName: cfg.syncFolderName,
    syncPdfs: cfg.syncPdfs,
    autoSync: cfg.autoSync,
    ...(cfg.lastSyncedAt ? { lastSyncedAt: cfg.lastSyncedAt } : {}),
    ...(cfg.lastSyncSummary ? { lastSyncSummary: cfg.lastSyncSummary } : {}),
    redirectUri: DEFAULT_REDIRECT_URI,
  });

  // Use Capacitor's unpatched native Chromium fetch (`window.CapacitorWebFetch`) for Google Drive & OAuth API calls!
  // Why: Capacitor 6's `CapacitorHttp` proxy (`/_capacitor_http_interceptor_`) has NO connect/read timeout
  // and can hang indefinitely or corrupt binary PDF downloads, whereas Google Drive & OAuth2 endpoints
  // natively send CORS headers (`Access-Control-Allow-Origin: https://localhost`).
  const nativeFetch = (): typeof fetch => {
    const g = globalThis as unknown as { CapacitorWebFetch?: typeof fetch };
    return typeof g.CapacitorWebFetch === 'function' ? g.CapacitorWebFetch.bind(globalThis) : fetch;
  };

  const fetchWithTimeout = async (
    url: string,
    init: RequestInit,
    timeoutMs: number,
    useNative: boolean
  ): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const fn = useNative ? nativeFetch() : fetch;
      return await fn(url, { ...init, signal: controller.signal });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error(`连接 Google Drive 超时（${Math.round(timeoutMs / 1000)} 秒），请检查 VPN 或网络后重试`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  };

  /** OAuth token / userinfo fetch with strict timeout (CapacitorWebFetch first, raced fallback to fetch). */
  const oauthFetchWithTimeout = async (
    url: string,
    init: RequestInit,
    timeoutMs = 25_000
  ): Promise<Response> => {
    try {
      return await fetchWithTimeout(url, init, timeoutMs, true);
    } catch (err) {
      if (err instanceof Error && err.message.includes('超时')) throw err;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          fetch(url, init),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error(`连接 Google 授权服务超时（${Math.round(timeoutMs / 1000)} 秒），请检查代理网络后重试`)),
              timeoutMs
            );
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
  };

  const getValidAccessToken = async (): Promise<string> => {
    const cfg = readCfg();
    if (cfg.accessToken && cfg.tokenExpiresAt && Date.now() < cfg.tokenExpiresAt - 60_000) {
      return cfg.accessToken;
    }
    if (!cfg.refreshToken) {
      if (cfg.accessToken) return cfg.accessToken;
      throw new Error('Google Drive 尚未授权，请先点击「授权登录 Google Drive」。');
    }
    if (!cfg.clientId || !cfg.clientSecret) {
      throw new Error('缺少 Google Client ID 或 Client Secret，无法刷新访问令牌。');
    }
    const body = new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: cfg.refreshToken,
      grant_type: 'refresh_token',
    });
    const res = await oauthFetchWithTimeout(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const json = (await res.json()) as Record<string, unknown>;
    if (!res.ok || typeof json.access_token !== 'string') {
      throw new Error(
        `刷新 Google Drive 令牌失败：${String(json.error_description || json.error || res.status)}`
      );
    }
    const expiresIn = typeof json.expires_in === 'number' ? json.expires_in : 3500;
    writeCfg({
      ...cfg,
      accessToken: json.access_token,
      tokenExpiresAt: Date.now() + expiresIn * 1000,
    });
    return json.access_token;
  };

  const driveFetch = async (
    url: string,
    init: RequestInit = {},
    timeoutMs = 25_000
  ): Promise<Response> => {
    const token = await getValidAccessToken();
    const run = (tok: string) => {
      const h = new Headers(init.headers || {});
      h.set('Authorization', `Bearer ${tok}`);
      return fetchWithTimeout(url, { ...init, headers: h }, timeoutMs, true);
    };
    const res = await run(token);
    if (res.status === 401) {
      const cfg = readCfg();
      if (cfg.refreshToken) {
        writeCfg({ ...cfg, tokenExpiresAt: 0 });
        const freshToken = await getValidAccessToken();
        return run(freshToken);
      }
    }
    return res;
  };

  const findChildByName = async (
    parentId: string,
    name: string,
    mimeType?: string
  ): Promise<{ id: string; name: string } | null> => {
    const qParts = [
      `'${escapeDriveQuery(parentId)}' in parents`,
      `name = '${escapeDriveQuery(name)}'`,
      'trashed = false',
    ];
    if (mimeType) qParts.push(`mimeType = '${escapeDriveQuery(mimeType)}'`);
    const params = new URLSearchParams({
      q: qParts.join(' and '),
      fields: 'files(id,name)',
      pageSize: '1',
    });
    const res = await driveFetch(`${DRIVE_API}/files?${params.toString()}`);
    if (!res.ok) return null;
    const json = (await res.json()) as { files?: Array<{ id: string; name: string }> };
    return json.files?.[0] ?? null;
  };

  const ensureDriveFolder = async (parentId: string, name: string): Promise<string> => {
    const existing = await findChildByName(parentId, name, DRIVE_FOLDER_MIME);
    if (existing) return existing.id;
    const res = await driveFetch(`${DRIVE_API}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: DRIVE_FOLDER_MIME, parents: [parentId] }),
    });
    if (!res.ok) throw new Error(`在 Google Drive 创建目录「${name}」失败（HTTP ${res.status}）`);
    const created = (await res.json()) as { id: string };
    return created.id;
  };

  const driveGetJson = async <T>(parentId: string, filename: string): Promise<T | null> => {
    const file = await findChildByName(parentId, filename);
    if (!file) return null;
    const res = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(file.id)}?alt=media`);
    if (!res.ok) return null;
    try {
      return (await res.json()) as T;
    } catch {
      return null;
    }
  };

  const drivePutJson = async (parentId: string, filename: string, data: unknown): Promise<void> => {
    const existing = await findChildByName(parentId, filename);
    const bodyStr = JSON.stringify(data, null, 2);
    if (existing) {
      const res = await driveFetch(
        `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(existing.id)}?uploadType=media`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json; charset=UTF-8' },
          body: bodyStr,
        }
      );
      if (!res.ok) throw new Error(`更新 Google Drive 文件「${filename}」失败（HTTP ${res.status}）`);
      return;
    }
    // 2-step create metadata + media upload (100% reliable on CapacitorHttp!)
    const metaRes = await driveFetch(`${DRIVE_API}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: filename, parents: [parentId], mimeType: 'application/json' }),
    });
    if (!metaRes.ok) throw new Error(`创建 Google Drive 文件「${filename}」失败（HTTP ${metaRes.status}）`);
    const created = (await metaRes.json()) as { id: string };
    const upRes = await driveFetch(
      `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(created.id)}?uploadType=media`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: bodyStr,
      }
    );
    if (!upRes.ok) throw new Error(`写入 Google Drive 文件「${filename}」失败（HTTP ${upRes.status}）`);
  };

  const drivePutBlob = async (
    parentId: string,
    filename: string,
    blob: Blob,
    contentType = 'application/octet-stream'
  ): Promise<string> => {
    let fileId = (await findChildByName(parentId, filename))?.id;
    if (!fileId) {
      const metaRes = await driveFetch(`${DRIVE_API}/files?fields=id`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: filename, parents: [parentId], mimeType: contentType }),
      });
      if (!metaRes.ok) throw new Error(`创建 Google Drive 文件「${filename}」失败（HTTP ${metaRes.status}）`);
      const created = (await metaRes.json()) as { id: string };
      fileId = created.id;
    }
    const upRes = await driveFetch(
      `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(fileId)}?uploadType=media`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': contentType },
        body: blob,
      },
      180_000
    );
    if (!upRes.ok) throw new Error(`上传 Google Drive 文件「${filename}」失败（HTTP ${upRes.status}）`);
    return fileId;
  };

  /** Server-side copy inside Google Drive (0 upload bandwidth) for readable StudySet folder mirrors. */
  const driveCopyFile = async (
    srcFileId: string,
    destParentId: string,
    destFilename: string
  ): Promise<boolean> => {
    const res = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(srcFileId)}/copy?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: destFilename, parents: [destParentId] }),
    });
    return res.ok;
  };

  const listDriveChildFolders = async (
    parentId: string
  ): Promise<Array<{ id: string; name: string }>> => {
    const params = new URLSearchParams({
      q: `'${escapeDriveQuery(parentId)}' in parents and mimeType = '${DRIVE_FOLDER_MIME}' and trashed = false`,
      fields: 'files(id,name)',
      pageSize: '200',
    });
    const res = await driveFetch(`${DRIVE_API}/files?${params.toString()}`);
    if (!res.ok) return [];
    const json = (await res.json()) as { files?: Array<{ id: string; name: string }> };
    return json.files ?? [];
  };

  const listDriveChildFileNames = async (parentId: string): Promise<Set<string>> => {
    const params = new URLSearchParams({
      q: `'${escapeDriveQuery(parentId)}' in parents and mimeType != '${DRIVE_FOLDER_MIME}' and trashed = false`,
      fields: 'files(name)',
      pageSize: '200',
    });
    const res = await driveFetch(`${DRIVE_API}/files?${params.toString()}`);
    if (!res.ok) return new Set<string>();
    const json = (await res.json()) as { files?: Array<{ name: string }> };
    return new Set((json.files ?? []).map((f) => normalizeFilenameKey(f.name)));
  };

  const driveDownloadBlob = async (parentId: string, filename: string): Promise<Blob | null> => {
    const existing = await findChildByName(parentId, filename);
    if (!existing) return null;
    const res = await driveFetch(
      `${DRIVE_API}/files/${encodeURIComponent(existing.id)}?alt=media&acknowledgeAbuse=true&supportsAllDrives=true`,
      {},
      180_000
    );
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    const ct = res.headers.get('content-type') || 'application/octet-stream';
    try {
      validateDownloadedBytes(buf, filename, ct, 0, false);
    } catch {
      return null;
    }
    return new Blob([buf], { type: ct });
  };

  const importDriveFileIntoSet = async (
    setId: string,
    fileId: string
  ): Promise<{ doc: StudyDoc; skipped: boolean; repaired?: boolean }> => {
    const initialSets = deps.ensureStudySets();
    const initialSet = initialSets.find((s) => s.id === setId);
    if (!initialSet) throw new Error('目标学习集不存在');

    const metaRes = await driveFetch(
      `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size&supportsAllDrives=true`,
      {},
      25_000
    );
    if (!metaRes.ok) throw new Error(`无法读取云盘文件信息（HTTP ${metaRes.status}）`);
    const meta = (await metaRes.json()) as {
      id: string;
      name: string;
      mimeType: string;
      size?: string;
    };

    const isGoogleDoc = meta.mimeType === GOOGLE_DOC_MIME;
    const filename = isGoogleDoc && !/\.docx$/i.test(meta.name) ? `${meta.name}.docx` : meta.name;
    const normKey = normalizeFilenameKey(filename);
    const sizeNum = Number(meta.size || 0);

    // Check existing entry in target set by normalized filename (catches broken/mismatched-size copies too!)
    const existingDoc = initialSet.docs.find((d) => normalizeFilenameKey(d.filename) === normKey);
    if (existingDoc) {
      const existingBlob = await deps.idbGetBlob(`doc:${setId}:${existingDoc.id}`).catch(() => null);
      const healthy = await isStoredBlobHealthy(
        existingBlob,
        filename,
        isGoogleDoc ? 0 : sizeNum
      );
      if (healthy) {
        return { doc: existingDoc, skipped: true };
      }
      // Existing entry is missing/corrupted/truncated -> repair it IN-PLACE below instead of creating a duplicate!
    }

    const dlUrl = isGoogleDoc
      ? `${DRIVE_API}/files/${encodeURIComponent(fileId)}/export?mimeType=${encodeURIComponent(
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        )}`
      : `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media&acknowledgeAbuse=true&supportsAllDrives=true`;

    const dlRes = await driveFetch(dlUrl, {}, 180_000);
    if (!dlRes.ok) {
      const errTxt = await dlRes.text().catch(() => '');
      if (dlRes.status === 403 && /quota|rate/i.test(errTxt)) {
        throw new Error(`Google Drive 下载限流（HTTP 403），请稍后再试`);
      }
      if (dlRes.status === 403 && /abusive/i.test(errTxt)) {
        throw new Error(`Google Drive 拦截了「${meta.name}」的直接下载，请检查文件状态`);
      }
      throw new Error(`下载云盘文件「${meta.name}」失败（HTTP ${dlRes.status}）`);
    }

    // Materialize full ArrayBuffer -> verify integrity -> pure in-memory Blob (never store HTML/truncated PDFs!)
    const buf = await dlRes.arrayBuffer();
    const contentType = isGoogleDoc
      ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      : dlRes.headers.get('content-type') || meta.mimeType || 'application/octet-stream';
    validateDownloadedBytes(buf, filename, contentType, sizeNum, isGoogleDoc);

    const blob = new Blob([buf], {
      type: filename.toLowerCase().endsWith('.pdf') ? 'application/pdf' : contentType,
    });

    // If repairing an existing broken copy, keep the same docId so notes/bookmarks/excerpts stay attached!
    const repairId = existingDoc?.id;
    const docId = repairId ?? deps.makeId('doc');
    const format = deps.detectDocFormat(filename);
    const title =
      filename.replace(/\.(pdf|epub|docx|md|markdown|txt|html|htm)$/i, '').trim() || filename;
    const blobKey = `doc:${setId}:${docId}`;
    await deps.idbPutBlob(blobKey, blob, false);

    // Synchronous atomic read-modify-write AFTER all awaits so consecutive/parallel imports never overwrite!
    const latestSets = deps.ensureStudySets();
    const latestSet = latestSets.find((s) => s.id === setId);
    if (!latestSet) {
      if (!repairId && deps.idbDeleteBlob) await deps.idbDeleteBlob(blobKey).catch(() => {});
      throw new Error('目标学习集不存在');
    }

    const latestMatch = latestSet.docs.find((d) => normalizeFilenameKey(d.filename) === normKey);
    if (latestMatch) {
      const updatedDoc: StudyDoc = {
        ...latestMatch,
        size: blob.size || sizeNum,
        format,
        lastReadAt: Date.now(),
      };
      const idx = latestSet.docs.findIndex((d) => d.id === latestMatch.id);
      if (idx >= 0) latestSet.docs[idx] = updatedDoc;
      if (latestMatch.id !== docId) {
        // Concurrent import already created latestMatch -> save blob to latestMatch's slot and remove extra
        await deps.idbPutBlob(`doc:${setId}:${latestMatch.id}`, blob, false);
        if (deps.idbDeleteBlob) await deps.idbDeleteBlob(blobKey).catch(() => {});
      }
      latestSet.updatedAt = Date.now();
      deps.saveStudySets(latestSets);
      return { doc: updatedDoc, skipped: !repairId && latestMatch.id !== docId, repaired: true };
    }

    const doc: StudyDoc = {
      id: docId,
      title,
      filename,
      format,
      size: blob.size || sizeNum,
      addedAt: Date.now(),
      lastPage: 1,
      lastScrollFraction: 0,
      lastReadAt: Date.now(),
    };
    latestSet.docs.push(doc);
    latestSet.updatedAt = Date.now();
    deps.saveStudySets(latestSets);
    return { doc, skipped: false };
  };

  return {
    getGoogleDriveSettings: async (): Promise<GoogleDriveSettings & { redirectUri: string }> =>
      toPublic(readCfg()),

    saveGoogleDriveSettings: async (
      patch: Partial<GoogleDriveSettings>
    ): Promise<GoogleDriveSettings & { redirectUri: string }> => {
      const cur = readCfg();
      const next: StoredMobileGDriveConfig = {
        ...cur,
        ...(typeof patch.enabled === 'boolean' ? { enabled: patch.enabled } : {}),
        ...(typeof patch.clientId === 'string' ? { clientId: patch.clientId.trim() } : {}),
        ...(typeof patch.clientSecret === 'string'
          ? { clientSecret: patch.clientSecret.trim() }
          : {}),
        ...(typeof patch.syncFolderName === 'string' && patch.syncFolderName.trim()
          ? { syncFolderName: patch.syncFolderName.trim() }
          : {}),
        ...(typeof patch.syncPdfs === 'boolean' ? { syncPdfs: patch.syncPdfs } : {}),
        ...(typeof patch.autoSync === 'boolean' ? { autoSync: patch.autoSync } : {}),
      };
      writeCfg(next);
      return toPublic(next);
    },

    getGoogleDriveAuthUrl: async (): Promise<{ url: string; redirectUri: string }> => {
      const cfg = readCfg();
      if (!cfg.clientId) throw new Error('请先填写 Google OAuth Client ID');
      const params = new URLSearchParams({
        client_id: cfg.clientId,
        redirect_uri: DEFAULT_REDIRECT_URI,
        response_type: 'code',
        access_type: 'offline',
        prompt: 'consent',
        include_granted_scopes: 'true',
        scope: [
          'https://www.googleapis.com/auth/drive',
          'https://www.googleapis.com/auth/userinfo.email',
          'https://www.googleapis.com/auth/userinfo.profile',
        ].join(' '),
      });
      return {
        url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
        redirectUri: DEFAULT_REDIRECT_URI,
      };
    },

    /** Native Android loopback OAuth flow — opens system Chrome, catches callback code, exchanges token */
    authorizeGoogleDriveNative: async (): Promise<GoogleDriveSettings & { redirectUri: string }> => {
      const cfg = readCfg();
      if (!cfg.clientId || !cfg.clientSecret) {
        throw new Error('请先填写 Google Client ID 与 Client Secret（或直接导入 Google JSON 凭据文件）');
      }

      const { code, redirectUri } = await GoogleOAuth.authorize({
        clientId: cfg.clientId,
        port: 3456,
      });

      const body = new URLSearchParams({
        code,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      });
      const tokenRes = await oauthFetchWithTimeout(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      const json = (await tokenRes.json()) as Record<string, unknown>;
      if (!tokenRes.ok || typeof json.access_token !== 'string') {
        throw new Error(
          `Google 授权交换令牌失败：${String(json.error_description || json.error || tokenRes.status)}`
        );
      }

      const accessToken = json.access_token;
      const refreshToken =
        typeof json.refresh_token === 'string' && json.refresh_token
          ? json.refresh_token
          : cfg.refreshToken;
      const expiresIn = typeof json.expires_in === 'number' ? json.expires_in : 3500;

      let email = cfg.email;
      let displayName = cfg.displayName;
      try {
        const uRes = await oauthFetchWithTimeout(
          GOOGLE_USERINFO_URL,
          { headers: { Authorization: `Bearer ${accessToken}` } },
          15_000
        );
        if (uRes.ok) {
          const u = (await uRes.json()) as { email?: string; name?: string };
          if (u.email) email = u.email;
          if (u.name) displayName = u.name;
        }
      } catch {
        // non-fatal
      }

      const next: StoredMobileGDriveConfig = {
        ...cfg,
        enabled: true,
        connected: true,
        accessToken,
        refreshToken,
        tokenExpiresAt: Date.now() + expiresIn * 1000,
        email,
        displayName,
      };
      writeCfg(next);
      return toPublic(next);
    },

    disconnectGoogleDrive: async (): Promise<GoogleDriveSettings & { redirectUri: string }> => {
      const cur = readCfg();
      const next: StoredMobileGDriveConfig = {
        ...cur,
        connected: false,
        enabled: false,
        accessToken: undefined,
        refreshToken: undefined,
        tokenExpiresAt: undefined,
        email: undefined,
        displayName: undefined,
      };
      writeCfg(next);
      return toPublic(next);
    },

    listGoogleDriveFiles: async (
      folderId = 'root',
      q = ''
    ): Promise<{ folderId: string; folderName: string; items: GoogleDriveItem[] }> => {
      const searchQ = q.trim();
      const query = searchQ
        ? `name contains '${escapeDriveQuery(searchQ)}' and trashed = false`
        : `'${escapeDriveQuery(folderId)}' in parents and trashed = false`;

      const params = new URLSearchParams({
        q: query,
        fields: 'files(id,name,mimeType,size,modifiedTime,iconLink,webViewLink)',
        orderBy: 'folder,modifiedTime desc',
        pageSize: '150',
      });
      const res = await driveFetch(`${DRIVE_API}/files?${params.toString()}`);
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        throw new Error(`读取 Google Drive 失败（HTTP ${res.status}）${txt.slice(0, 120)}`);
      }
      const data = (await res.json()) as {
        files?: Array<{
          id: string;
          name: string;
          mimeType: string;
          size?: string;
          modifiedTime?: string;
          iconLink?: string;
          webViewLink?: string;
        }>;
      };

      const items: GoogleDriveItem[] = (data.files ?? [])
        .filter((f) => isSupportedDriveFile(f.name, f.mimeType))
        .map((f) => ({
          id: f.id,
          name: f.name,
          mimeType: f.mimeType,
          size: Number(f.size || 0),
          modifiedTime: f.modifiedTime || '',
          isFolder: f.mimeType === DRIVE_FOLDER_MIME,
          isGoogleDoc: f.mimeType === GOOGLE_DOC_MIME,
          iconLink: f.iconLink,
          webViewLink: f.webViewLink,
        }));

      let folderName = folderId === 'root' ? '我的云端硬盘' : '文件夹';
      if (folderId !== 'root') {
        try {
          const mRes = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(folderId)}?fields=name`);
          if (mRes.ok) {
            const m = (await mRes.json()) as { name?: string };
            if (m.name) folderName = m.name;
          }
        } catch {
          // ignore
        }
      }

      return { folderId, folderName, items };
    },

    importGoogleDriveFile: async (
      setId: string,
      fileId: string
    ): Promise<{ doc: StudyDoc; skipped: boolean }> => importDriveFileIntoSet(setId, fileId),

    importGoogleDriveFolder: async (payload: {
      folderId: string;
      folderName?: string;
      targetSetId?: string;
      createNewSet?: boolean;
    }): Promise<{
      studySet: StudySet;
      added: StudyDoc[];
      skipped: number;
      failed?: number;
      lastError?: string;
      folderName: string;
    }> => {
      const folderName = payload.folderName?.trim() || 'Google Drive 文件夹';
      let targetSetId = payload.targetSetId;
      const sets = deps.ensureStudySets();
      if (payload.createNewSet || !targetSetId) {
        // Reuse an existing Study Set with the exact same normalized name instead of spawning duplicates!
        const normName = normalizeFilenameKey(folderName);
        const existingSameName = sets.find(
          (s) => !isSystemStandaloneShelf(s) && normalizeFilenameKey(s.name) === normName
        );
        if (existingSameName) {
          targetSetId = existingSameName.id;
        } else {
          const now = Date.now();
          const created: StudySet = {
            id: deps.makeId('set'),
            name: folderName,
            description: '从 Google Drive 导入',
            createdAt: now,
            updatedAt: now,
            docs: [],
          };
          sets.push(created);
          deps.saveStudySets(sets);
          targetSetId = created.id;
        }
      }

      const added: StudyDoc[] = [];
      let skipped = 0;
      let failed = 0;
      let lastError: string | undefined;

      const walk = async (fid: string, depth: number) => {
        if (depth > 4) return;
        const params = new URLSearchParams({
          q: `'${escapeDriveQuery(fid)}' in parents and trashed = false`,
          fields: 'files(id,name,mimeType)',
          pageSize: '200',
        });
        const res = await driveFetch(`${DRIVE_API}/files?${params.toString()}`);
        if (!res.ok) return;
        const data = (await res.json()) as {
          files?: Array<{ id: string; name: string; mimeType: string }>;
        };
        for (const f of data.files ?? []) {
          if (f.mimeType === DRIVE_FOLDER_MIME) {
            await walk(f.id, depth + 1);
          } else if (isSupportedDriveFile(f.name, f.mimeType)) {
            try {
              const r = await importDriveFileIntoSet(targetSetId!, f.id);
              if (r.skipped) skipped += 1;
              else added.push(r.doc);
            } catch (err) {
              failed += 1;
              lastError = err instanceof Error ? err.message : String(err);
            }
          }
        }
      };

      await walk(payload.folderId, 0);
      const freshSet = deps.ensureStudySets().find((s) => s.id === targetSetId)!;
      return { studySet: freshSet, added, skipped, failed, lastError, folderName };
    },

    syncGoogleDriveNow: async (): Promise<SyncResult> => {
      const cfg = readCfg();
      if (!cfg.connected && !cfg.refreshToken && !cfg.accessToken) {
        throw new Error('尚未绑定 Google Drive，请先在设置中完成授权登录。');
      }

      let uploadedFiles = 0;
      let downloadedFiles = 0;
      let totalExcerpts = 0;
      let totalFlashcards = 0;

      const rootFolderId = await ensureDriveFolder('root', cfg.syncFolderName || 'StudyReader');
      const setsRootId = await ensureDriveFolder(rootFolderId, 'sets');

      // Cache top-level readable StudySet folders under StudyReader/ to avoid duplicates & extra API calls
      const readableTopFolderByNorm = new Map<string, string>();
      const readableTopFolderIds = new Set<string>();
      try {
        for (const f of await listDriveChildFolders(rootFolderId)) {
          if (f.id === setsRootId || f.name.toLowerCase() === 'sets') continue;
          readableTopFolderByNorm.set(normalizeFilenameKey(f.name), f.id);
          readableTopFolderIds.add(f.id);
        }
      } catch {
        // non-fatal
      }

      const resolveReadableSetFolder = async (setName: string): Promise<string> => {
        const safeName = sanitizeReadableFolderName(setName);
        const norm = normalizeFilenameKey(safeName);
        const cached = readableTopFolderByNorm.get(norm);
        if (cached) return cached;
        // Reuse an existing depth-2 subfolder (e.g. StudyReader/梅洛庞蒂/梅洛庞蒂：政治的思想) if present
        if (readableTopFolderIds.size > 0) {
          try {
            const params = new URLSearchParams({
              q: `name = '${escapeDriveQuery(safeName)}' and mimeType = '${DRIVE_FOLDER_MIME}' and trashed = false`,
              fields: 'files(id,name,parents)',
              pageSize: '20',
            });
            const res = await driveFetch(`${DRIVE_API}/files?${params.toString()}`);
            if (res.ok) {
              const json = (await res.json()) as {
                files?: Array<{ id: string; name: string; parents?: string[] }>;
              };
              const nested = (json.files ?? []).find((f) =>
                (f.parents ?? []).some((p) => readableTopFolderIds.has(p))
              );
              if (nested) {
                readableTopFolderByNorm.set(norm, nested.id);
                return nested.id;
              }
            }
          } catch {
            // fall through to creating directly under StudyReader/
          }
        }
        const createdId = await ensureDriveFolder(rootFolderId, safeName);
        readableTopFolderByNorm.set(norm, createdId);
        readableTopFolderIds.add(createdId);
        return createdId;
      };

      // 1. Merge deletion tombstones FIRST so deleted Study Sets / Docs are NEVER resurrected from Drive!
      const localTombstones: SyncTombstones = {
        sets: deps.lsGet<Record<string, number>>('deleted_set_ids', {}),
        docs: deps.lsGet<Record<string, number>>('deleted_doc_ids', {}),
      };
      const remoteTombstones = await driveGetJson<SyncTombstones>(rootFolderId, 'tombstones.json');
      const tombstones = mergeTombstones(localTombstones, remoteTombstones);
      deps.lsSet('deleted_set_ids', tombstones.sets);
      deps.lsSet('deleted_doc_ids', tombstones.docs);
      await drivePutJson(rootFolderId, 'tombstones.json', tombstones);

      // 2. Merge StudySets & exact reading progress (respecting tombstones!)
      const localSets = deps.ensureStudySets();
      const remoteSets = (await driveGetJson<StudySet[]>(rootFolderId, 'studysets.json')) ?? [];
      const { sets: mergedSets, updatedProgressDocs } = mergeStudySets(
        localSets,
        remoteSets,
        tombstones
      );
      deps.saveStudySets(mergedSets);
      await drivePutJson(rootFolderId, 'studysets.json', mergedSets);
      uploadedFiles += 1;

      // 2. Sync each StudySet (same layout as server/googleDrive.ts!)
      for (const set of mergedSets) {
        const setFolderId = await ensureDriveFolder(setsRootId, set.id);
        const inkFolderId = await ensureDriveFolder(setFolderId, 'ink');
        const pdfsFolderId = cfg.syncPdfs ? await ensureDriveFolder(setFolderId, 'pdfs') : null;

        // Excerpts
        const localEx = deps.lsGet<Excerpt[]>(`excerpts_${set.id}`, []);
        const remoteEx = (await driveGetJson<Excerpt[]>(setFolderId, 'excerpts.json')) ?? [];
        const mergedEx = mergeByUpdatedAt(localEx, Array.isArray(remoteEx) ? remoteEx : []);
        deps.lsSet(`excerpts_${set.id}`, mergedEx);
        await drivePutJson(setFolderId, 'excerpts.json', mergedEx);
        uploadedFiles += 1;
        totalExcerpts += mergedEx.length;

        // Flashcards
        const localCards = deps.lsGet<Flashcard[]>(`flashcards_${set.id}`, []);
        const remoteCards = (await driveGetJson<Flashcard[]>(setFolderId, 'flashcards.json')) ?? [];
        const mergedCards = mergeByUpdatedAt(
          localCards,
          Array.isArray(remoteCards) ? remoteCards : []
        );
        deps.lsSet(`flashcards_${set.id}`, mergedCards);
        await drivePutJson(setFolderId, 'flashcards.json', mergedCards);
        uploadedFiles += 1;
        totalFlashcards += mergedCards.length;

        // Markdown Notes
        const localNotes = deps.lsGet<MarkdownNotesMap>(`mdnotes_${set.id}`, {});
        const remoteNotes =
          (await driveGetJson<MarkdownNotesMap>(setFolderId, 'markdown-notes.json')) ?? {};
        const mergedNotes: MarkdownNotesMap = { ...localNotes };
        for (const [k, rn] of Object.entries(remoteNotes)) {
          if (!rn || typeof rn.content !== 'string') continue;
          const ln = mergedNotes[k];
          if (!ln || (rn.updatedAt ?? 0) > (ln.updatedAt ?? 0)) {
            mergedNotes[k] = {
              scopeKey: k,
              content: rn.content,
              updatedAt: rn.updatedAt ?? Date.now(),
            };
          }
        }
        if (Object.keys(mergedNotes).length > 0) {
          deps.lsSet(`mdnotes_${set.id}`, mergedNotes);
          await drivePutJson(setFolderId, 'markdown-notes.json', mergedNotes);
          uploadedFiles += 1;
        }

        // Prepare readable StudyReader/<StudySetName>/ folder mirror for non-system study sets
        let readableFolderId: string | null = null;
        let existingReadableNames: Set<string> | null = null;
        if (cfg.syncPdfs && !isSystemStandaloneShelf(set)) {
          try {
            readableFolderId = await resolveReadableSetFolder(set.name);
            existingReadableNames = await listDriveChildFileNames(readableFolderId);
          } catch {
            readableFolderId = null;
          }
        }

        // Ink & PDF/Doc Blobs
        for (const doc of set.docs) {
          const localInk = deps.lsGet<DocumentInkData>(`ink_${set.id}_${doc.id}`, {});
          const remoteInk =
            (await driveGetJson<DocumentInkData>(inkFolderId, `${doc.id}.json`)) ?? {};
          const mergedInk = mergeInk(localInk, remoteInk);
          if (Object.keys(mergedInk).length > 0) {
            deps.lsSet(`ink_${set.id}_${doc.id}`, mergedInk);
            await drivePutJson(inkFolderId, `${doc.id}.json`, mergedInk);
            uploadedFiles += 1;
          }

          if (cfg.syncPdfs && pdfsFolderId) {
            const fmt = doc.format ?? deps.detectDocFormat(doc.filename);
            const fname = `${doc.id}${formatExt(fmt)}`;
            const blobKey = `doc:${set.id}:${doc.id}`;
            const localBlob = await deps.idbGetBlob(blobKey).catch(() => null);
            let canonicalDriveFileId: string | null = null;
            if (localBlob) {
              const exists = await findChildByName(pdfsFolderId, fname);
              if (exists) {
                canonicalDriveFileId = exists.id;
              } else {
                canonicalDriveFileId = await drivePutBlob(
                  pdfsFolderId,
                  fname,
                  localBlob,
                  fmt === 'pdf' ? 'application/pdf' : 'application/octet-stream'
                );
                uploadedFiles += 1;
              }
            } else {
              const exists = await findChildByName(pdfsFolderId, fname);
              if (exists) canonicalDriveFileId = exists.id;
              const dl = await driveDownloadBlob(pdfsFolderId, fname);
              if (dl) {
                await deps.idbPutBlob(blobKey, dl, false);
                downloadedFiles += 1;
              }
            }

            // Mirror human-readable PDF into StudyReader/<StudySetName>/<OriginalFilename>.pdf
            if (readableFolderId && existingReadableNames) {
              try {
                const readableName = sanitizeReadableFilename(doc.filename, doc.title, fmt);
                const readableNorm = normalizeFilenameKey(readableName);
                if (!existingReadableNames.has(readableNorm)) {
                  let mirrored = false;
                  if (canonicalDriveFileId) {
                    mirrored = await driveCopyFile(canonicalDriveFileId, readableFolderId, readableName);
                  }
                  if (!mirrored && localBlob) {
                    await drivePutBlob(
                      readableFolderId,
                      readableName,
                      localBlob,
                      fmt === 'pdf' ? 'application/pdf' : 'application/octet-stream'
                    );
                    mirrored = true;
                  }
                  if (mirrored) {
                    existingReadableNames.add(readableNorm);
                    uploadedFiles += 1;
                  }
                }
              } catch {
                // non-fatal: keep core sets/ sync healthy even if mirror fails
              }
            }
          }
        }
      }

      // 3. Lookup History & Pomodoro
      try {
        const localLookups = deps.lsGet<LookupHistoryEntry[]>('lookup_history', []);
        const remoteLookups =
          (await driveGetJson<LookupHistoryEntry[]>(rootFolderId, 'lookup-history.json')) ?? [];
        const byWord = new Map<string, LookupHistoryEntry>();
        for (const item of [...remoteLookups, ...localLookups]) {
          if (!item?.sourceText) continue;
          const k = item.sourceText.trim().toLowerCase();
          const prev = byWord.get(k);
          if (!prev || (item.createdAt ?? 0) > (prev.createdAt ?? 0)) {
            byWord.set(k, { ...item, cardCreated: Boolean(item.cardCreated || prev?.cardCreated) });
          }
        }
        const mergedLookups = Array.from(byWord.values()).sort((a, b) => b.createdAt - a.createdAt);
        if (mergedLookups.length > 0) {
          deps.lsSet('lookup_history', mergedLookups);
          await drivePutJson(rootFolderId, 'lookup-history.json', mergedLookups);
          uploadedFiles += 1;
        }
      } catch {
        // non-fatal
      }

      try {
        const localPom = deps.lsGet<PomodoroData>('pomodoro', {
          settings: {
            focusMinutes: 25,
            shortBreakMinutes: 5,
            longBreakMinutes: 15,
            soundEnabled: true,
            autoStartBreak: false,
          },
          sessions: [],
        });
        const remotePom = await driveGetJson<PomodoroData>(rootFolderId, 'pomodoro.json');
        if (remotePom && Array.isArray(remotePom.sessions)) {
          const byId = new Map(localPom.sessions.map((s) => [s.id, s]));
          for (const s of remotePom.sessions) {
            if (s?.id && !byId.has(s.id)) byId.set(s.id, s);
          }
          const mergedPom: PomodoroData = {
            settings: localPom.settings,
            sessions: Array.from(byId.values()).sort((a, b) => b.completedAt - a.completedAt),
          };
          deps.lsSet('pomodoro', mergedPom);
          await drivePutJson(rootFolderId, 'pomodoro.json', mergedPom);
          uploadedFiles += 1;
        } else if (localPom.sessions.length > 0) {
          await drivePutJson(rootFolderId, 'pomodoro.json', localPom);
          uploadedFiles += 1;
        }
      } catch {
        // non-fatal
      }

      // 4. Long-Term Memory, Reading Methods, Study Plans & AI系统学习知识库 Markdown Mirror
      try {
        const readLs = <T>(k: string, fb: T): T => {
          try {
            const raw = localStorage.getItem(k);
            return raw ? (JSON.parse(raw) as T) : fb;
          } catch {
            return fb;
          }
        };
        const localCompanion: StudyCompanionData = {
          memory: readLs('philosophique.longTermMemory.v1', EMPTY_STUDY_COMPANION.memory),
          readingMethods: {
            methods: readLs('philosophique.readingMethods.v1', []),
            bindings: readLs('philosophique.readingMethodBindings.v1', {
              globalId: null,
              bySetId: {},
              byDocId: {},
            }),
            updatedAt: readLs<number>('philosophique.readingMethods.updatedAt', 0),
          },
          studyPlans: readLs('philosophique.home.studyPlan.v1', []),
          aiHome: readLs<AiHomeState | undefined>('philosophique.aiHomeState.v1', undefined),
        };

        const remoteMem = await driveGetJson<StudyCompanionMemory>(
          rootFolderId,
          'long-term-memory.json'
        );
        const remoteMeth = await driveGetJson<{
          methods: StudyCompanionMethod[];
          bindings: StudyCompanionBindings;
          updatedAt?: number;
        }>(rootFolderId, 'reading-methods.json');
        const remotePlans = await driveGetJson<StudyCompanionPlanItem[]>(
          rootFolderId,
          'study-plans.json'
        );
        const remoteAiHome = (await driveGetJson<AiHomeState>(
          rootFolderId,
          'ai-home-state.json'
        )) ?? undefined;

        const mergedCompanion = mergeStudyCompanion(localCompanion, {
          memory: remoteMem ?? EMPTY_STUDY_COMPANION.memory,
          readingMethods: remoteMeth ?? EMPTY_STUDY_COMPANION.readingMethods,
          studyPlans: Array.isArray(remotePlans) ? remotePlans : [],
          aiHome: remoteAiHome,
        });

        try {
          localStorage.setItem(
            'philosophique.longTermMemory.v1',
            JSON.stringify(mergedCompanion.memory)
          );
          localStorage.setItem(
            'philosophique.readingMethods.v1',
            JSON.stringify(mergedCompanion.readingMethods.methods)
          );
          localStorage.setItem(
            'philosophique.readingMethodBindings.v1',
            JSON.stringify(mergedCompanion.readingMethods.bindings)
          );
          localStorage.setItem(
            'philosophique.readingMethods.updatedAt',
            JSON.stringify(mergedCompanion.readingMethods.updatedAt ?? Date.now())
          );
          localStorage.setItem(
            'philosophique.home.studyPlan.v1',
            JSON.stringify(mergedCompanion.studyPlans)
          );
          if (mergedCompanion.aiHome) {
            localStorage.setItem(
              'philosophique.aiHomeState.v1',
              JSON.stringify(mergedCompanion.aiHome)
            );
          }
        } catch {
          // ignore quota
        }

        await drivePutJson(rootFolderId, 'long-term-memory.json', mergedCompanion.memory);
        await drivePutJson(rootFolderId, 'reading-methods.json', mergedCompanion.readingMethods);
        await drivePutJson(rootFolderId, 'study-plans.json', mergedCompanion.studyPlans);
        if (mergedCompanion.aiHome) {
          await drivePutJson(rootFolderId, 'ai-home-state.json', mergedCompanion.aiHome);
        }
        uploadedFiles += 3;

        // Upload live Markdown mirror directly into Google Drive root AI系统学习知识库/记忆与进度镜像/
        const kbFolderId = await ensureDriveFolder('root', 'AI系统学习知识库');
        const mirrorFolderId = await ensureDriveFolder(kbFolderId, '记忆与进度镜像');
        const md = renderCompanionMirrorMarkdown({
          studySets: mergedSets,
          companion: mergedCompanion,
          excerptsCount: totalExcerpts,
          flashcardsCount: totalFlashcards,
          pomodoro: deps.lsGet<PomodoroData>('pomodoro', {
            settings: {
              focusMinutes: 25,
              shortBreakMinutes: 5,
              longBreakMinutes: 15,
              soundEnabled: true,
              autoStartBreak: false,
            },
            sessions: [],
          }),
        });
        await drivePutBlob(
          mirrorFolderId,
          'philosophique_长期记忆与进度档案.md',
          new Blob([md], { type: 'text/markdown; charset=UTF-8' }),
          'text/markdown; charset=UTF-8'
        );
        uploadedFiles += 1;
      } catch {
        // non-fatal
      }

      const syncedAt = Date.now();
      const summary = `Google Drive 同步完成：${mergedSets.length} 个学习集 · ${totalExcerpts} 条摘录 · ${totalFlashcards} 张闪卡 · 上传 ${uploadedFiles} / 下载 ${downloadedFiles}`;
      writeCfg({
        ...readCfg(),
        lastSyncedAt: syncedAt,
        lastSyncSummary: summary,
      });

      return {
        ok: true,
        syncedAt,
        uploadedFiles,
        downloadedFiles,
        mergedSets: mergedSets.length,
        mergedExcerpts: totalExcerpts,
        mergedFlashcards: totalFlashcards,
        updatedProgressDocs,
        summary,
      };
    },
  };
}
