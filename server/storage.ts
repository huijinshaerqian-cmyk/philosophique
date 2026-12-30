// Local file-system storage for StudyReader.
// Layout under ./data (resolved from process.cwd()):
//   data/studysets/index.json                 -> StudySet[]
//   data/studysets/<setId>/pdfs/<docId>.pdf
//   data/studysets/<setId>/crops/<excerptId>.png
//   data/studysets/<setId>/excerpts.json      -> Excerpt[]
//   data/studysets/<setId>/flashcards.json    -> Flashcard[]
//   data/studysets/<setId>/ink/<docId>.json   -> DocumentInkData
//   data/settings.json                        -> AiSettings
//
// All directory creation is lazy (recursive mkdir), and every read degrades
// gracefully to an empty array / empty object when the file is missing.

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  AiSettings,
  BacklinkAnchor,
  DocFormat,
  DocumentInkData,
  Excerpt,
  Flashcard,
  LookupHistoryEntry,
  MarkdownNoteDoc,
  MarkdownNotesMap,
  NormalizedRect,
  PomodoroData,
  PomodoroSession,
  PomodoroSettings,
  Sm2State,
  StudyDoc,
  StudySet,
} from '../shared/types';

export const DATA_DIR = process.env.STUDYREADER_DATA_DIR
  ? path.resolve(process.env.STUDYREADER_DATA_DIR)
  : path.resolve(process.cwd(), 'data');
const STUDY_SETS_DIR = path.join(DATA_DIR, 'studysets');
const INDEX_FILE = path.join(STUDY_SETS_DIR, 'index.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const LOOKUP_HISTORY_FILE = path.join(DATA_DIR, 'lookup-history.json');
const POMODORO_FILE = path.join(DATA_DIR, 'pomodoro.json');
const TOMBSTONES_FILE = path.join(DATA_DIR, 'tombstones.json');

export interface SyncTombstones {
  sets: Record<string, number>;
  docs: Record<string, number>;
}

export function loadTombstones(): SyncTombstones {
  try {
    if (!fs.existsSync(TOMBSTONES_FILE)) return { sets: {}, docs: {} };
    const parsed = JSON.parse(fs.readFileSync(TOMBSTONES_FILE, 'utf8')) as Partial<SyncTombstones>;
    return {
      sets: parsed.sets && typeof parsed.sets === 'object' ? parsed.sets : {},
      docs: parsed.docs && typeof parsed.docs === 'object' ? parsed.docs : {},
    };
  } catch {
    return { sets: {}, docs: {} };
  }
}

export function saveTombstones(t: SyncTombstones): void {
  fs.mkdirSync(path.dirname(TOMBSTONES_FILE), { recursive: true });
  fs.writeFileSync(TOMBSTONES_FILE, JSON.stringify(t, null, 2), 'utf8');
}

function recordDeletedSet(setId: string, docIds: string[]): void {
  const t = loadTombstones();
  const now = Date.now();
  t.sets[setId] = now;
  for (const id of docIds) t.docs[id] = now;
  saveTombstones(t);
}

function recordDeletedDoc(docId: string): void {
  const t = loadTombstones();
  t.docs[docId] = Date.now();
  saveTombstones(t);
}

export const DEFAULT_POMODORO_SETTINGS: PomodoroSettings = {
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  soundEnabled: true,
  autoStartBreak: false,
};

export const DEFAULT_AI_SETTINGS: AiSettings = {
  baseUrl: '',
  apiKey: '',
  model: 'deepseek-chat',
  visionModel: '',
};

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_EXCERPT_COLOR = '#ffd400';

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return undefined;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

/** Resolve a relative path and refuse anything that tries to escape its base. */
export function safeJoin(base: string, ...segments: string[]): string {
  const resolved = path.resolve(base, ...segments);
  const baseResolved = path.resolve(base);
  if (resolved !== baseResolved && !resolved.startsWith(baseResolved + path.sep)) {
    throw new Error('非法路径（路径穿越被拒绝）');
  }
  return resolved;
}

/**
 * Write JSON atomically: write to a temp sibling file first, then rename.
 * Prevents half-written files when a crash or concurrent request interrupts us.
 */
function writeJsonAtomic(filePath: string, data: unknown): void {
  ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  try {
    fs.renameSync(tmpPath, filePath);
  } catch {
    // Windows can fail rename when the target is briefly locked; fall back to a direct write.
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      /* ignore */
    }
  }
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return fallback;
    return JSON.parse(raw) as T;
  } catch (err) {
    console.error(`[storage] 读取失败（返回默认值）: ${filePath}`, err);
    return fallback;
  }
}

// ---------------------------------------------------------------------------
// Normalizers (persisted data is untrusted input)
// ---------------------------------------------------------------------------

function normalizeRect(value: unknown): NormalizedRect | undefined {
  if (!isRecord(value)) return undefined;
  const x = asNumber(value.x);
  const y = asNumber(value.y);
  const w = asNumber(value.w);
  const h = asNumber(value.h);
  if (x === undefined || y === undefined || w === undefined || h === undefined) return undefined;
  return { x, y, w, h };
}

function normalizeAnchor(value: unknown): BacklinkAnchor | null {
  if (!isRecord(value)) return null;
  const docId = asString(value.docId);
  const page = asNumber(value.page);
  if (!docId || page === undefined) return null;
  const anchor: BacklinkAnchor = {
    docId,
    docTitle: asString(value.docTitle, docId),
    page,
  };
  const rect = normalizeRect(value.rect);
  if (rect) anchor.rect = rect;
  if (Array.isArray(value.rects)) {
    const rects = value.rects
      .map((r) => normalizeRect(r))
      .filter((r): r is NormalizedRect => Boolean(r));
    if (rects.length > 0) anchor.rects = rects;
  }
  return anchor;
}

