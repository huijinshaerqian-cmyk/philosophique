import fs from 'fs';
import path from 'path';
import type {
  DocumentInkData,
  Excerpt,
  Flashcard,
  InkStroke,
  LookupHistoryEntry,
  MarkdownNotesMap,
  PomodoroData,
  StudyDoc,
  StudySet,
  SyncResult,
  WebDavSyncSettings,
} from '../shared/types';
import {
  DATA_DIR,
  cropPath,
  detectDocFormat,
  docFilePath,
  formatExt,
  getInk,
  listExcerpts,
  listFlashcards,
  listLookupHistory,
  listMarkdownNotes,
  listStudySets,
  loadPomodoroData,
  normalizeExcerpt,
  normalizeFlashcard,
  saveExcerpts,
  saveFlashcards,
  saveInk,
  saveLookupHistory,
  saveMarkdownNotes,
  savePomodoroData,
  saveStudySets,
} from './storage';

const SYNC_SETTINGS_FILE = path.join(DATA_DIR, 'sync.json');

export const DEFAULT_SYNC_SETTINGS: WebDavSyncSettings = {
  enabled: false,
  url: 'https://dav.jianguoyun.com/dav/',
  username: '',
  password: '',
  remotePath: '/StudyReader',
  syncPdfs: true,
  autoSync: true,
};

export function loadSyncSettings(): WebDavSyncSettings {
  try {
    if (!fs.existsSync(SYNC_SETTINGS_FILE)) return { ...DEFAULT_SYNC_SETTINGS };
    const raw = JSON.parse(fs.readFileSync(SYNC_SETTINGS_FILE, 'utf8')) as Partial<WebDavSyncSettings>;
    return {
      ...DEFAULT_SYNC_SETTINGS,
      ...raw,
      url: (raw.url || DEFAULT_SYNC_SETTINGS.url).trim(),
      remotePath: normalizeRemotePath(raw.remotePath || DEFAULT_SYNC_SETTINGS.remotePath),
    };
  } catch {
    return { ...DEFAULT_SYNC_SETTINGS };
  }
}

export function saveSyncSettings(patch: Partial<WebDavSyncSettings>): WebDavSyncSettings {
  const merged: WebDavSyncSettings = {
    ...loadSyncSettings(),
    ...patch,
  };
  merged.url = (merged.url || DEFAULT_SYNC_SETTINGS.url).trim();
  merged.remotePath = normalizeRemotePath(merged.remotePath || DEFAULT_SYNC_SETTINGS.remotePath);
  fs.mkdirSync(path.dirname(SYNC_SETTINGS_FILE), { recursive: true });
  fs.writeFileSync(SYNC_SETTINGS_FILE, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

function normalizeRemotePath(p: string): string {
  const clean = (p || '/StudyReader').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  return `/${clean || 'StudyReader'}`;
}

function buildAuthHeader(cfg: WebDavSyncSettings): string {
  const token = Buffer.from(`${cfg.username}:${cfg.password}`, 'utf8').toString('base64');
  return `Basic ${token}`;
}

function davUrl(cfg: WebDavSyncSettings, ...segments: string[]): string {
  const base = cfg.url.replace(/\/+$/, '');
  const root = normalizeRemotePath(cfg.remotePath).replace(/^\/+/, '');
  const parts = [root, ...segments.flatMap((s) => s.split('/'))]
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg));
  return `${base}/${parts.join('/')}`;
}

async function davRequest(
  cfg: WebDavSyncSettings,
  method: string,
  relSegments: string[],
  opts: { body?: BodyInit; headers?: Record<string, string> } = {}
): Promise<Response> {
  const url = davUrl(cfg, ...relSegments);
  const headers: Record<string, string> = {
    Authorization: buildAuthHeader(cfg),
    ...(opts.headers ?? {}),
  };
  return fetch(url, {
    method,
    headers,
    body: opts.body,
  });
}

