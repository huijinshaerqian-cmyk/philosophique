// Zero-dependency Google Drive REST API v3 & OAuth2 Integration
// Supports:
// 1. OAuth2 authorization + automatic refresh_token persistence (PC & Android LAN/APK-ready)
// 2. Browsing Google Drive folders, searching supported books (PDF/EPUB/DOCX/MD/TXT/HTML/Google Docs)
// 3. One-click import of single Drive files or entire Drive folders (recursive)
// 4. Full bidirectional cloud sync into Google Drive /StudyReader (sets, progress, excerpts,
//    flashcards, Markdown notes, stylus ink, crops, lookup history, Pomodoro, and docs)

import fs from 'fs';
import path from 'path';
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
} from '../shared/types';
import {
  EMPTY_STUDY_COMPANION,
  mergeStudyCompanion,
  renderCompanionMirrorMarkdown,
} from '../src/utils/companionSync';
import {
  DATA_DIR,
  addDoc,
  coverPath,
  createStudySet,
  cropPath,
  detectDocFormat,
  docFilePath,
  ensureSetDirs,
  formatExt,
  getInk,
  getStudySet,
  listExcerpts,
  listFlashcards,
  listLookupHistory,
  listMarkdownNotes,
  listStudySets,
  loadPomodoroData,
  loadTombstones,
  normalizeExcerpt,
  normalizeFlashcard,
  saveExcerpts,
  saveFlashcards,
  saveInk,
  saveLookupHistory,
  saveMarkdownNotes,
  savePomodoroData,
  saveStudySets,
  saveTombstones,
  updateDoc,
  updateStudySet,
  type SyncTombstones,
} from './storage';
import { extractEpubCover, parseDocumentToChapters } from './docParser';

const GDRIVE_CONFIG_FILE = path.join(DATA_DIR, 'gdrive.json');
const COMPANION_MEMORY_FILE = path.join(DATA_DIR, 'long-term-memory.json');
const COMPANION_METHODS_FILE = path.join(DATA_DIR, 'reading-methods.json');
const COMPANION_PLANS_FILE = path.join(DATA_DIR, 'study-plans.json');
const COMPANION_AI_HOME_FILE = path.join(DATA_DIR, 'ai-home-state.json');

export function loadLocalStudyCompanion(): StudyCompanionData {
  return {
    memory: readJsonFileSafe<StudyCompanionMemory>(COMPANION_MEMORY_FILE) ?? EMPTY_STUDY_COMPANION.memory,
    readingMethods:
      readJsonFileSafe<{
        methods: StudyCompanionMethod[];
        bindings: StudyCompanionBindings;
        updatedAt?: number;
      }>(COMPANION_METHODS_FILE) ?? EMPTY_STUDY_COMPANION.readingMethods,
    studyPlans: readJsonFileSafe<StudyCompanionPlanItem[]>(COMPANION_PLANS_FILE) ?? [],
    aiHome: readJsonFileSafe<AiHomeState>(COMPANION_AI_HOME_FILE) ?? undefined,
  };
}

export function saveLocalStudyCompanion(data: StudyCompanionData): StudyCompanionData {
  const merged = mergeStudyCompanion(loadLocalStudyCompanion(), data);
  writeJsonFileSafe(COMPANION_MEMORY_FILE, merged.memory);
  writeJsonFileSafe(COMPANION_METHODS_FILE, merged.readingMethods);
  writeJsonFileSafe(COMPANION_PLANS_FILE, merged.studyPlans);
  if (merged.aiHome) writeJsonFileSafe(COMPANION_AI_HOME_FILE, merged.aiHome);
  return merged;
}
const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';

const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
const GOOGLE_DOC_MIME = 'application/vnd.google-apps.document';
const SUPPORTED_EXT_RE = /\.(pdf|epub|docx|md|markdown|txt|html|htm)$/i;

interface StoredGoogleDriveConfig extends GoogleDriveSettings {
  accessToken?: string;
  refreshToken?: string;
  tokenExpiresAt?: number;
}

const DEFAULT_CONFIG: StoredGoogleDriveConfig = {
  enabled: false,
  clientId: '',
  clientSecret: '',
  connected: false,
  syncFolderName: 'StudyReader',
  syncPdfs: true,
  autoSync: false,
};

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