function normalizeAnchors(value: unknown): BacklinkAnchor[] {
  if (!Array.isArray(value)) return [];
  const out: BacklinkAnchor[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const anchor = normalizeAnchor(item);
    if (!anchor) continue;
    const key = `${anchor.docId}|${anchor.page}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(anchor);
  }
  return out;
}

export function detectDocFormat(filename: string): DocFormat {
  const lower = (filename || '').toLowerCase();
  if (lower.endsWith('.epub')) return 'epub';
  if (lower.endsWith('.docx')) return 'docx';
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'md';
  if (lower.endsWith('.txt')) return 'txt';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  return 'pdf';
}

export function formatExt(format: DocFormat): string {
  return format === 'pdf' ? '.pdf' : `.${format}`;
}

function normalizeDoc(value: unknown): StudyDoc | null {
  if (!isRecord(value)) return null;
  const id = asString(value.id);
  if (!id) return null;
  const filename = asString(value.filename, `${id}.pdf`);
  const rawFmt = asString(value.format);
  const format: DocFormat =
    rawFmt === 'pdf' ||
    rawFmt === 'epub' ||
    rawFmt === 'docx' ||
    rawFmt === 'md' ||
    rawFmt === 'txt' ||
    rawFmt === 'html'
      ? rawFmt
      : detectDocFormat(filename);
  const doc: StudyDoc = {
    id,
    title: asString(value.title, id),
    filename,
    format,
    size: asNumber(value.size) ?? 0,
    addedAt: asNumber(value.addedAt) ?? Date.now(),
  };
  if (value.hasCover === true) doc.hasCover = true;
  const pageCount = asNumber(value.pageCount);
  if (pageCount !== undefined) doc.pageCount = pageCount;
  const lastPage = asNumber(value.lastPage);
  if (lastPage !== undefined) doc.lastPage = lastPage;
  const lastScrollFraction = asNumber(value.lastScrollFraction);
  if (lastScrollFraction !== undefined) {
    doc.lastScrollFraction = Math.min(1, Math.max(0, lastScrollFraction));
  }
  const lastReadAt = asNumber(value.lastReadAt);
  if (lastReadAt !== undefined) doc.lastReadAt = lastReadAt;
  const progressUpdatedAt = asNumber(value.progressUpdatedAt);
  if (progressUpdatedAt !== undefined) doc.progressUpdatedAt = progressUpdatedAt;
  const readSeconds = asNumber(value.readSeconds);
  if (readSeconds !== undefined && readSeconds >= 0) doc.readSeconds = Math.floor(readSeconds);
  return doc;
}

function normalizeStudySet(value: unknown): StudySet | null {
  if (!isRecord(value)) return null;
  const id = asString(value.id);
  if (!id) return null;
  const now = Date.now();
  const createdAt = asNumber(value.createdAt) ?? now;
  const set: StudySet = {
    id,
    name: asString(value.name, '未命名学习集'),
    createdAt,
    updatedAt: asNumber(value.updatedAt) ?? createdAt,
    docs: [],
  };
  const description = asString(value.description);
  if (description) set.description = description;
  if (Array.isArray(value.docs)) {
    for (const item of value.docs) {
      const doc = normalizeDoc(item);
      if (doc) set.docs.push(doc);
    }
  }
  return set;
}

export function normalizeExcerpt(value: unknown, setId: string): Excerpt | null {
  if (!isRecord(value)) return null;
  const id = asString(value.id);
  const anchor = normalizeAnchor(value.anchor);
  if (!id || !anchor) return null;
  const now = Date.now();
  const createdAt = asNumber(value.createdAt) ?? now;
  const excerpt: Excerpt = {
    id,
    studySetId: asString(value.studySetId, setId),
    anchor,
    kind: value.kind === 'text' ? 'text' : 'crop',
    text: asString(value.text),
    color: asString(value.color, DEFAULT_EXCERPT_COLOR) || DEFAULT_EXCERPT_COLOR,
    tags: asStringArray(value.tags),
    createdAt,
    updatedAt: asNumber(value.updatedAt) ?? createdAt,
  };
  const title = asString(value.title);
  if (title) excerpt.title = title;
  if (value.isTitleOnly === true) excerpt.isTitleOnly = true;
  if (typeof value.parentId === 'string' && value.parentId.trim()) {
    excerpt.parentId = value.parentId.trim();
  }
  const comment = asString(value.comment);
  if (comment) excerpt.comment = comment;
  const cropUrl = asString(value.cropUrl);
  if (cropUrl) excerpt.cropUrl = cropUrl;
  if (value.style === 'underline' || value.style === 'highlight') {
    excerpt.style = value.style;
  }
  return excerpt;
}

function normalizeOcclusions(value: unknown): NonNullable<Flashcard['occlusions']> | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: NonNullable<Flashcard['occlusions']> = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const x = asNumber(item.x);
    const y = asNumber(item.y);
    const w = asNumber(item.w);
    const h = asNumber(item.h);
    if (x === undefined || y === undefined || w === undefined || h === undefined) continue;
    const box: NonNullable<Flashcard['occlusions']>[number] = {
      id: asString(item.id, newId('occ')),
      x,
      y,
      w,
      h,
    };
    const label = asString(item.label);
    if (label) box.label = label;
    out.push(box);
  }
  return out;
}

export function createInitialSm2(now = Date.now()): Sm2State {
  return {
    interval: 0,
    repetitions: 0,
    easeFactor: 2.5,
    dueAt: now,
  };
}

export function normalizeSm2(value: unknown): Sm2State {
  if (!isRecord(value)) return createInitialSm2();
  const now = Date.now();
  const interval = asNumber(value.interval);
  const repetitions = asNumber(value.repetitions);
  const easeFactor = asNumber(value.easeFactor);
  const dueAt = asNumber(value.dueAt);
  const lastReviewedAt = asNumber(value.lastReviewedAt);
  const state: Sm2State = {
    interval: interval !== undefined && interval >= 0 ? interval : 0,
    repetitions: repetitions !== undefined && repetitions >= 0 ? Math.round(repetitions) : 0,
    easeFactor: easeFactor !== undefined && easeFactor >= 1.3 ? easeFactor : 2.5,
    dueAt: dueAt ?? now,
  };
  if (lastReviewedAt !== undefined) state.lastReviewedAt = lastReviewedAt;
  if (isRecord(value.fsrsCard)) state.fsrsCard = value.fsrsCard;
  return state;
}

export function normalizeFlashcard(value: unknown, setId: string): Flashcard | null {
  if (!isRecord(value)) return null;
  const id = asString(value.id);
  if (!id) return null;
  const now = Date.now();
  const createdAt = asNumber(value.createdAt) ?? now;
  const type: Flashcard['type'] =
    value.type === 'cloze' || value.type === 'occlusion' ? value.type : 'qa';
  const card: Flashcard = {
    id,
    studySetId: asString(value.studySetId, setId),
    type,
    front: asString(value.front),
    back: asString(value.back),
    anchors: normalizeAnchors(value.anchors),
    tags: asStringArray(value.tags),
    sm2: normalizeSm2(value.sm2),
    createdAt,
    updatedAt: asNumber(value.updatedAt) ?? createdAt,
  };
  const imageUrl = asString(value.imageUrl);
  if (imageUrl) card.imageUrl = imageUrl;
  const occlusions = normalizeOcclusions(value.occlusions);
  if (occlusions && occlusions.length > 0) card.occlusions = occlusions;
  const excerptId = asString(value.excerptId);
  if (excerptId) card.excerptId = excerptId;
  return card;
}

function normalizeInkData(value: unknown): DocumentInkData {
  if (!isRecord(value)) return {};
  const out: DocumentInkData = {};
  for (const [pageKey, strokes] of Object.entries(value)) {
    if (!Array.isArray(strokes)) continue;
    const clean = strokes
      .filter(isRecord)
      .map((stroke) => ({
        ...stroke,
        points: Array.isArray(stroke.points) ? stroke.points : [],
      }));
    out[pageKey] = clean as DocumentInkData[string];
  }
  return out;
}

export function normalizeAiSettings(value: unknown): AiSettings {
  const src = isRecord(value) ? value : {};
  return {
    baseUrl: asString(src.baseUrl, DEFAULT_AI_SETTINGS.baseUrl).trim(),
    apiKey: asString(src.apiKey, DEFAULT_AI_SETTINGS.apiKey).trim(),
    model: asString(src.model, DEFAULT_AI_SETTINGS.model).trim() || DEFAULT_AI_SETTINGS.model,
    visionModel: asString(src.visionModel, DEFAULT_AI_SETTINGS.visionModel ?? '').trim(),
  };
}

// ---------------------------------------------------------------------------
// Initialization
// ---------------------------------------------------------------------------

let initialized = false;

function setDir(setId: string): string {
  return safeJoin(STUDY_SETS_DIR, setId);
}
function pdfsDir(setId: string): string {
  return path.join(setDir(setId), 'pdfs');
}
function cropsDir(setId: string): string {
  return path.join(setDir(setId), 'crops');
}
function inkDir(setId: string): string {
  return path.join(setDir(setId), 'ink');
}
function excerptsFile(setId: string): string {
  return path.join(setDir(setId), 'excerpts.json');
}
function flashcardsFile(setId: string): string {
  return path.join(setDir(setId), 'flashcards.json');
}
function markdownNotesFile(setId: string): string {
  return path.join(setDir(setId), 'markdown-notes.json');
}

export function ensureSetDirs(setId: string): void {
  ensureDir(pdfsDir(setId));
  ensureDir(cropsDir(setId));
  ensureDir(inkDir(setId));
}

/** Creates the data directory tree and a default study set on first boot. */
export function initStorage(): void {
  ensureDir(STUDY_SETS_DIR);
  ensureDir(DATA_DIR);
  const sets = listStudySets();
  if (sets.length === 0) {
    createStudySet('单本 PDF', '__standalone_pdf__');
  }
  if (!fs.existsSync(SETTINGS_FILE)) {
    saveAiSettings(DEFAULT_AI_SETTINGS);
  }
  initialized = true;
}

// ---------------------------------------------------------------------------
// StudySets
// ---------------------------------------------------------------------------

export function listStudySets(): StudySet[] {
  const raw = readJsonSafe<unknown>(INDEX_FILE, []);
  if (!Array.isArray(raw)) return [];
  const out: StudySet[] = [];
  for (const item of raw) {
    const set = normalizeStudySet(item);
    if (set) out.push(set);
  }
  return out;
}

export function saveStudySets(sets: StudySet[]): void {
  writeJsonAtomic(INDEX_FILE, sets);
}

export function getStudySet(setId: string): StudySet | null {
  return listStudySets().find((s) => s.id === setId) ?? null;
}

export function createStudySet(name: string, description = ''): StudySet {
  const now = Date.now();
  const set: StudySet = {
    id: newId('set'),
    name: name.trim() || '未命名学习集',
    createdAt: now,
    updatedAt: now,
    docs: [],
  };
  if (description) set.description = description;
  const sets = listStudySets();
  sets.push(set);
  saveStudySets(sets);
  ensureSetDirs(set.id);
  return set;
}

export function updateStudySet(
  setId: string,
  patch: Partial<Pick<StudySet, 'name' | 'description'>>
): StudySet | null {
  const sets = listStudySets();
  const index = sets.findIndex((s) => s.id === setId);
  if (index === -1) return null;
  const current = sets[index];
  const next: StudySet = {
    ...current,
    ...(typeof patch.name === 'string' && patch.name.trim() ? { name: patch.name.trim() } : {}),
    ...(typeof patch.description === 'string' ? { description: patch.description } : {}),
    updatedAt: Date.now(),
  };
  sets[index] = next;
  saveStudySets(sets);
  return next;
}

export function deleteStudySet(setId: string): boolean {
  const sets = listStudySets();
  const doomed = sets.find((s) => s.id === setId);
  const next = sets.filter((s) => s.id !== setId);
  if (next.length === sets.length) return false;
  saveStudySets(next);
  recordDeletedSet(setId, doomed?.docs.map((d) => d.id) ?? []);
  try {
    fs.rmSync(setDir(setId), { recursive: true, force: true });
  } catch (err) {
    console.error(`[storage] 删除学习集目录失败: ${setDir(setId)}`, err);
  }
  return true;
}

function touchStudySet(setId: string): void {
  const sets = listStudySets();
  const index = sets.findIndex((s) => s.id === setId);
  if (index === -1) return;
  sets[index] = { ...sets[index], updatedAt: Date.now() };
  saveStudySets(sets);
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

export function addDoc(
  setId: string,
  info: { originalName: string; size: number; title?: string; format?: DocFormat }
): StudyDoc | null {
  const sets = listStudySets();
  const index = sets.findIndex((s) => s.id === setId);
  if (index === -1) return null;
  const set = sets[index];
  const now = Date.now();
  const filename = info.originalName.trim() || '未命名.pdf';
  const format = info.format ?? detectDocFormat(filename);
  const title =
    (info.title ?? filename.replace(/\.(pdf|epub|docx|md|markdown|txt|html|htm)$/i, '')).trim() ||
    filename;
  const doc: StudyDoc = {
    id: newId('doc'),
    title,
    filename,
    format,
    size: info.size,
    addedAt: now,
    lastPage: 1,
  };
  set.docs.push(doc);
  set.updatedAt = now;
  sets[index] = set;
  saveStudySets(sets);
  ensureDir(pdfsDir(setId));
  return doc;
}

export function updateDoc(
  setId: string,
  docId: string,
  patch: Partial<Pick<StudyDoc, 'title' | 'lastPage' | 'lastScrollFraction' | 'lastReadAt' | 'progressUpdatedAt' | 'readSeconds' | 'pageCount' | 'hasCover'>>
): StudyDoc | null {
  const sets = listStudySets();
  const index = sets.findIndex((s) => s.id === setId);
  if (index === -1) return null;
  const set = sets[index];
  const docIndex = set.docs.findIndex((d) => d.id === docId);
  if (docIndex === -1) return null;
  const current = set.docs[docIndex];
  const next: StudyDoc = { ...current };
  if (typeof patch.title === 'string' && patch.title.trim()) next.title = patch.title.trim();
  if (typeof patch.hasCover === 'boolean') next.hasCover = patch.hasCover;
  if (typeof patch.lastPage === 'number' && Number.isFinite(patch.lastPage)) {
    next.lastPage = Math.max(1, Math.floor(patch.lastPage));
  }
  if (typeof patch.lastScrollFraction === 'number' && Number.isFinite(patch.lastScrollFraction)) {
    next.lastScrollFraction = Math.min(1, Math.max(0, patch.lastScrollFraction));
  }
  if (typeof patch.lastReadAt === 'number' && Number.isFinite(patch.lastReadAt)) {
    next.lastReadAt = Math.floor(patch.lastReadAt);
  }
  if (typeof patch.progressUpdatedAt === 'number' && Number.isFinite(patch.progressUpdatedAt)) {
    next.progressUpdatedAt = Math.floor(patch.progressUpdatedAt);
  }
  if (typeof patch.readSeconds === 'number' && Number.isFinite(patch.readSeconds)) {
    next.readSeconds = Math.max(current.readSeconds ?? 0, Math.floor(patch.readSeconds));
  }
  if (typeof patch.pageCount === 'number' && Number.isFinite(patch.pageCount)) {
    next.pageCount = Math.max(0, Math.floor(patch.pageCount));
  }
  set.docs[docIndex] = next;
  set.updatedAt = Date.now();
  sets[index] = set;
  saveStudySets(sets);
  return next;
}

export function deleteDoc(setId: string, docId: string): boolean {
  const sets = listStudySets();
  const index = sets.findIndex((s) => s.id === setId);
  if (index === -1) return false;
  const set = sets[index];
  const targetDoc = set.docs.find((d) => d.id === docId);
  const nextDocs = set.docs.filter((d) => d.id !== docId);
  if (nextDocs.length === set.docs.length) return false;
  set.docs = nextDocs;
  set.updatedAt = Date.now();
  sets[index] = set;
  saveStudySets(sets);
  recordDeletedDoc(docId);

  if (targetDoc) {
    removeFileSafe(docFilePath(setId, targetDoc));
    removeFileSafe(coverPath(setId, docId));
  }
  removeFileSafe(pdfPath(setId, docId));
  removeFileSafe(inkPath(setId, docId));

  // Excerpts tied to the deleted document would become dangling backlinks.
  const excerpts = listExcerpts(setId);
  const keptExcerpts = excerpts.filter((e) => e.anchor.docId !== docId);
  if (keptExcerpts.length !== excerpts.length) {
    for (const removed of excerpts) {
      if (removed.anchor.docId === docId) removeFileSafe(cropPath(setId, removed.id));
    }
    saveExcerpts(setId, keptExcerpts);
  }

  // Strip the document's anchors from flashcards.
  const cards = listFlashcards(setId);
  let cardsChanged = false;
  const nextCards = cards.map((card) => {
    const anchors = card.anchors.filter((a) => a.docId !== docId);
    if (anchors.length !== card.anchors.length) {
      cardsChanged = true;
      return { ...card, anchors, updatedAt: Date.now() };
    }
    return card;
  });
  if (cardsChanged) saveFlashcards(setId, nextCards);

  return true;
}

export function pdfPath(setId: string, docId: string): string {
  return safeJoin(pdfsDir(setId), `${docId}.pdf`);
}

export function docFilePath(setId: string, doc: Pick<StudyDoc, 'id' | 'format' | 'filename'>): string {
  const fmt = doc.format ?? detectDocFormat(doc.filename);
  const ext = formatExt(fmt);
  const candidate = safeJoin(pdfsDir(setId), `${doc.id}${ext}`);
  if (fmt !== 'pdf' || fs.existsSync(candidate)) return candidate;
  return pdfPath(setId, doc.id);
}

export function coverPath(setId: string, docId: string): string {
  return safeJoin(path.join(STUDY_SETS_DIR, setId, 'covers'), `${docId}.img`);
}

export function inkPath(setId: string, docId: string): string {
  return safeJoin(inkDir(setId), `${docId}.json`);
}

function removeFileSafe(filePath: string): void {
  try {
    fs.rmSync(filePath, { force: true });
  } catch (err) {
    console.error(`[storage] 删除文件失败: ${filePath}`, err);
  }
}

// ---------------------------------------------------------------------------
// Excerpts
// ---------------------------------------------------------------------------

export function listExcerpts(setId: string): Excerpt[] {
  const raw = readJsonSafe<unknown>(excerptsFile(setId), []);
  if (!Array.isArray(raw)) return [];
  const out: Excerpt[] = [];
  for (const item of raw) {
    const excerpt = normalizeExcerpt(item, setId);
    if (excerpt) out.push(excerpt);
  }
  return out;
}

export function saveExcerpts(setId: string, excerpts: Excerpt[]): void {
  writeJsonAtomic(excerptsFile(setId), excerpts);
}

export function saveFlashcards(setId: string, cards: Flashcard[]): void {
  writeJsonAtomic(flashcardsFile(setId), cards);
}

export function createExcerpt(
  setId: string,
  payload: Record<string, unknown>
): Excerpt | null {
  const anchor = normalizeAnchor(payload.anchor);
  if (!anchor) return null;
  const now = Date.now();
  const id = newId('exc');
  let cropUrl: string | undefined;
  const cropDataUrl = asString(payload.cropDataUrl);
  if (cropDataUrl.startsWith('data:image/')) {
    const parsed = parseDataUrl(cropDataUrl);
    if (parsed) {
      ensureDir(cropsDir(setId));
      const filePath = cropPath(setId, id);
      fs.writeFileSync(filePath, parsed.buffer);
      cropUrl = `/api/studysets/${setId}/crops/${id}.png`;
    }
  }
  const excerpt: Excerpt = {
    id,
    studySetId: setId,
    anchor,
    kind: payload.kind === 'text' ? 'text' : 'crop',
    text: asString(payload.text),
    color: asString(payload.color, DEFAULT_EXCERPT_COLOR) || DEFAULT_EXCERPT_COLOR,
    tags: asStringArray(payload.tags),
    createdAt: now,
    updatedAt: now,
  };
  const title = asString(payload.title).trim();
  if (title) excerpt.title = title;
  if (payload.isTitleOnly === true) excerpt.isTitleOnly = true;
  if (typeof payload.parentId === 'string' && payload.parentId.trim()) {
    excerpt.parentId = payload.parentId.trim();
  }
  const comment = asString(payload.comment);
  if (comment) excerpt.comment = comment;
  if (cropUrl) excerpt.cropUrl = cropUrl;
  if (payload.style === 'underline' || payload.style === 'highlight') {
    excerpt.style = payload.style;
  }

  const excerpts = listExcerpts(setId);
  excerpts.push(excerpt);
  saveExcerpts(setId, excerpts);
  return excerpt;
}

export function createExcerptsBatch(
  setId: string,
  items: Array<Record<string, unknown>>,
  options?: { replaceDocId?: string | null; replaceAllInSet?: boolean }
): Excerpt[] {
  const existing = listExcerpts(setId);
  let base = existing;
  if (options?.replaceAllInSet) {
    base = [];
  } else if (options?.replaceDocId) {
    base = existing.filter((e) => e.anchor.docId !== options.replaceDocId);
  }

  const now = Date.now();
  const tempToRealId = new Map<string, string>();
  const created: Excerpt[] = [];

  for (let i = 0; i < items.length; i += 1) {
    const payload = items[i];
    if (!isRecord(payload)) continue;
    const anchor = normalizeAnchor(payload.anchor);
    if (!anchor) continue;
    const id = newId('exc');
    const tempId = asString(payload.tempId).trim();
    if (tempId) tempToRealId.set(tempId, id);

    const parentTempId = asString(payload.parentTempId).trim();
    const rawParentId = asString(payload.parentId).trim();
    const resolvedParentId =
      (parentTempId && tempToRealId.get(parentTempId)) || rawParentId || undefined;

    const excerpt: Excerpt = {
      id,
      studySetId: setId,
      anchor,
      kind: payload.kind === 'crop' ? 'crop' : 'text',
      text: asString(payload.text),
      color: asString(payload.color, DEFAULT_EXCERPT_COLOR) || DEFAULT_EXCERPT_COLOR,
      tags: asStringArray(payload.tags),
      createdAt: now + i,
      updatedAt: now + i,
    };
    const title = asString(payload.title).trim();
    if (title) excerpt.title = title;
    if (payload.isTitleOnly === true) excerpt.isTitleOnly = true;
    if (resolvedParentId) excerpt.parentId = resolvedParentId;
    const comment = asString(payload.comment).trim();
    if (comment) excerpt.comment = comment;
    if (payload.style === 'underline' || payload.style === 'highlight') {
      excerpt.style = payload.style;
    }
    created.push(excerpt);
  }

  saveExcerpts(setId, [...base, ...created]);
  return created;
}

// ---------------------------------------------------------------------------
// Markdown Notes (bound to Study Set 'set' or individual docId)
// ---------------------------------------------------------------------------

export function listMarkdownNotes(setId: string): MarkdownNotesMap {
  const raw = readJsonSafe<unknown>(markdownNotesFile(setId), {});
  if (!isRecord(raw)) return {};
  const out: MarkdownNotesMap = {};
  for (const [key, val] of Object.entries(raw)) {
    if (!key) continue;
    if (isRecord(val)) {
      const content = asString(val.content);
      const updatedAt = asNumber(val.updatedAt) ?? Date.now();
      out[key] = { scopeKey: key, content, updatedAt };
    } else if (typeof val === 'string') {
      out[key] = { scopeKey: key, content: val, updatedAt: Date.now() };
    }
  }
  return out;
}

export function saveMarkdownNotes(setId: string, notes: MarkdownNotesMap): void {
  writeJsonAtomic(markdownNotesFile(setId), notes);
}

export function upsertMarkdownNote(
  setId: string,
  scopeKey: string,
  content: string
): MarkdownNoteDoc {
  const cleanKey = scopeKey.trim() || 'set';
  const notes = listMarkdownNotes(setId);
  const doc: MarkdownNoteDoc = {
    scopeKey: cleanKey,
    content,
    updatedAt: Date.now(),
  };
  notes[cleanKey] = doc;
  saveMarkdownNotes(setId, notes);
  return doc;
}

export function updateExcerpt(
  setId: string,
  excerptId: string,
  patch: Record<string, unknown>
): Excerpt | null {
  const excerpts = listExcerpts(setId);
  const index = excerpts.findIndex((e) => e.id === excerptId);
  if (index === -1) return null;
  const current = excerpts[index];
  const next: Excerpt = { ...current, updatedAt: Date.now() };

  if (isRecord(patch.anchor)) {
    const anchor = normalizeAnchor(patch.anchor);
    if (anchor) next.anchor = anchor;
  }
  if (patch.kind === 'crop' || patch.kind === 'text') next.kind = patch.kind;
  if (typeof patch.title === 'string') {
    const t = patch.title.trim();
    if (t) next.title = t;
    else delete next.title;
  } else if (patch.title === null) {
    delete next.title;
  }
  if (typeof patch.isTitleOnly === 'boolean') {
    if (patch.isTitleOnly) next.isTitleOnly = true;
    else delete next.isTitleOnly;
  }
  if (typeof patch.parentId === 'string') {
    const pid = patch.parentId.trim();
    if (pid && pid !== excerptId) next.parentId = pid;
    else delete next.parentId;
  } else if (patch.parentId === null) {
    delete next.parentId;
  }
  if (typeof patch.text === 'string') next.text = patch.text;
  if (typeof patch.comment === 'string') next.comment = patch.comment;
  if (typeof patch.color === 'string' && patch.color.trim()) next.color = patch.color.trim();
  if (patch.style === 'underline' || patch.style === 'highlight') next.style = patch.style;
  if (Array.isArray(patch.tags)) next.tags = asStringArray(patch.tags);
  if (typeof patch.cropUrl === 'string' && patch.cropUrl.trim()) next.cropUrl = patch.cropUrl;

  excerpts[index] = next;
  saveExcerpts(setId, excerpts);
  return next;
}

export function deleteExcerpt(setId: string, excerptId: string): boolean {
  const excerpts = listExcerpts(setId);
  const next = excerpts.filter((e) => e.id !== excerptId);
  if (next.length === excerpts.length) return false;
  saveExcerpts(setId, next);
  removeFileSafe(cropPath(setId, excerptId));
  return true;
}

export function cropPath(setId: string, excerptId: string): string {
  return safeJoin(cropsDir(setId), `${excerptId}.png`);
}

export function parseDataUrl(dataUrl: string): { mime: string; buffer: Buffer } | null {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl);
  if (!match) return null;
  const mime = match[1] || 'application/octet-stream';
  const isBase64 = Boolean(match[2]);
  const payload = match[3] ?? '';
  try {
    const buffer = isBase64
      ? Buffer.from(payload, 'base64')
      : Buffer.from(decodeURIComponent(payload), 'utf8');
    if (buffer.length === 0) return null;
    return { mime, buffer };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Ink
// ---------------------------------------------------------------------------

export function getInk(setId: string, docId: string): DocumentInkData {
  const raw = readJsonSafe<unknown>(inkPath(setId, docId), {});
  return normalizeInkData(raw);
}

export function saveInk(setId: string, docId: string, ink: DocumentInkData): void {
  ensureDir(inkDir(setId));
  writeJsonAtomic(inkPath(setId, docId), normalizeInkData(ink));
}

// ---------------------------------------------------------------------------
// Flashcards
// ---------------------------------------------------------------------------

export function listFlashcards(setId: string): Flashcard[] {
  const raw = readJsonSafe<unknown>(flashcardsFile(setId), []);
  if (!Array.isArray(raw)) return [];
  const out: Flashcard[] = [];
  for (const item of raw) {
    const card = normalizeFlashcard(item, setId);
    if (card) out.push(card);
  }
  return out;
}

export function createFlashcard(
  setId: string,
  payload: Record<string, unknown>
): Flashcard | null {
  const now = Date.now();
  const id = newId('card');
  const type: Flashcard['type'] =
    payload.type === 'cloze' || payload.type === 'occlusion' ? payload.type : 'qa';
  const card: Flashcard = {
    id,
    studySetId: setId,
    type,
    front: asString(payload.front),
    back: asString(payload.back),
    anchors: normalizeAnchors(payload.anchors),
    tags: asStringArray(payload.tags),
    sm2: isRecord(payload.sm2) ? normalizeSm2(payload.sm2) : createInitialSm2(now),
    createdAt: now,
    updatedAt: now,
  };
  const imageUrl = asString(payload.imageUrl);
  if (imageUrl) card.imageUrl = imageUrl;
  const occlusions = normalizeOcclusions(payload.occlusions);
  if (occlusions && occlusions.length > 0) card.occlusions = occlusions;
  const excerptId = asString(payload.excerptId);
  if (excerptId) card.excerptId = excerptId;

  const cards = listFlashcards(setId);
  cards.push(card);
  saveFlashcards(setId, cards);
  return card;
}

export function updateFlashcard(
  setId: string,
  cardId: string,
  patch: Record<string, unknown>
): Flashcard | null {
  const cards = listFlashcards(setId);
  const index = cards.findIndex((c) => c.id === cardId);
  if (index === -1) return null;
  const current = cards[index];
  const next: Flashcard = { ...current, updatedAt: Date.now() };

  if (patch.type === 'qa' || patch.type === 'cloze' || patch.type === 'occlusion') {
    next.type = patch.type;
  }
  if (typeof patch.front === 'string') next.front = patch.front;
  if (typeof patch.back === 'string') next.back = patch.back;
  if (typeof patch.imageUrl === 'string') next.imageUrl = patch.imageUrl;
  if (Array.isArray(patch.anchors)) next.anchors = normalizeAnchors(patch.anchors);
  if (Array.isArray(patch.tags)) next.tags = asStringArray(patch.tags);
  if (isRecord(patch.sm2)) next.sm2 = normalizeSm2(patch.sm2);
  if (Array.isArray(patch.occlusions)) {
    const occlusions = normalizeOcclusions(patch.occlusions);
    if (occlusions) next.occlusions = occlusions;
  }
  if (typeof patch.excerptId === 'string') next.excerptId = patch.excerptId;

  cards[index] = next;
  saveFlashcards(setId, cards);
  return next;
}

export function deleteFlashcard(setId: string, cardId: string): boolean {
  const cards = listFlashcards(setId);
  const next = cards.filter((c) => c.id !== cardId);
  if (next.length === cards.length) return false;
  saveFlashcards(setId, next);
  return true;
}

// ---------------------------------------------------------------------------
// AI settings
// ---------------------------------------------------------------------------

export function loadAiSettings(): AiSettings {
  const raw = readJsonSafe<unknown>(SETTINGS_FILE, null);
  if (raw === null) return { ...DEFAULT_AI_SETTINGS };
  return normalizeAiSettings(raw);
}

export function saveAiSettings(settings: AiSettings): AiSettings {
  const clean = normalizeAiSettings(settings);
  writeJsonAtomic(SETTINGS_FILE, clean);
  return clean;
}

/**
 * Safely moves a document (source file, cover, stylus ink, excerpts + crop PNGs,
 * associated flashcards, and bound Markdown note) from one StudySet to another.
 */
export function moveDocBetweenStudySets(
  fromSetId: string,
  toSetId: string,
  docId: string
): { doc: StudyDoc; movedExcerpts: number; movedCards: number } | null {
  if (!fromSetId || !toSetId || fromSetId === toSetId) return null;
  const sets = listStudySets();
  const fromIdx = sets.findIndex((s) => s.id === fromSetId);
  const toIdx = sets.findIndex((s) => s.id === toSetId);
  if (fromIdx === -1 || toIdx === -1) return null;

  const fromSet = sets[fromIdx];
  const toSet = sets[toIdx];
  const doc = fromSet.docs.find((d) => d.id === docId);
  if (!doc) return null;

  ensureSetDirs(toSetId);

  const moveFile = (src: string, dst: string) => {
    try {
      if (fs.existsSync(src)) {
        ensureDir(path.dirname(dst));
        fs.copyFileSync(src, dst);
        fs.unlinkSync(src);
      }
    } catch {
      /* ignore */
    }
  };

  moveFile(docFilePath(fromSetId, doc), docFilePath(toSetId, doc));
  moveFile(coverPath(fromSetId, docId), coverPath(toSetId, docId));
  moveFile(inkPath(fromSetId, docId), inkPath(toSetId, docId));

  const fromEx = listExcerpts(fromSetId);
  const movingEx = fromEx.filter((e) => e.anchor.docId === docId);
  const stayEx = fromEx.filter((e) => e.anchor.docId !== docId);
  if (movingEx.length > 0) {
    const toEx = listExcerpts(toSetId);
    for (const ex of movingEx) {
      let nextCropUrl = ex.cropUrl;
      if (ex.cropUrl) {
        moveFile(cropPath(fromSetId, ex.id), cropPath(toSetId, ex.id));
        nextCropUrl = `/api/studysets/${toSetId}/crops/${ex.id}.png`;
      }
      toEx.push({
        ...ex,
        studySetId: toSetId,
        ...(nextCropUrl ? { cropUrl: nextCropUrl } : {}),
        updatedAt: Date.now(),
      });
    }
    saveExcerpts(fromSetId, stayEx);
    saveExcerpts(toSetId, toEx);
  }

  const fromCards = listFlashcards(fromSetId);
  const movingCards = fromCards.filter((c) => c.anchors.some((a) => a.docId === docId));
  const stayCards = fromCards.filter((c) => !c.anchors.some((a) => a.docId === docId));
  if (movingCards.length > 0) {
    const toCards = listFlashcards(toSetId);
    for (const c of movingCards) {
      toCards.push({
        ...c,
        studySetId: toSetId,
        ...(c.imageUrl
          ? { imageUrl: c.imageUrl.replace(`/studysets/${fromSetId}/`, `/studysets/${toSetId}/`) }
          : {}),
        updatedAt: Date.now(),
      });
    }
    saveFlashcards(fromSetId, stayCards);
    saveFlashcards(toSetId, toCards);
  }

  const fromNotes = listMarkdownNotes(fromSetId);
  if (fromNotes[docId]) {
    const toNotes = listMarkdownNotes(toSetId);
    toNotes[docId] = fromNotes[docId];
    delete fromNotes[docId];
    saveMarkdownNotes(fromSetId, fromNotes);
    saveMarkdownNotes(toSetId, toNotes);
  }

  fromSet.docs = fromSet.docs.filter((d) => d.id !== docId);
  fromSet.updatedAt = Date.now();
  toSet.docs = [...toSet.docs, doc];
  toSet.updatedAt = Date.now();
  saveStudySets(sets);

  return { doc, movedExcerpts: movingEx.length, movedCards: movingCards.length };
}

// ---------------------------------------------------------------------------
// Word Lookup / Vocabulary History
// ---------------------------------------------------------------------------

export function listLookupHistory(): LookupHistoryEntry[] {
  const raw = readJsonSafe<unknown[]>(LOOKUP_HISTORY_FILE, []);
  if (!Array.isArray(raw)) return [];
  const out: LookupHistoryEntry[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const sourceText = asString(item.sourceText).trim();
    const translation = asString(item.translation).trim();
    if (!sourceText || !translation) continue;
    out.push({
      id: asString(item.id) || newId('lkp'),
      sourceText,
      detectedLang: asString(item.detectedLang, 'auto'),
      targetLang: asString(item.targetLang, 'zh-CN'),
      translation,
      ...(typeof item.phonetic === 'string' && item.phonetic ? { phonetic: item.phonetic } : {}),
      ...(Array.isArray(item.definitions)
        ? { definitions: item.definitions as Array<{ pos: string; meanings: string[] }> }
        : {}),
      ...(typeof item.docId === 'string' && item.docId ? { docId: item.docId } : {}),
      ...(typeof item.docTitle === 'string' && item.docTitle ? { docTitle: item.docTitle } : {}),
      ...(typeof item.page === 'number' ? { page: item.page } : {}),
      createdAt: asNumber(item.createdAt) ?? Date.now(),
      ...(item.cardCreated === true ? { cardCreated: true } : {}),
    });
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

export function saveLookupHistory(entries: LookupHistoryEntry[]): void {
  writeJsonAtomic(LOOKUP_HISTORY_FILE, entries.slice(0, 500));
}

export function addLookupHistory(
  entry: Omit<LookupHistoryEntry, 'id' | 'createdAt'>
): LookupHistoryEntry {
  const list = listLookupHistory();
  const key = entry.sourceText.trim().toLowerCase();
  const existing = list.find((e) => e.sourceText.trim().toLowerCase() === key);
  const next: LookupHistoryEntry = {
    ...(existing ? { id: existing.id, cardCreated: existing.cardCreated } : { id: newId('lkp') }),
    ...entry,
    sourceText: entry.sourceText.trim(),
    createdAt: Date.now(),
  };
  const filtered = list.filter((e) => e.sourceText.trim().toLowerCase() !== key);
  saveLookupHistory([next, ...filtered]);
  return next;
}

export function deleteLookupHistory(id: string): boolean {
  const list = listLookupHistory();
  const next = list.filter((e) => e.id !== id);
  if (next.length === list.length) return false;
  saveLookupHistory(next);
  return true;
}

export function markLookupHistoryCardCreated(sourceTexts: string[]): void {
  if (sourceTexts.length === 0) return;
  const set = new Set(sourceTexts.map((s) => s.trim().toLowerCase()));
  const list = listLookupHistory();
  let changed = false;
  for (const item of list) {
    if (set.has(item.sourceText.trim().toLowerCase()) && !item.cardCreated) {
      item.cardCreated = true;
      changed = true;
    }
  }
  if (changed) saveLookupHistory(list);
}

// ---------------------------------------------------------------------------
// Pomodoro Focus Timer Settings & History
// ---------------------------------------------------------------------------

export function loadPomodoroData(): PomodoroData {
  const raw = readJsonSafe<unknown>(POMODORO_FILE, null);
  if (!isRecord(raw)) {
    return { settings: { ...DEFAULT_POMODORO_SETTINGS }, sessions: [] };
  }
  const s = isRecord(raw.settings) ? raw.settings : {};
  const settings: PomodoroSettings = {
    focusMinutes: Math.max(1, Math.min(180, Math.round(asNumber(s.focusMinutes) ?? 25))),
    shortBreakMinutes: Math.max(1, Math.min(60, Math.round(asNumber(s.shortBreakMinutes) ?? 5))),
    longBreakMinutes: Math.max(5, Math.min(60, Math.round(asNumber(s.longBreakMinutes) ?? 15))),
    soundEnabled: s.soundEnabled !== false,
    autoStartBreak: s.autoStartBreak === true,
  };
  const rawSessions = Array.isArray(raw.sessions) ? raw.sessions : [];
  const sessions: PomodoroSession[] = [];
  for (const item of rawSessions) {
    if (!isRecord(item)) continue;
    const durationMinutes = asNumber(item.durationMinutes);
    const completedAt = asNumber(item.completedAt);
    if (!durationMinutes || !completedAt) continue;
    sessions.push({
      id: asString(item.id) || newId('pom'),
      mode: item.mode === 'break' ? 'break' : 'focus',
      durationMinutes,
      ...(typeof item.studySetId === 'string' ? { studySetId: item.studySetId } : {}),
      ...(typeof item.studySetName === 'string' ? { studySetName: item.studySetName } : {}),
      ...(typeof item.docId === 'string' ? { docId: item.docId } : {}),
      ...(typeof item.docTitle === 'string' ? { docTitle: item.docTitle } : {}),
      ...(typeof item.label === 'string' ? { label: item.label } : {}),
      ...(typeof item.excerptsDelta === 'number' ? { excerptsDelta: item.excerptsDelta } : {}),
      ...(typeof item.lookupsDelta === 'number' ? { lookupsDelta: item.lookupsDelta } : {}),
      completedAt,
    });
  }
  sessions.sort((a, b) => b.completedAt - a.completedAt);
  return { settings, sessions: sessions.slice(0, 500) };
}

export function savePomodoroData(data: PomodoroData): void {
  writeJsonAtomic(POMODORO_FILE, {
    settings: data.settings,
    sessions: data.sessions.slice(0, 500),
  });
}

export function updatePomodoroSettings(patch: Partial<PomodoroSettings>): PomodoroData {
  const cur = loadPomodoroData();
  const next: PomodoroData = {
    settings: {
      focusMinutes: Math.max(1, Math.min(180, Math.round(patch.focusMinutes ?? cur.settings.focusMinutes))),
      shortBreakMinutes: Math.max(1, Math.min(60, Math.round(patch.shortBreakMinutes ?? cur.settings.shortBreakMinutes))),
      longBreakMinutes: Math.max(5, Math.min(60, Math.round(patch.longBreakMinutes ?? cur.settings.longBreakMinutes))),
      soundEnabled: patch.soundEnabled ?? cur.settings.soundEnabled,
      autoStartBreak: patch.autoStartBreak ?? cur.settings.autoStartBreak,
    },
    sessions: cur.sessions,
  };
  savePomodoroData(next);
  return next;
}

export function recordPomodoroSession(
  input: Omit<PomodoroSession, 'id' | 'completedAt'> & { completedAt?: number }
): PomodoroSession {
  const cur = loadPomodoroData();
  const session: PomodoroSession = {
    id: newId('pom'),
    ...input,
    completedAt: input.completedAt ?? Date.now(),
  };
  savePomodoroData({
    settings: cur.settings,
    sessions: [session, ...cur.sessions],
  });
  return session;
}

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------

export function dataDir(): string {
  return DATA_DIR;
}

export function isInitialized(): boolean {
  return initialized;
}

export { DAY_MS };