async function ensureRemoteDir(cfg: WebDavSyncSettings, relSegments: string[]): Promise<void> {
  const cur: string[] = [];
  // Ensure root folder first
  const rootRes = await davRequest(cfg, 'MKCOL', []);
  if (rootRes.status === 401 || rootRes.status === 403) {
    throw new Error('坚果云认证失败（HTTP ' + rootRes.status + '）：请确认使用的是「第三方应用密码」而非登录密码。');
  }
  for (const seg of relSegments) {
    if (!seg) continue;
    cur.push(seg);
    const res = await davRequest(cfg, 'MKCOL', cur);
    // 201 Created, 405 Already Exists, 301/200 OK are all fine
    if (![200, 201, 204, 301, 405, 409].includes(res.status)) {
      if (res.status === 401 || res.status === 403) {
        throw new Error(`坚果云权限不足（HTTP ${res.status}），请检查账号与应用密码。`);
      }
    }
  }
}

async function davGetJson<T>(cfg: WebDavSyncSettings, relSegments: string[]): Promise<T | null> {
  const res = await davRequest(cfg, 'GET', relSegments);
  if (res.status === 404) return null;
  if (res.status === 401 || res.status === 403) {
    throw new Error(`坚果云认证失败（HTTP ${res.status}），请检查应用密码。`);
  }
  if (!res.ok) {
    throw new Error(`拉取远端文件失败（HTTP ${res.status}）：${relSegments.join('/')}`);
  }
  const text = await res.text();
  if (!text.trim()) return null;
  return JSON.parse(text) as T;
}