function isSystemStandaloneShelf(set: Pick<StudySet, 'name' | 'description'>): boolean {
  const desc = (set.description || '').trim();
  const name = (set.name || '').trim();
  return (
    desc === '__standalone_pdf__' ||
    desc === '本地研学书架' ||
    desc === '首次启动自动创建的初始学习集' ||
    name === '单本 PDF' ||
    name === '默认学习集'
  );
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

function isLocalSyncReady(cfg: StoredGoogleDriveConfig): boolean {
  return Boolean(cfg.localSyncPath && cfg.localSyncPath.trim() && fs.existsSync(cfg.localSyncPath.trim()));
}

function readRawConfig(): StoredGoogleDriveConfig {
  try {
    if (!fs.existsSync(GDRIVE_CONFIG_FILE)) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(fs.readFileSync(GDRIVE_CONFIG_FILE, 'utf8')) as Partial<StoredGoogleDriveConfig>;
    const localSyncPath =
      typeof parsed.localSyncPath === 'string' ? parsed.localSyncPath.trim() : '';
    const merged: StoredGoogleDriveConfig = {
      ...DEFAULT_CONFIG,
      ...parsed,
      clientId: typeof parsed.clientId === 'string' ? parsed.clientId.trim() : '',
      clientSecret: typeof parsed.clientSecret === 'string' ? parsed.clientSecret.trim() : '',
      localSyncPath,
      syncFolderName:
        typeof parsed.syncFolderName === 'string' && parsed.syncFolderName.trim()
          ? parsed.syncFolderName.trim()
          : 'StudyReader',
      connected: Boolean(parsed.refreshToken || parsed.accessToken),
    };
    merged.connected = Boolean(merged.refreshToken || merged.accessToken || isLocalSyncReady(merged));
    return merged;
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

function writeRawConfig(cfg: StoredGoogleDriveConfig): void {
  fs.mkdirSync(path.dirname(GDRIVE_CONFIG_FILE), { recursive: true });
  fs.writeFileSync(GDRIVE_CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
}

function toPublicSettings(cfg: StoredGoogleDriveConfig): GoogleDriveSettings {
  const localReady = isLocalSyncReady(cfg);
  return {
    enabled: cfg.enabled || localReady,
    clientId: cfg.clientId,
    clientSecret: cfg.clientSecret,
    connected: Boolean(cfg.refreshToken || cfg.accessToken || localReady),
    ...(cfg.localSyncPath ? { localSyncPath: cfg.localSyncPath } : {}),
    ...(cfg.email ? { email: cfg.email } : localReady ? { email: `本地直连 · ${cfg.localSyncPath}` } : {}),
    ...(cfg.displayName ? { displayName: cfg.displayName } : localReady ? { displayName: '本地云盘直连' } : {}),
    syncFolderName: cfg.syncFolderName,
    syncPdfs: cfg.syncPdfs,
    autoSync: cfg.autoSync,
    ...(cfg.lastSyncedAt ? { lastSyncedAt: cfg.lastSyncedAt } : {}),
    ...(cfg.lastSyncSummary ? { lastSyncSummary: cfg.lastSyncSummary } : {}),
  };
}

export function loadGoogleDriveSettings(): GoogleDriveSettings {
  return toPublicSettings(readRawConfig());
}

export function saveGoogleDriveSettings(
  patch: Partial<GoogleDriveSettings>
): GoogleDriveSettings {
  const cur = readRawConfig();
  const next: StoredGoogleDriveConfig = {
    ...cur,
    ...(typeof patch.enabled === 'boolean' ? { enabled: patch.enabled } : {}),
    ...(typeof patch.clientId === 'string' ? { clientId: patch.clientId.trim() } : {}),
    ...(typeof patch.clientSecret === 'string' ? { clientSecret: patch.clientSecret.trim() } : {}),
    ...(typeof patch.localSyncPath === 'string'
      ? { localSyncPath: patch.localSyncPath.trim() }
      : {}),
    ...(typeof patch.syncFolderName === 'string' && patch.syncFolderName.trim()
      ? { syncFolderName: patch.syncFolderName.trim() }
      : {}),
    ...(typeof patch.syncPdfs === 'boolean' ? { syncPdfs: patch.syncPdfs } : {}),
    ...(typeof patch.autoSync === 'boolean' ? { autoSync: patch.autoSync } : {}),
  };
  writeRawConfig(next);
  return toPublicSettings(next);
}

export function disconnectGoogleDrive(): GoogleDriveSettings {
  const cur = readRawConfig();
  const next: StoredGoogleDriveConfig = {
    ...cur,
    connected: false,
    enabled: false,
    accessToken: undefined,
    refreshToken: undefined,
    tokenExpiresAt: undefined,
    email: undefined,
    displayName: undefined,
  };
  writeRawConfig(next);
  return toPublicSettings(next);
}

export function buildGoogleAuthUrl(redirectUri: string): string {
  const cfg = readRawConfig();
  if (!cfg.clientId) {
    throw new Error('请先填写 Google OAuth Client ID 并保存。');
  }
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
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
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

export async function exchangeGoogleAuthCode(
  code: string,
  redirectUri: string
): Promise<GoogleDriveSettings> {
  const cfg = readRawConfig();
  if (!cfg.clientId || !cfg.clientSecret) {
    throw new Error('缺少 Google Client ID 或 Client Secret。');
  }
  const body = new URLSearchParams({
    code,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok || typeof json.access_token !== 'string') {
    throw new Error(
      `Google 授权交换令牌失败：${String(json.error_description || json.error || res.status)}`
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
    const uRes = await fetch(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (uRes.ok) {
      const u = (await uRes.json()) as Record<string, unknown>;
      if (typeof u.email === 'string') email = u.email;
      if (typeof u.name === 'string') displayName = u.name;
    }
  } catch {
    // non-fatal
  }

  const next: StoredGoogleDriveConfig = {
    ...cfg,
    enabled: true,
    connected: true,
    accessToken,
    refreshToken,
    tokenExpiresAt: Date.now() + Math.max(60, expiresIn - 120) * 1000,
    email,
    displayName,
  };
  writeRawConfig(next);
  return toPublicSettings(next);
}

async function getValidAccessToken(): Promise<string> {
  const cfg = readRawConfig();
  if (!cfg.accessToken && !cfg.refreshToken) {
    throw new Error('尚未绑定 Google Drive，请先在设置中完成 Google 授权登录。');
  }
  if (cfg.accessToken && cfg.tokenExpiresAt && Date.now() < cfg.tokenExpiresAt) {
    return cfg.accessToken;
  }
  if (!cfg.refreshToken) {
    if (cfg.accessToken) return cfg.accessToken;
    throw new Error('Google 授权已过期，请在设置中重新授权登录。');
  }

  const body = new URLSearchParams({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    refresh_token: cfg.refreshToken,
    grant_type: 'refresh_token',
  });
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok || typeof json.access_token !== 'string') {
    throw new Error(
      `刷新 Google Drive 令牌失败：${String(json.error_description || json.error || res.status)}，请重新授权。`
    );
  }
  const expiresIn = typeof json.expires_in === 'number' ? json.expires_in : 3500;
  writeRawConfig({
    ...cfg,
    accessToken: json.access_token,
    tokenExpiresAt: Date.now() + Math.max(60, expiresIn - 120) * 1000,
    connected: true,
  });
  return json.access_token;
}

async function driveFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const token = await getValidAccessToken();
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    // Force refresh once
    const cfg = readRawConfig();
    writeRawConfig({ ...cfg, tokenExpiresAt: 0 });
    const fresh = await getValidAccessToken();
    headers.set('Authorization', `Bearer ${fresh}`);
    return fetch(url, { ...init, headers });
  }
  return res;
}

function escapeDriveQuery(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

// ---------------------------------------------------------------------------
// Browse & Search Google Drive
// ---------------------------------------------------------------------------

const LOCAL_ITEM_PREFIX = 'local:';

function encodeLocalRelId(relPath: string): string {
  return LOCAL_ITEM_PREFIX + Buffer.from(relPath, 'utf8').toString('base64url');
}

function decodeLocalRelId(id: string): string | null {
  if (!id.startsWith(LOCAL_ITEM_PREFIX)) return null;
  try {
    return Buffer.from(id.slice(LOCAL_ITEM_PREFIX.length), 'base64url').toString('utf8');
  } catch {
    return null;
  }
}

function resolveSafeLocalPath(rootDir: string, relPath: string): string {
  const base = path.resolve(rootDir);
  const target = path.resolve(base, relPath || '');
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error('非法的本地云盘路径。');
  }
  return target;
}

function hasOAuthToken(cfg: StoredGoogleDriveConfig): boolean {
  return Boolean(cfg.refreshToken || cfg.accessToken);
}

function mimeFromLocalFilename(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.epub')) return 'application/epub+zip';
  if (lower.endsWith('.docx'))
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'text/markdown';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'text/html';
  return 'text/plain';
}

function listLocalDriveItems(
  cfg: StoredGoogleDriveConfig,
  folderId = 'root',
  searchQuery = ''
): { folderId: string; folderName: string; items: GoogleDriveItem[] } {
  const rootDir = path.resolve(cfg.localSyncPath!.trim());
  const rel = folderId === 'root' ? '' : decodeLocalRelId(folderId) ?? '';
  const targetDir = resolveSafeLocalPath(rootDir, rel);
  if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
    return { folderId, folderName: path.basename(targetDir) || '我的云端硬盘', items: [] };
  }

  const q = searchQuery.trim().toLowerCase();
  const items: GoogleDriveItem[] = [];

  const pushEntry = (fullPath: string, name: string, isDir: boolean) => {
    const entryRel = path.relative(rootDir, fullPath).replace(/\\/g, '/');
    let stat: fs.Stats;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      return;
    }
    items.push({
      id: encodeLocalRelId(entryRel),
      name,
      mimeType: isDir ? DRIVE_FOLDER_MIME : mimeFromLocalFilename(name),
      isFolder: isDir,
      isGoogleDoc: false,
      size: isDir ? 0 : stat.size,
      modifiedTime: stat.mtime.toISOString(),
    });
  };

  if (q) {
    const walk = (dir: string, depth: number) => {
      if (depth > 5 || items.length >= 200) return;
      let entries: fs.Dirent[] = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        if (items.length >= 200) break;
        if (ent.name.startsWith('.')) continue;
        if (depth === 0 && ent.isDirectory() && ent.name === 'sets') continue;
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          if (ent.name.toLowerCase().includes(q)) pushEntry(full, ent.name, true);
          walk(full, depth + 1);
        } else if (SUPPORTED_EXT_RE.test(ent.name) && ent.name.toLowerCase().includes(q)) {
          pushEntry(full, ent.name, false);
        }
      }
    };
    walk(targetDir, 0);
  } else {
    const entries = fs.readdirSync(targetDir, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      if (!rel && ent.isDirectory() && ent.name === 'sets') continue;
      const full = path.join(targetDir, ent.name);
      if (ent.isDirectory()) {
        pushEntry(full, ent.name, true);
      } else if (SUPPORTED_EXT_RE.test(ent.name)) {
        pushEntry(full, ent.name, false);
      }
    }
  }

  items.sort((a, b) => {
    if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' });
  });

  return {
    folderId,
    folderName: !rel ? path.basename(rootDir) || '我的云端硬盘' : path.basename(targetDir),
    items,
  };
}

export async function listGoogleDriveItems(
  folderId = 'root',
  searchQuery = ''
): Promise<{ folderId: string; folderName: string; items: GoogleDriveItem[] }> {
  const cfg = readRawConfig();
  if (isLocalSyncReady(cfg) && (!hasOAuthToken(cfg) || folderId === 'root' || folderId.startsWith(LOCAL_ITEM_PREFIX))) {
    if (!hasOAuthToken(cfg) || folderId.startsWith(LOCAL_ITEM_PREFIX)) {
      return listLocalDriveItems(cfg, folderId, searchQuery);
    }
  }
  const qParts = ['trashed = false'];
  if (searchQuery.trim()) {
    qParts.push(`name contains '${escapeDriveQuery(searchQuery.trim())}'`);
  } else {
    qParts.push(`'${escapeDriveQuery(folderId || 'root')}' in parents`);
  }

  const params = new URLSearchParams({
    q: qParts.join(' and '),
    fields: 'files(id,name,mimeType,size,modifiedTime)',
    pageSize: '200',
    orderBy: 'folder,modifiedTime desc',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  const res = await driveFetch(`${DRIVE_API}/files?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`读取 Google Drive 目录失败（HTTP ${res.status}）`);
  }
  const json = (await res.json()) as { files?: Array<Record<string, unknown>> };
  const rawFiles = Array.isArray(json.files) ? json.files : [];

  const items: GoogleDriveItem[] = [];
  for (const f of rawFiles) {
    const id = String(f.id || '');
    const name = String(f.name || '');
    const mimeType = String(f.mimeType || '');
    if (!id || !name) continue;
    const isFolder = mimeType === DRIVE_FOLDER_MIME;
    const isGoogleDoc = mimeType === GOOGLE_DOC_MIME;
    if (!isFolder && !isGoogleDoc && !SUPPORTED_EXT_RE.test(name)) {
      continue;
    }
    items.push({
      id,
      name,
      mimeType,
      isFolder,
      isGoogleDoc,
      size: Number(f.size) || 0,
      modifiedTime: typeof f.modifiedTime === 'string' ? f.modifiedTime : undefined,
    });
  }

  let folderName = '我的云端硬盘';
  if (folderId && folderId !== 'root') {
    try {
      const metaRes = await driveFetch(
        `${DRIVE_API}/files/${encodeURIComponent(folderId)}?fields=name&supportsAllDrives=true`
      );
      if (metaRes.ok) {
        const meta = (await metaRes.json()) as { name?: string };
        if (meta.name) folderName = meta.name;
      }
    } catch {
      // ignore
    }
  }

  return { folderId, folderName, items };
}

async function downloadDriveFileBuffer(item: {
  id: string;
  name: string;
  mimeType: string;
  size?: string | number;
}): Promise<{ buffer: Buffer; filename: string }> {
  const isGoogleDoc = item.mimeType === GOOGLE_DOC_MIME;
  const url = isGoogleDoc
    ? `${DRIVE_API}/files/${encodeURIComponent(item.id)}/export?mimeType=${encodeURIComponent(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      )}`
    : `${DRIVE_API}/files/${encodeURIComponent(item.id)}?alt=media&acknowledgeAbuse=true&supportsAllDrives=true`;

  const res = await driveFetch(url);
  if (!res.ok) {
    throw new Error(`下载「${item.name}」失败（HTTP ${res.status}）`);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  const filename =
    isGoogleDoc && !/\.docx$/i.test(item.name) ? `${item.name}.docx` : item.name;
  const lowerName = filename.toLowerCase();
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (buffer.length === 0) {
    throw new Error(`下载到的「${filename}」为空文件，请检查权限或重试`);
  }
  if (/\.(pdf|epub|docx)$/i.test(lowerName) && (ct.includes('text/html') || ct.includes('application/json'))) {
    throw new Error(`Google Drive 返回了网页或错误提示而非「${filename}」`);
  }
  if (lowerName.endsWith('.pdf') && !buffer.subarray(0, 1024).includes(Buffer.from('%PDF-'))) {
    throw new Error(`「${filename}」不是有效的 PDF 文件，可能下载中断或无权限`);
  }
  const expectedSize = Number(item.size) || 0;
  if (!isGoogleDoc && expectedSize > 0 && buffer.length < expectedSize * 0.99) {
    throw new Error(`「${filename}」下载不完整，请重试`);
  }
  return { buffer, filename };
}

async function persistDownloadedDoc(
  setId: string,
  buffer: Buffer,
  originalName: string
): Promise<StudyDoc | null> {
  const format = detectDocFormat(originalName);
  const doc = addDoc(setId, {
    originalName,
    size: buffer.length,
    format,
    title: originalName.replace(SUPPORTED_EXT_RE, ''),
  });
  if (!doc) return null;

  const target = docFilePath(setId, doc);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, buffer);

  let finalDoc = doc;
  if (format === 'epub') {
    const gotCover = extractEpubCover(target, coverPath(setId, doc.id));
    try {
      const parsed = await parseDocumentToChapters(target, format, doc.title);
      const updated = updateDoc(setId, doc.id, {
        hasCover: gotCover,
        pageCount: parsed.chapters.length,
        ...(parsed.title ? { title: parsed.title } : {}),
      });
      if (updated) finalDoc = updated;
    } catch {
      if (gotCover) {
        const updated = updateDoc(setId, doc.id, { hasCover: true });
        if (updated) finalDoc = updated;
      }
    }
  } else if (format !== 'pdf') {
    try {
      const parsed = await parseDocumentToChapters(target, format, doc.title);
      const updated = updateDoc(setId, doc.id, { pageCount: parsed.chapters.length });
      if (updated) finalDoc = updated;
    } catch {
      // lazy parse on open
    }
  }
  return finalDoc;
}

export async function importSingleDriveFile(
  setId: string,
  fileId: string
): Promise<{ doc: StudyDoc; skipped: boolean }> {
  const set = getStudySet(setId);
  if (!set) throw new Error('目标学习集不存在。');

  const cfg = readRawConfig();
  if (fileId.startsWith(LOCAL_ITEM_PREFIX)) {
    if (!isLocalSyncReady(cfg)) {
      throw new Error('本地云盘目录当前不可用，请检查挂载盘是否已连接。');
    }
    const rel = decodeLocalRelId(fileId);
    if (rel === null) throw new Error('无效的本地云盘文件标识。');
    const rootDir = path.resolve(cfg.localSyncPath!.trim());
    const fullPath = resolveSafeLocalPath(rootDir, rel);
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      throw new Error('未找到对应的本地云盘文件。');
    }
    const filename = path.basename(fullPath);
    const stat = fs.statSync(fullPath);
    const normExpected = normalizeFilenameKey(filename);
    const dup = set.docs.find((d) => normalizeFilenameKey(d.filename) === normExpected);
    if (dup && (stat.size === 0 || dup.size === stat.size)) {
      return { doc: dup, skipped: true };
    }
    const buffer = fs.readFileSync(fullPath);
    const doc = await persistDownloadedDoc(setId, buffer, filename);
    if (!doc) throw new Error('保存文档失败。');
    return { doc, skipped: false };
  }

  const metaRes = await driveFetch(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size&supportsAllDrives=true`
  );
  if (!metaRes.ok) throw new Error(`无法获取云盘文件信息（HTTP ${metaRes.status}）`);
  const meta = (await metaRes.json()) as {
    id: string;
    name: string;
    mimeType: string;
    size?: string;
  };
  const expectedName =
    meta.mimeType === GOOGLE_DOC_MIME && !/\.docx$/i.test(meta.name)
      ? `${meta.name}.docx`
      : meta.name;
  const expectedSize = Number(meta.size) || 0;
  const normExpected = expectedName.normalize('NFC').trim().toLowerCase();
  const dup = set.docs.find((d) => d.filename.normalize('NFC').trim().toLowerCase() === normExpected);
  if (dup && (expectedSize === 0 || dup.size === expectedSize)) {
    return { doc: dup, skipped: true };
  }

  const { buffer, filename } = await downloadDriveFileBuffer({
    id: meta.id,
    name: meta.name,
    mimeType: meta.mimeType,
    size: meta.size,
  });
  const doc = await persistDownloadedDoc(setId, buffer, filename);
  if (!doc) throw new Error('保存文档失败。');
  return { doc, skipped: false };
}

async function collectDriveFolderItemsRecursive(
  folderId: string,
  depth = 0,
  acc: GoogleDriveItem[] = []
): Promise<GoogleDriveItem[]> {
  if (depth > 5 || acc.length >= 200) return acc;
  const { items } = await listGoogleDriveItems(folderId, '');
  const sorted = [...items].sort((a, b) =>
    a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' })
  );
  for (const item of sorted) {
    if (acc.length >= 200) break;
    if (item.isFolder) {
      await collectDriveFolderItemsRecursive(item.id, depth + 1, acc);
    } else {
      acc.push(item);
    }
  }
  return acc;
}

export async function importDriveFolder(options: {
  folderId: string;
  folderName?: string;
  targetSetId?: string;
  createNewSet?: boolean;
}): Promise<{ studySet: StudySet; added: StudyDoc[]; skipped: number; folderName: string }> {
  const { folderId } = options;
  const rootMeta = await listGoogleDriveItems(folderId, '');
  const folderName = options.folderName?.trim() || rootMeta.folderName || 'Google Drive 文件夹';
  const files = await collectDriveFolderItemsRecursive(folderId, 0, []);
  if (files.length === 0) {
    throw new Error('该云盘文件夹中没有找到受支持的文档（PDF/EPUB/DOCX/MD/TXT/HTML）。');
  }

  let targetSet: StudySet | null = null;
  if (options.createNewSet || !options.targetSetId) {
    targetSet = createStudySet(folderName, '从 Google Drive 导入');
  } else {
    targetSet = getStudySet(options.targetSetId) ?? null;
    if (!targetSet) throw new Error('目标学习集不存在。');
  }

  const existingKeys = new Set(
    targetSet.docs.map((d) => `${d.filename.toLowerCase()}|${d.size || 0}`)
  );
  const added: StudyDoc[] = [];
  let skipped = 0;

  for (const item of files) {
    const expectedName =
      item.isGoogleDoc && !/\.docx$/i.test(item.name) ? `${item.name}.docx` : item.name;
    const key = `${expectedName.toLowerCase()}|${item.size || 0}`;
    if (item.size > 0 && existingKeys.has(key)) {
      skipped += 1;
      continue;
    }
    try {
      let buffer: Buffer;
      let filename: string;
      if (item.id.startsWith(LOCAL_ITEM_PREFIX)) {
        const cfg = readRawConfig();
        if (!isLocalSyncReady(cfg)) continue;
        const rel = decodeLocalRelId(item.id);
        if (rel === null) continue;
        const fullPath = resolveSafeLocalPath(path.resolve(cfg.localSyncPath!.trim()), rel);
        if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) continue;
        buffer = fs.readFileSync(fullPath);
        filename = path.basename(fullPath);
      } else {
        const dl = await downloadDriveFileBuffer(item);
        buffer = dl.buffer;
        filename = dl.filename;
      }
      const exactKey = `${filename.toLowerCase()}|${buffer.length}`;
      if (existingKeys.has(exactKey)) {
        skipped += 1;
        continue;
      }
      const doc = await persistDownloadedDoc(targetSet.id, buffer, filename);
      if (doc) {
        existingKeys.add(exactKey);
        added.push(doc);
      }
    } catch {
      // continue importing remaining files
    }
  }

  const finalSet = getStudySet(targetSet.id) ?? targetSet;
  return { studySet: finalSet, added, skipped, folderName };
}

// ---------------------------------------------------------------------------
// Google Drive Full Bidirectional Sync (mirrors Jianguoyun WebDAV Sync)
// ---------------------------------------------------------------------------

async function findChildByName(
  parentId: string,
  name: string,
  mimeType?: string
): Promise<{ id: string; name: string } | null> {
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
}

async function ensureDriveFolder(parentId: string, name: string): Promise<string> {
  const existing = await findChildByName(parentId, name, DRIVE_FOLDER_MIME);
  if (existing) return existing.id;
  const res = await driveFetch(`${DRIVE_API}/files?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      mimeType: DRIVE_FOLDER_MIME,
      parents: [parentId],
    }),
  });
  if (!res.ok) throw new Error(`在 Google Drive 创建目录「${name}」失败（HTTP ${res.status}）`);
  const created = (await res.json()) as { id: string };
  return created.id;
}

async function driveGetJson<T>(parentId: string, filename: string): Promise<T | null> {
  const file = await findChildByName(parentId, filename);
  if (!file) return null;
  const res = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(file.id)}?alt=media`);
  if (!res.ok) return null;
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function drivePutBuffer(
  parentId: string,
  filename: string,
  buffer: Buffer,
  contentType: string
): Promise<string> {
  const existing = await findChildByName(parentId, filename);
  if (existing) {
    const res = await driveFetch(
      `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(existing.id)}?uploadType=media`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': contentType },
        body: new Uint8Array(buffer),
      }
    );
    if (!res.ok) throw new Error(`更新 Google Drive 文件「${filename}」失败（HTTP ${res.status}）`);
    return existing.id;
  }

  const boundary = `studyreader_${Date.now().toString(36)}`;
  const metaPart = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({
      name: filename,
      parents: [parentId],
    })}\r\n--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`,
    'utf8'
  );
  const endPart = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  const multipartBody = Buffer.concat([metaPart, buffer, endPart]);

  const res = await driveFetch(`${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body: new Uint8Array(multipartBody),
  });
  if (!res.ok) throw new Error(`上传 Google Drive 文件「${filename}」失败（HTTP ${res.status}）`);
  const created = (await res.json()) as { id?: string };
  return created.id ?? '';
}