async function davPutJson(cfg: WebDavSyncSettings, relSegments: string[], data: unknown): Promise<void> {
  const body = JSON.stringify(data, null, 2);
  const res = await davRequest(cfg, 'PUT', relSegments, {
    body,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
  if (!res.ok) {
    throw new Error(`上传远端文件失败（HTTP ${res.status}）：${relSegments.join('/')}`);
  }
}

async function davExists(cfg: WebDavSyncSettings, relSegments: string[]): Promise<boolean> {
  const res = await davRequest(cfg, 'PROPFIND', relSegments, {
    headers: { Depth: '0' },
  });
  return res.status === 200 || res.status === 207;
}

async function davUploadFile(
  cfg: WebDavSyncSettings,
  relSegments: string[],
  localFile: string,
  contentType: string
): Promise<void> {
  const buf = fs.readFileSync(localFile);
  const res = await davRequest(cfg, 'PUT', relSegments, {
    body: buf,
    headers: { 'Content-Type': contentType },
  });
  if (!res.ok) {
    throw new Error(`上传文件失败（HTTP ${res.status}）：${relSegments.join('/')}`);
  }
}

async function davDownloadFile(
  cfg: WebDavSyncSettings,
  relSegments: string[],
  localFile: string
): Promise<boolean> {
  const res = await davRequest(cfg, 'GET', relSegments);
  if (res.status === 404) return false;
  if (!res.ok) {
    throw new Error(`下载文件失败（HTTP ${res.status}）：${relSegments.join('/')}`);
  }
  const ab = await res.arrayBuffer();
  fs.mkdirSync(path.dirname(localFile), { recursive: true });
  fs.writeFileSync(localFile, Buffer.from(ab));
  return true;
}

// ---------------------------------------------------------------------------
// Merge helpers (Conflict-free Last-Write-Wins + Union)
// ---------------------------------------------------------------------------

function mergeDocs(localDocs: StudyDoc[], remoteDocs: StudyDoc[]): { docs: StudyDoc[]; progressUpdated: number } {
  const map = new Map<string, StudyDoc>();
  const idByNormName = new Map<string, string>();
  const normName = (n: string) => (n || '').normalize('NFC').trim().toLowerCase();
  let progressUpdated = 0;

  for (const d of localDocs) {
    map.set(d.id, { ...d });
    idByNormName.set(normName(d.filename), d.id);
  }

  for (const r of remoteDocs) {
    let l = map.get(r.id);
    if (!l) {
      const matchId = idByNormName.get(normName(r.filename));
      if (matchId) l = map.get(matchId);
    }
    if (!l) {
      map.set(r.id, { ...r });
      idByNormName.set(normName(r.filename), r.id);
      if (r.lastPage && r.lastPage > 1) progressUpdated += 1;
      continue;
    }
    const merged: StudyDoc = {
      ...l,
      title: l.title || r.title,
      filename: l.filename || r.filename,
      size: Math.max(l.size || 0, r.size || 0),
      pageCount: l.pageCount || r.pageCount,
      addedAt: Math.min(l.addedAt || Date.now(), r.addedAt || Date.now()),
    };

    const lRead = l.lastReadAt ?? 0;
    const rRead = r.lastReadAt ?? 0;
    const lProgAt = l.progressUpdatedAt ?? 0;
    const rProgAt = r.progressUpdatedAt ?? 0;

    let remoteNewer: boolean;
    if (lProgAt > 0 || rProgAt > 0) {
      if (rProgAt !== lProgAt) {
        remoteNewer = rProgAt > lProgAt;
      } else {
        remoteNewer =
          (r.lastPage ?? 1) > (l.lastPage ?? 1) ||
          ((r.lastPage ?? 1) === (l.lastPage ?? 1) &&
            (r.lastScrollFraction ?? 0) > (l.lastScrollFraction ?? 0));
      }
    } else {
      remoteNewer = rRead > lRead || (rRead === lRead && (r.lastPage ?? 1) > (l.lastPage ?? 1));
    }

    if (remoteNewer) {
      merged.lastPage = r.lastPage;
      merged.lastScrollFraction = r.lastScrollFraction;
      if (r.lastPage !== l.lastPage || r.lastScrollFraction !== l.lastScrollFraction) {
        progressUpdated += 1;
      }
    } else {
      merged.lastPage = l.lastPage ?? r.lastPage;
      merged.lastScrollFraction = l.lastScrollFraction ?? r.lastScrollFraction;
    }
    merged.lastReadAt = Math.max(lRead, rRead) || undefined;
    const mergedProgAt = Math.max(lProgAt, rProgAt);
    if (mergedProgAt > 0) merged.progressUpdatedAt = mergedProgAt;
    const mergedReadSec = Math.max(l.readSeconds ?? 0, r.readSeconds ?? 0);
    if (mergedReadSec > 0) merged.readSeconds = mergedReadSec;
    map.set(l.id, merged);
  }

  return {
    docs: Array.from(map.values()).sort((a, b) => a.addedAt - b.addedAt),
    progressUpdated,
  };
}

function mergeStudySets(
  localSets: StudySet[],
  remoteSets: StudySet[]
): { sets: StudySet[]; progressUpdated: number } {
  const map = new Map<string, StudySet>();
  let totalProgressUpdated = 0;

  for (const s of localSets) map.set(s.id, { ...s, docs: [...s.docs] });

  for (const r of remoteSets) {
    const l = map.get(r.id);
    if (!l) {
      map.set(r.id, { ...r, docs: [...r.docs] });
      totalProgressUpdated += r.docs.filter((d) => (d.lastPage ?? 1) > 1).length;
      continue;
    }
    const { docs, progressUpdated } = mergeDocs(l.docs, r.docs);
    totalProgressUpdated += progressUpdated;
    const newer = (r.updatedAt || 0) > (l.updatedAt || 0) ? r : l;
    map.set(r.id, {
      id: l.id,
      name: newer.name || l.name,
      description: newer.description ?? l.description,
      createdAt: Math.min(l.createdAt || Date.now(), r.createdAt || Date.now()),
      updatedAt: Math.max(l.updatedAt || 0, r.updatedAt || 0),
      docs,
    });
  }

  return {
    sets: Array.from(map.values()).sort((a, b) => a.createdAt - b.createdAt),
    progressUpdated: totalProgressUpdated,
  };
}

function mergeByUpdatedAt<T extends { id: string; updatedAt: number }>(local: T[], remote: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of local) map.set(item.id, item);
  for (const item of remote) {
    const cur = map.get(item.id);
    if (!cur || (item.updatedAt || 0) > (cur.updatedAt || 0)) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

function mergeFlashcards(local: Flashcard[], remote: Flashcard[]): Flashcard[] {
  const map = new Map<string, Flashcard>();
  for (const c of local) map.set(c.id, c);
  for (const r of remote) {
    const l = map.get(r.id);
    if (!l) {
      map.set(r.id, r);
      continue;
    }
    const lTime = Math.max(l.updatedAt || 0, l.sm2.lastReviewedAt || 0);
    const rTime = Math.max(r.updatedAt || 0, r.sm2.lastReviewedAt || 0);
    map.set(r.id, rTime > lTime ? r : l);
  }
  return Array.from(map.values());
}

function mergeInk(local: DocumentInkData, remote: DocumentInkData): DocumentInkData {
  const out: DocumentInkData = {};
  const pages = new Set([...Object.keys(local), ...Object.keys(remote)]);
  for (const p of pages) {
    const byId = new Map<string, InkStroke>();
    for (const s of local[p] ?? []) byId.set(s.id, s);
    for (const s of remote[p] ?? []) {
      if (!byId.has(s.id)) byId.set(s.id, s);
    }
    const merged = Array.from(byId.values()).sort((a, b) => a.createdAt - b.createdAt);
    if (merged.length > 0) out[p] = merged;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Public API: Test connection & Full Bidirectional Sync
// ---------------------------------------------------------------------------

export async function testWebDavConnection(
  input?: Partial<WebDavSyncSettings>
): Promise<{ ok: boolean; message: string }> {
  const cfg: WebDavSyncSettings = {
    ...loadSyncSettings(),
    ...(input ?? {}),
  };
  cfg.url = (cfg.url || '').trim();
  cfg.remotePath = normalizeRemotePath(cfg.remotePath || '/StudyReader');

  if (!cfg.url || !cfg.username.trim() || !cfg.password.trim()) {
    throw new Error('请填写坚果云 WebDAV 地址、账号邮箱和应用密码。');
  }

  // Probe root server first
  const res = await fetch(cfg.url, {
    method: 'PROPFIND',
    headers: {
      Authorization: buildAuthHeader(cfg),
      Depth: '0',
    },
  });

  if (res.status === 401 || res.status === 403) {
    throw new Error('认证失败：请在坚果云网页版「账户信息 → 安全选项 → 第三方应用管理」中生成专用应用密码，不要填登录密码。');
  }
  if (![200, 207, 301, 302].includes(res.status)) {
    throw new Error(`连接坚果云失败（HTTP ${res.status}），请检查服务器地址是否为 https://dav.jianguoyun.com/dav/`);
  }

  await ensureRemoteDir(cfg, []);
  return {
    ok: true,
    message: `坚果云连接成功！同步目录 ${cfg.remotePath} 已就绪。`,
  };
}

export async function runWebDavSync(): Promise<SyncResult> {
  const cfg = loadSyncSettings();
  if (!cfg.url || !cfg.username.trim() || !cfg.password.trim()) {
    throw new Error('尚未配置坚果云 WebDAV 账号与应用密码，请先在设置中填写。');
  }

  let uploadedFiles = 0;
  let downloadedFiles = 0;
  let totalExcerpts = 0;
  let totalFlashcards = 0;

  await ensureRemoteDir(cfg, ['sets']);

  // 1. Merge StudySets + Reading Progress (lastPage / lastScrollFraction / lastReadAt)
  const localSets = listStudySets();
  const remoteSetsRaw = await davGetJson<StudySet[]>(cfg, ['studysets-meta.json']);
  const remoteSets = Array.isArray(remoteSetsRaw) ? remoteSetsRaw : [];

  const { sets: mergedSets, progressUpdated } = mergeStudySets(localSets, remoteSets);
  saveStudySets(mergedSets);
  await davPutJson(cfg, ['studysets-meta.json'], mergedSets);
  uploadedFiles += 1;

  // 2. Sync each StudySet: excerpts, flashcards, crops, ink, and PDFs
  for (const set of mergedSets) {
    await ensureRemoteDir(cfg, ['sets', set.id, 'crops']);
    await ensureRemoteDir(cfg, ['sets', set.id, 'ink']);
    if (cfg.syncPdfs) {
      await ensureRemoteDir(cfg, ['sets', set.id, 'pdfs']);
    }

    // 2a. Excerpts (highlights, underlines, mindmap tree & titles, Gemini/NotebookLM notes)
    const localEx = listExcerpts(set.id);
    const remoteExRaw = await davGetJson<unknown[]>(cfg, ['sets', set.id, 'excerpts.json']);
    const remoteEx = Array.isArray(remoteExRaw)
      ? remoteExRaw
          .map((item) => normalizeExcerpt(item, set.id))
          .filter((e): e is Excerpt => Boolean(e))
      : [];
    const mergedEx = mergeByUpdatedAt(localEx, remoteEx);
    saveExcerpts(set.id, mergedEx);
    await davPutJson(cfg, ['sets', set.id, 'excerpts.json'], mergedEx);
    uploadedFiles += 1;
    totalExcerpts += mergedEx.length;

    // 2b. Crop PNGs referenced by excerpts
    for (const ex of mergedEx) {
      if (!ex.cropUrl) continue;
      const localCrop = cropPath(set.id, ex.id);
      const remoteSegs = ['sets', set.id, 'crops', `${ex.id}.png`];
      const hasLocal = fs.existsSync(localCrop);
      if (hasLocal) {
        const hasRemote = await davExists(cfg, remoteSegs);
        if (!hasRemote) {
          await davUploadFile(cfg, remoteSegs, localCrop, 'image/png');
          uploadedFiles += 1;
        }
      } else {
        const ok = await davDownloadFile(cfg, remoteSegs, localCrop);
        if (ok) downloadedFiles += 1;
      }
    }

    // 2c. Flashcards (FSRS-7 scheduling state)
    const localCards = listFlashcards(set.id);
    const remoteCardsRaw = await davGetJson<unknown[]>(cfg, ['sets', set.id, 'flashcards.json']);
    const remoteCards = Array.isArray(remoteCardsRaw)
      ? remoteCardsRaw
          .map((item) => normalizeFlashcard(item, set.id))
          .filter((c): c is Flashcard => Boolean(c))
      : [];
    const mergedCards = mergeFlashcards(localCards, remoteCards);
    saveFlashcards(set.id, mergedCards);
    await davPutJson(cfg, ['sets', set.id, 'flashcards.json'], mergedCards);
    uploadedFiles += 1;
    totalFlashcards += mergedCards.length;

    // 2c-bis. Markdown Notes (StudySet & per-document bound Markdown notes)
    const localNotes = listMarkdownNotes(set.id);
    const remoteNotesRaw = await davGetJson<MarkdownNotesMap>(cfg, [
      'sets',
      set.id,
      'markdown-notes.json',
    ]);
    const remoteNotes: MarkdownNotesMap =
      remoteNotesRaw && typeof remoteNotesRaw === 'object' ? remoteNotesRaw : {};
    const mergedNotes: MarkdownNotesMap = { ...localNotes };
    for (const [scopeKey, rNote] of Object.entries(remoteNotes)) {
      if (!rNote || typeof rNote.content !== 'string') continue;
      const lNote = mergedNotes[scopeKey];
      if (!lNote || (rNote.updatedAt ?? 0) > (lNote.updatedAt ?? 0)) {
        mergedNotes[scopeKey] = {
          scopeKey,
          content: rNote.content,
          updatedAt: rNote.updatedAt ?? Date.now(),
        };
      }
    }
    if (Object.keys(mergedNotes).length > 0) {
      saveMarkdownNotes(set.id, mergedNotes);
      await davPutJson(cfg, ['sets', set.id, 'markdown-notes.json'], mergedNotes);
      uploadedFiles += 1;
    }

    // 2d. Stylus Ink + PDFs per document
    for (const doc of set.docs) {
      const localInk = getInk(set.id, doc.id);
      const remoteInk = (await davGetJson<DocumentInkData>(cfg, ['sets', set.id, 'ink', `${doc.id}.json`])) ?? {};
      const mergedInk = mergeInk(localInk, remoteInk);
      if (Object.keys(mergedInk).length > 0) {
        saveInk(set.id, doc.id, mergedInk);
        await davPutJson(cfg, ['sets', set.id, 'ink', `${doc.id}.json`], mergedInk);
        uploadedFiles += 1;
      }

      if (cfg.syncPdfs) {
        const fmt = doc.format ?? detectDocFormat(doc.filename);
        const ext = formatExt(fmt);
        const localDocFile = docFilePath(set.id, doc);
        const remoteDocSegs = ['sets', set.id, 'pdfs', `${doc.id}${ext}`];
        if (fs.existsSync(localDocFile)) {
          const existsRemote = await davExists(cfg, remoteDocSegs);
          if (!existsRemote) {
            await davUploadFile(cfg, remoteDocSegs, localDocFile, 'application/octet-stream');
            uploadedFiles += 1;
          }
        } else {
          const ok = await davDownloadFile(cfg, remoteDocSegs, localDocFile);
          if (ok) downloadedFiles += 1;
        }
      }
    }
  }

  // 3. Sync Vocabulary Lookup History + Pomodoro Sessions
  try {
    const localLookups = listLookupHistory();
    const remoteLookups = (await davGetJson<LookupHistoryEntry[]>(cfg, ['lookup-history.json'])) ?? [];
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
      await davPutJson(cfg, ['lookup-history.json'], mergedLookups);
      uploadedFiles += 1;
    }
  } catch {
    // non-fatal
  }

  try {
    const localPom = loadPomodoroData();
    const remotePom = await davGetJson<PomodoroData>(cfg, ['pomodoro.json']);
    if (remotePom && Array.isArray(remotePom.sessions)) {
      const byId = new Map(localPom.sessions.map((s) => [s.id, s]));
      for (const s of remotePom.sessions) {
        if (s?.id && !byId.has(s.id)) byId.set(s.id, s);
      }
      const mergedSessions = Array.from(byId.values()).sort((a, b) => b.completedAt - a.completedAt);
      const mergedPom: PomodoroData = {
        settings: localPom.settings,
        sessions: mergedSessions,
      };
      savePomodoroData(mergedPom);
      await davPutJson(cfg, ['pomodoro.json'], mergedPom);
      uploadedFiles += 1;
    } else if (localPom.sessions.length > 0) {
      await davPutJson(cfg, ['pomodoro.json'], localPom);
      uploadedFiles += 1;
    }
  } catch {
    // non-fatal
  }

  const syncedAt = Date.now();
  const summary = `已同步 ${mergedSets.length} 个学习集 · ${totalExcerpts} 条脑图/批注 · ${totalFlashcards} 张闪卡（↑${uploadedFiles} ↓${downloadedFiles}）`;
  saveSyncSettings({ lastSyncedAt: syncedAt, lastSyncSummary: summary });

  return {
    ok: true,
    syncedAt,
    uploadedFiles,
    downloadedFiles,
    mergedSets: mergedSets.length,
    mergedExcerpts: totalExcerpts,
    mergedFlashcards: totalFlashcards,
    updatedProgressDocs: progressUpdated,
    summary,
  };
}