async function driveCopyFile(
  srcFileId: string,
  destParentId: string,
  destFilename: string
): Promise<boolean> {
  const res = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(srcFileId)}/copy?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: destFilename, parents: [destParentId] }),
  });
  return res.ok;
}

async function listDriveChildFolders(
  parentId: string
): Promise<Array<{ id: string; name: string }>> {
  const params = new URLSearchParams({
    q: `'${escapeDriveQuery(parentId)}' in parents and mimeType = '${DRIVE_FOLDER_MIME}' and trashed = false`,
    fields: 'files(id,name)',
    pageSize: '200',
  });
  const res = await driveFetch(`${DRIVE_API}/files?${params.toString()}`);
  if (!res.ok) return [];
  const json = (await res.json()) as { files?: Array<{ id: string; name: string }> };
  return json.files ?? [];
}

async function listDriveChildFileNames(parentId: string): Promise<Set<string>> {
  const params = new URLSearchParams({
    q: `'${escapeDriveQuery(parentId)}' in parents and mimeType != '${DRIVE_FOLDER_MIME}' and trashed = false`,
    fields: 'files(name)',
    pageSize: '200',
  });
  const res = await driveFetch(`${DRIVE_API}/files?${params.toString()}`);
  if (!res.ok) return new Set<string>();
  const json = (await res.json()) as { files?: Array<{ name: string }> };
  return new Set((json.files ?? []).map((f) => normalizeFilenameKey(f.name)));
}

async function drivePutJson(parentId: string, filename: string, data: unknown): Promise<void> {
  await drivePutBuffer(
    parentId,
    filename,
    Buffer.from(JSON.stringify(data, null, 2), 'utf8'),
    'application/json'
  );
}

async function driveDownloadToFile(
  parentId: string,
  filename: string,
  localDest: string
): Promise<boolean> {
  const existing = await findChildByName(parentId, filename);
  if (!existing) return false;
  const res = await driveFetch(
    `${DRIVE_API}/files/${encodeURIComponent(existing.id)}?alt=media&acknowledgeAbuse=true&supportsAllDrives=true`
  );
  if (!res.ok) return false;
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length === 0) return false;
  if (filename.toLowerCase().endsWith('.pdf') && !buf.subarray(0, 1024).includes(Buffer.from('%PDF-'))) {
    return false;
  }
  fs.mkdirSync(path.dirname(localDest), { recursive: true });
  fs.writeFileSync(localDest, buf);
  return true;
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
    // Legacy records created before progressUpdatedAt existed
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

function readJsonFileSafe<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

function writeJsonFileSafe(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

/**
 * Zero-OAuth Desktop Sync against a mounted cloud drive folder (e.g. N:\我的云端硬盘\StudyReader).
 * Uses the exact same layout as Android Google Drive API v3 sync so PC <-> Tablet stay 100% in sync!
 */
async function runLocalFolderSync(cfg: StoredGoogleDriveConfig): Promise<SyncResult> {
  const rootDir = path.resolve(cfg.localSyncPath!.trim());
  if (!fs.existsSync(rootDir)) {
    fs.mkdirSync(rootDir, { recursive: true });
  }
  const setsRootDir = path.join(rootDir, 'sets');
  fs.mkdirSync(setsRootDir, { recursive: true });

  // Index existing readable StudySet folders at depth 1 & depth 2 under StudyReader/
  const readableLocalFolderByNorm = new Map<string, string>();
  try {
    const topEntries = fs.readdirSync(rootDir, { withFileTypes: true });
    for (const entry of topEntries) {
      if (!entry.isDirectory() || entry.name.toLowerCase() === 'sets') continue;
      const topPath = path.join(rootDir, entry.name);
      readableLocalFolderByNorm.set(normalizeFilenameKey(entry.name), topPath);
    }
    for (const entry of topEntries) {
      if (!entry.isDirectory() || entry.name.toLowerCase() === 'sets') continue;
      const topPath = path.join(rootDir, entry.name);
      try {
        for (const sub of fs.readdirSync(topPath, { withFileTypes: true })) {
          if (!sub.isDirectory()) continue;
          const normSub = normalizeFilenameKey(sub.name);
          if (!readableLocalFolderByNorm.has(normSub)) {
            readableLocalFolderByNorm.set(normSub, path.join(topPath, sub.name));
          }
        }
      } catch {
        // ignore unreadable subfolder
      }
    }
  } catch {
    // non-fatal
  }

  const resolveLocalReadableSetDir = (setName: string): string => {
    const safeName = sanitizeReadableFolderName(setName);
    const norm = normalizeFilenameKey(safeName);
    const existing = readableLocalFolderByNorm.get(norm);
    if (existing) {
      fs.mkdirSync(existing, { recursive: true });
      return existing;
    }
    const created = path.join(rootDir, safeName);
    fs.mkdirSync(created, { recursive: true });
    readableLocalFolderByNorm.set(norm, created);
    return created;
  };

  let uploadedFiles = 0;
  let downloadedFiles = 0;
  let totalExcerpts = 0;
  let totalFlashcards = 0;

  // 1. Tombstones
  const tombPath = path.join(rootDir, 'tombstones.json');
  const tombstones = mergeTombstones(loadTombstones(), readJsonFileSafe<SyncTombstones>(tombPath));
  saveTombstones(tombstones);
  writeJsonFileSafe(tombPath, tombstones);

  // 2. StudySets & reading progress
  const setsPath = path.join(rootDir, 'studysets.json');
  const localSets = listStudySets();
  const remoteSets = readJsonFileSafe<StudySet[]>(setsPath) ?? [];
  const { sets: mergedSets, updatedProgressDocs } = mergeStudySets(localSets, remoteSets, tombstones);
  for (const s of mergedSets) ensureSetDirs(s.id);
  saveStudySets(mergedSets);
  writeJsonFileSafe(setsPath, mergedSets);
  uploadedFiles += 1;

  // 3. Per-StudySet data & PDFs
  for (const set of mergedSets) {
    const setDirPath = path.join(setsRootDir, set.id);
    const cropsDirPath = path.join(setDirPath, 'crops');
    const inkDirPath = path.join(setDirPath, 'ink');
    const pdfsDirPath = path.join(setDirPath, 'pdfs');
    fs.mkdirSync(cropsDirPath, { recursive: true });
    fs.mkdirSync(inkDirPath, { recursive: true });
    if (cfg.syncPdfs) fs.mkdirSync(pdfsDirPath, { recursive: true });

    // Excerpts
    const exPath = path.join(setDirPath, 'excerpts.json');
    const localEx = listExcerpts(set.id);
    const remoteExRaw = readJsonFileSafe<unknown[]>(exPath);
    const remoteEx = Array.isArray(remoteExRaw)
      ? remoteExRaw.map((item) => normalizeExcerpt(item, set.id)).filter((e): e is Excerpt => Boolean(e))
      : [];
    const mergedEx = mergeByUpdatedAt(localEx, remoteEx);
    saveExcerpts(set.id, mergedEx);
    writeJsonFileSafe(exPath, mergedEx);
    uploadedFiles += 1;
    totalExcerpts += mergedEx.length;

    // Crops
    for (const ex of mergedEx) {
      if (!ex.cropUrl) continue;
      const localCrop = cropPath(set.id, ex.id);
      const remoteCrop = path.join(cropsDirPath, `${ex.id}.png`);
      if (fs.existsSync(localCrop) && !fs.existsSync(remoteCrop)) {
        fs.copyFileSync(localCrop, remoteCrop);
        uploadedFiles += 1;
      } else if (!fs.existsSync(localCrop) && fs.existsSync(remoteCrop)) {
        fs.mkdirSync(path.dirname(localCrop), { recursive: true });
        fs.copyFileSync(remoteCrop, localCrop);
        downloadedFiles += 1;
      }
    }

    // Flashcards
    const cardsPath = path.join(setDirPath, 'flashcards.json');
    const localCards = listFlashcards(set.id);
    const remoteCardsRaw = readJsonFileSafe<unknown[]>(cardsPath);
    const remoteCards = Array.isArray(remoteCardsRaw)
      ? remoteCardsRaw.map((item) => normalizeFlashcard(item, set.id)).filter((c): c is Flashcard => Boolean(c))
      : [];
    const mergedCards = mergeByUpdatedAt(localCards, remoteCards);
    saveFlashcards(set.id, mergedCards);
    writeJsonFileSafe(cardsPath, mergedCards);
    uploadedFiles += 1;
    totalFlashcards += mergedCards.length;

    // Markdown notes
    const notesPath = path.join(setDirPath, 'markdown-notes.json');
    const localNotes = listMarkdownNotes(set.id);
    const remoteNotes = readJsonFileSafe<MarkdownNotesMap>(notesPath) ?? {};
    const mergedNotes: MarkdownNotesMap = { ...localNotes };
    for (const [k, rn] of Object.entries(remoteNotes)) {
      if (!rn || typeof rn.content !== 'string') continue;
      const ln = mergedNotes[k];
      if (!ln || (rn.updatedAt ?? 0) > (ln.updatedAt ?? 0)) {
        mergedNotes[k] = { scopeKey: k, content: rn.content, updatedAt: rn.updatedAt ?? Date.now() };
      }
    }
    if (Object.keys(mergedNotes).length > 0) {
      saveMarkdownNotes(set.id, mergedNotes);
      writeJsonFileSafe(notesPath, mergedNotes);
      uploadedFiles += 1;
    }

    // Prepare readable StudyReader/<StudySetName>/ folder mirror for non-system study sets
    let readableSetDir: string | null = null;
    let existingReadableFiles: Set<string> | null = null;
    if (cfg.syncPdfs && !isSystemStandaloneShelf(set)) {
      try {
        readableSetDir = resolveLocalReadableSetDir(set.name);
        existingReadableFiles = new Set<string>();
        for (const entry of fs.readdirSync(readableSetDir, { withFileTypes: true })) {
          if (!entry.isFile()) continue;
          try {
            if (fs.statSync(path.join(readableSetDir, entry.name)).size > 0) {
              existingReadableFiles.add(normalizeFilenameKey(entry.name));
            }
          } catch {
            // ignore
          }
        }
      } catch {
        readableSetDir = null;
      }
    }

    // Ink & PDFs/Docs
    for (const doc of set.docs) {
      const rInkPath = path.join(inkDirPath, `${doc.id}.json`);
      const mergedInk = mergeInk(getInk(set.id, doc.id), readJsonFileSafe<DocumentInkData>(rInkPath) ?? {});
      if (Object.keys(mergedInk).length > 0) {
        saveInk(set.id, doc.id, mergedInk);
        writeJsonFileSafe(rInkPath, mergedInk);
        uploadedFiles += 1;
      }

      if (cfg.syncPdfs) {
        const fmt = doc.format ?? detectDocFormat(doc.filename);
        const fname = `${doc.id}${formatExt(fmt)}`;
        const localFile = docFilePath(set.id, doc);
        const remoteFile = path.join(pdfsDirPath, fname);
        if (fs.existsSync(localFile) && !fs.existsSync(remoteFile)) {
          fs.copyFileSync(localFile, remoteFile);
          uploadedFiles += 1;
        } else if (!fs.existsSync(localFile) && fs.existsSync(remoteFile)) {
          const stat = fs.statSync(remoteFile);
          if (stat.size > 0) {
            fs.mkdirSync(path.dirname(localFile), { recursive: true });
            fs.copyFileSync(remoteFile, localFile);
            downloadedFiles += 1;
          }
        }

        // Mirror human-readable PDF into StudyReader/<StudySetName>/<OriginalFilename>.pdf
        if (readableSetDir && existingReadableFiles) {
          try {
            const readableName = sanitizeReadableFilename(doc.filename, doc.title, fmt);
            const readableNorm = normalizeFilenameKey(readableName);
            if (!existingReadableFiles.has(readableNorm)) {
              const src =
                fs.existsSync(localFile) && fs.statSync(localFile).size > 0
                  ? localFile
                  : fs.existsSync(remoteFile) && fs.statSync(remoteFile).size > 0
                    ? remoteFile
                    : null;
              if (src) {
                fs.copyFileSync(src, path.join(readableSetDir, readableName));
                existingReadableFiles.add(readableNorm);
                uploadedFiles += 1;
              }
            }
          } catch {
            // non-fatal
          }
        }
      }
    }
  }

  // 4. Lookup History & Pomodoro
  try {
    const lkPath = path.join(rootDir, 'lookup-history.json');
    const localLookups = listLookupHistory();
    const remoteLookups = readJsonFileSafe<LookupHistoryEntry[]>(lkPath) ?? [];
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
      saveLookupHistory(mergedLookups);
      writeJsonFileSafe(lkPath, mergedLookups);
      uploadedFiles += 1;
    }
  } catch {
    // non-fatal
  }

  try {
    const pomPath = path.join(rootDir, 'pomodoro.json');
    const localPom = loadPomodoroData();
    const remotePom = readJsonFileSafe<PomodoroData>(pomPath);
    if (remotePom && Array.isArray(remotePom.sessions)) {
      const byId = new Map(localPom.sessions.map((s) => [s.id, s]));
      for (const s of remotePom.sessions) {
        if (s?.id && !byId.has(s.id)) byId.set(s.id, s);
      }
      const mergedPom: PomodoroData = {
        settings: localPom.settings,
        sessions: Array.from(byId.values()).sort((a, b) => b.completedAt - a.completedAt),
      };
      savePomodoroData(mergedPom);
      writeJsonFileSafe(pomPath, mergedPom);
      uploadedFiles += 1;
    } else if (localPom.sessions.length > 0) {
      writeJsonFileSafe(pomPath, localPom);
      uploadedFiles += 1;
    }
  } catch {
    // non-fatal
  }

  // 5. Long-Term Memory, Reading Methods, Study Plans & AI系统学习知识库 Markdown Mirror
  try {
    const localCompanion = loadLocalStudyCompanion();
    const memPath = path.join(rootDir, 'long-term-memory.json');
    const methPath = path.join(rootDir, 'reading-methods.json');
    const planPath = path.join(rootDir, 'study-plans.json');
    const aiHomePath = path.join(rootDir, 'ai-home-state.json');

    const remoteMem = readJsonFileSafe<StudyCompanionMemory>(memPath);
    const remoteMeth = readJsonFileSafe<{
      methods: StudyCompanionMethod[];
      bindings: StudyCompanionBindings;
      updatedAt?: number;
    }>(methPath);
    const remotePlans = readJsonFileSafe<StudyCompanionPlanItem[]>(planPath);
    const remoteAiHome = readJsonFileSafe<AiHomeState>(aiHomePath) ?? undefined;

    const remoteCompanion: StudyCompanionData = {
      memory: remoteMem ?? EMPTY_STUDY_COMPANION.memory,
      readingMethods: remoteMeth ?? EMPTY_STUDY_COMPANION.readingMethods,
      studyPlans: Array.isArray(remotePlans) ? remotePlans : [],
      aiHome: remoteAiHome,
    };

    const mergedCompanion = mergeStudyCompanion(localCompanion, remoteCompanion);

    // Auto-import any newly added .md files from AI系统学习知识库/阅读与出题方法库/
    const kbRoot = path.join(path.dirname(rootDir), 'AI系统学习知识库');
    const kbMethodsDir = path.join(kbRoot, '阅读与出题方法库');
    if (fs.existsSync(kbMethodsDir)) {
      const existingNames = new Set(mergedCompanion.readingMethods.methods.map((m) => m.name.trim()));
      for (const fname of fs.readdirSync(kbMethodsDir)) {
        if (!/\.(md|markdown)$/i.test(fname)) continue;
        const baseName = fname.replace(/\.(md|markdown)$/i, '').replace(/^\d+_/, '').trim();
        if (!baseName || existingNames.has(baseName)) continue;
        try {
          const content = fs.readFileSync(path.join(kbMethodsDir, fname), 'utf-8').trim();
          if (!content) continue;
          const now = Date.now();
          mergedCompanion.readingMethods.methods.push({
            id: `kb_${fname.replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, '_')}`,
            name: baseName,
            content,
            createdAt: now,
            updatedAt: now,
          });
          existingNames.add(baseName);
          downloadedFiles += 1;
        } catch {
          // ignore unreadable file
        }
      }
    }

    saveLocalStudyCompanion(mergedCompanion);
    writeJsonFileSafe(memPath, mergedCompanion.memory);
    writeJsonFileSafe(methPath, mergedCompanion.readingMethods);
    writeJsonFileSafe(planPath, mergedCompanion.studyPlans);
    if (mergedCompanion.aiHome) writeJsonFileSafe(aiHomePath, mergedCompanion.aiHome);
    uploadedFiles += 3;

    // Mirror human-readable Markdown archive into Google Drive root AI系统学习知识库/记忆与进度镜像/
    if (fs.existsSync(kbRoot)) {
      const mirrorDir = path.join(kbRoot, '记忆与进度镜像');
      if (!fs.existsSync(mirrorDir)) fs.mkdirSync(mirrorDir, { recursive: true });
      const md = renderCompanionMirrorMarkdown({
        studySets: mergedSets,
        companion: mergedCompanion,
        excerptsCount: totalExcerpts,
        flashcardsCount: totalFlashcards,
        pomodoro: loadPomodoroData(),
      });
      fs.writeFileSync(path.join(mirrorDir, 'philosophique_长期记忆与进度档案.md'), md, 'utf-8');
      uploadedFiles += 1;
    }
  } catch {
    // non-fatal
  }

  const syncedAt = Date.now();
  const summary = `本地云盘同步完成：${mergedSets.length} 个学习集 · ${totalExcerpts} 条摘录 · ${totalFlashcards} 张闪卡 · 同步 ${uploadedFiles} 写入 / ${downloadedFiles} 拉取`;
  writeRawConfig({
    ...readRawConfig(),
    enabled: true,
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
}

export async function runGoogleDriveSync(): Promise<SyncResult> {
  const cfg = readRawConfig();
  if (isLocalSyncReady(cfg)) {
    return runLocalFolderSync(cfg);
  }
  if (!cfg.connected && !cfg.refreshToken && !cfg.accessToken) {
    throw new Error('尚未绑定 Google Drive，请在设置中填写本地云盘目录（推荐）或完成授权登录。');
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
        // fall through
      }
    }
    const createdId = await ensureDriveFolder(rootFolderId, safeName);
    readableTopFolderByNorm.set(norm, createdId);
    readableTopFolderIds.add(createdId);
    return createdId;
  };

  // 1. Merge deletion tombstones FIRST so deleted Study Sets / Docs are NEVER resurrected!
  const remoteTombstones = await driveGetJson<SyncTombstones>(rootFolderId, 'tombstones.json');
  const tombstones = mergeTombstones(loadTombstones(), remoteTombstones);
  saveTombstones(tombstones);
  await drivePutJson(rootFolderId, 'tombstones.json', tombstones);

  // 2. Merge StudySets & reading progress
  const localSets = listStudySets();
  const remoteSets = (await driveGetJson<StudySet[]>(rootFolderId, 'studysets.json')) ?? [];
  const { sets: mergedSets, updatedProgressDocs } = mergeStudySets(
    localSets,
    remoteSets,
    tombstones
  );
  for (const s of mergedSets) ensureSetDirs(s.id);
  saveStudySets(mergedSets);
  await drivePutJson(rootFolderId, 'studysets.json', mergedSets);
  uploadedFiles += 1;

  // 2. Sync each StudySet
  for (const set of mergedSets) {
    const setFolderId = await ensureDriveFolder(setsRootId, set.id);
    const cropsFolderId = await ensureDriveFolder(setFolderId, 'crops');
    const inkFolderId = await ensureDriveFolder(setFolderId, 'ink');
    const pdfsFolderId = cfg.syncPdfs ? await ensureDriveFolder(setFolderId, 'pdfs') : null;

    // 2a. Excerpts
    const localEx = listExcerpts(set.id);
    const remoteExRaw = await driveGetJson<unknown[]>(setFolderId, 'excerpts.json');
    const remoteEx = Array.isArray(remoteExRaw)
      ? remoteExRaw
          .map((item) => normalizeExcerpt(item, set.id))
          .filter((e): e is Excerpt => Boolean(e))
      : [];
    const mergedEx = mergeByUpdatedAt(localEx, remoteEx);
    saveExcerpts(set.id, mergedEx);
    await drivePutJson(setFolderId, 'excerpts.json', mergedEx);
    uploadedFiles += 1;
    totalExcerpts += mergedEx.length;

    // 2b. Crops
    for (const ex of mergedEx) {
      if (!ex.cropUrl) continue;
      const localCrop = cropPath(set.id, ex.id);
      const fname = `${ex.id}.png`;
      if (fs.existsSync(localCrop)) {
        const exists = await findChildByName(cropsFolderId, fname);
        if (!exists) {
          await drivePutBuffer(cropsFolderId, fname, fs.readFileSync(localCrop), 'image/png');
          uploadedFiles += 1;
        }
      } else {
        const ok = await driveDownloadToFile(cropsFolderId, fname, localCrop);
        if (ok) downloadedFiles += 1;
      }
    }

    // 2c. Flashcards
    const localCards = listFlashcards(set.id);
    const remoteCardsRaw = await driveGetJson<unknown[]>(setFolderId, 'flashcards.json');
    const remoteCards = Array.isArray(remoteCardsRaw)
      ? remoteCardsRaw
          .map((item) => normalizeFlashcard(item, set.id))
          .filter((c): c is Flashcard => Boolean(c))
      : [];
    const mergedCards = mergeByUpdatedAt(localCards, remoteCards);
    saveFlashcards(set.id, mergedCards);
    await drivePutJson(setFolderId, 'flashcards.json', mergedCards);
    uploadedFiles += 1;
    totalFlashcards += mergedCards.length;

    // 2d. Markdown Notes
    const localNotes = listMarkdownNotes(set.id);
    const remoteNotes = (await driveGetJson<MarkdownNotesMap>(setFolderId, 'markdown-notes.json')) ?? {};
    const mergedNotes: MarkdownNotesMap = { ...localNotes };
    for (const [k, rn] of Object.entries(remoteNotes)) {
      if (!rn || typeof rn.content !== 'string') continue;
      const ln = mergedNotes[k];
      if (!ln || (rn.updatedAt ?? 0) > (ln.updatedAt ?? 0)) {
        mergedNotes[k] = { scopeKey: k, content: rn.content, updatedAt: rn.updatedAt ?? Date.now() };
      }
    }
    if (Object.keys(mergedNotes).length > 0) {
      saveMarkdownNotes(set.id, mergedNotes);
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

    // 2e. Ink & Docs
    for (const doc of set.docs) {
      const localInk = getInk(set.id, doc.id);
      const remoteInk = (await driveGetJson<DocumentInkData>(inkFolderId, `${doc.id}.json`)) ?? {};
      const mergedInk = mergeInk(localInk, remoteInk);
      if (Object.keys(mergedInk).length > 0) {
        saveInk(set.id, doc.id, mergedInk);
        await drivePutJson(inkFolderId, `${doc.id}.json`, mergedInk);
        uploadedFiles += 1;
      }

      if (cfg.syncPdfs && pdfsFolderId) {
        const fmt = doc.format ?? detectDocFormat(doc.filename);
        const ext = formatExt(fmt);
        const fname = `${doc.id}${ext}`;
        const localFile = docFilePath(set.id, doc);
        let canonicalDriveFileId: string | null = null;
        if (fs.existsSync(localFile)) {
          const exists = await findChildByName(pdfsFolderId, fname);
          if (exists) {
            canonicalDriveFileId = exists.id;
          } else {
            canonicalDriveFileId = await drivePutBuffer(
              pdfsFolderId,
              fname,
              fs.readFileSync(localFile),
              'application/octet-stream'
            );
            uploadedFiles += 1;
          }
        } else {
          const exists = await findChildByName(pdfsFolderId, fname);
          if (exists) canonicalDriveFileId = exists.id;
          const ok = await driveDownloadToFile(pdfsFolderId, fname, localFile);
          if (ok) downloadedFiles += 1;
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
              if (!mirrored && fs.existsSync(localFile)) {
                await drivePutBuffer(
                  readableFolderId,
                  readableName,
                  fs.readFileSync(localFile),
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
            // non-fatal
          }
        }
      }
    }
  }

  // 3. Lookup History & Pomodoro
  try {
    const localLookups = listLookupHistory();
    const remoteLookups = (await driveGetJson<LookupHistoryEntry[]>(rootFolderId, 'lookup-history.json')) ?? [];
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
      saveLookupHistory(mergedLookups);
      await drivePutJson(rootFolderId, 'lookup-history.json', mergedLookups);
      uploadedFiles += 1;
    }
  } catch {
    // non-fatal
  }

  try {
    const localPom = loadPomodoroData();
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
      savePomodoroData(mergedPom);
      await drivePutJson(rootFolderId, 'pomodoro.json', mergedPom);
      uploadedFiles += 1;
    } else if (localPom.sessions.length > 0) {
      await drivePutJson(rootFolderId, 'pomodoro.json', localPom);
      uploadedFiles += 1;
    }
  } catch {
    // non-fatal
  }

  // 4. Long-Term Memory, Reading Methods, Study Plans & AI系统学习知识库 Mirror
  try {
    const localCompanion = loadLocalStudyCompanion();
    const remoteMem = await driveGetJson<StudyCompanionMemory>(rootFolderId, 'long-term-memory.json');
    const remoteMeth = await driveGetJson<{
      methods: StudyCompanionMethod[];
      bindings: StudyCompanionBindings;
      updatedAt?: number;
    }>(rootFolderId, 'reading-methods.json');
    const remotePlans = await driveGetJson<StudyCompanionPlanItem[]>(rootFolderId, 'study-plans.json');
    const remoteAiHome = (await driveGetJson<AiHomeState>(rootFolderId, 'ai-home-state.json')) ?? undefined;

    const mergedCompanion = mergeStudyCompanion(localCompanion, {
      memory: remoteMem ?? EMPTY_STUDY_COMPANION.memory,
      readingMethods: remoteMeth ?? EMPTY_STUDY_COMPANION.readingMethods,
      studyPlans: Array.isArray(remotePlans) ? remotePlans : [],
      aiHome: remoteAiHome,
    });
    saveLocalStudyCompanion(mergedCompanion);
    await drivePutJson(rootFolderId, 'long-term-memory.json', mergedCompanion.memory);
    await drivePutJson(rootFolderId, 'reading-methods.json', mergedCompanion.readingMethods);
    await drivePutJson(rootFolderId, 'study-plans.json', mergedCompanion.studyPlans);
    if (mergedCompanion.aiHome) await drivePutJson(rootFolderId, 'ai-home-state.json', mergedCompanion.aiHome);
    uploadedFiles += 3;

    // Upload Markdown mirror to AI系统学习知识库/记忆与进度镜像/ on Google Drive root
    const kbFolderId = await ensureDriveFolder('root', 'AI系统学习知识库');
    const mirrorFolderId = await ensureDriveFolder(kbFolderId, '记忆与进度镜像');
    const md = renderCompanionMirrorMarkdown({
      studySets: mergedSets,
      companion: mergedCompanion,
      excerptsCount: totalExcerpts,
      flashcardsCount: totalFlashcards,
      pomodoro: loadPomodoroData(),
    });
    const existingMd = await findChildByName(mirrorFolderId, 'philosophique_长期记忆与进度档案.md');
    const mdBuf = Buffer.from(md, 'utf-8');
    if (existingMd) {
      await driveFetch(`${DRIVE_UPLOAD_API}/files/${encodeURIComponent(existingMd.id)}?uploadType=media`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'text/markdown; charset=UTF-8' },
        body: mdBuf,
      });
    } else {
      await drivePutBuffer(mirrorFolderId, 'philosophique_长期记忆与进度档案.md', mdBuf, 'text/markdown; charset=UTF-8');
    }
    uploadedFiles += 1;
  } catch {
    // non-fatal
  }

  const syncedAt = Date.now();
  const summary = `Google Drive 同步完成：${mergedSets.length} 个学习集 · ${totalExcerpts} 条摘录 · ${totalFlashcards} 张闪卡 · 上传 ${uploadedFiles} / 下载 ${downloadedFiles}`;
  writeRawConfig({
    ...readRawConfig(),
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
}
