// StudyReader Express backend: storage API, PDF Range streaming, AI proxy.

import { spawn, type ChildProcess } from 'child_process';
import cors from 'cors';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import os from 'os';
import path from 'path';
import type {
  AiOutlineNode,
  AiQuizQuestion,
  AiSettings,
  BacklinkAnchor,
  DocumentInkData,
  Excerpt,
  Flashcard,
  FlashcardType,
  StudyDoc,
  StudySet,
} from '../shared/types';
import type { Response as ExpressResponse } from 'express';
import {
  DATA_DIR,
  addDoc,
  addLookupHistory,
  coverPath,
  createExcerpt,
  createExcerptsBatch,
  createFlashcard,
  createInitialSm2,
  createStudySet,
  cropPath,
  dataDir,
  deleteDoc,
  deleteExcerpt,
  deleteFlashcard,
  deleteLookupHistory,
  deleteStudySet,
  detectDocFormat,
  docFilePath,
  getInk,
  getStudySet,
  initStorage,
  isRecord,
  listExcerpts,
  listFlashcards,
  listLookupHistory,
  listMarkdownNotes,
  listStudySets,
  loadAiSettings,
  loadPomodoroData,
  markLookupHistoryCardCreated,
  moveDocBetweenStudySets,
  newId,
  normalizeFlashcard,
  pdfPath,
  recordPomodoroSession,
  safeJoin,
  saveAiSettings,
  saveFlashcards,
  saveInk,
  updateDoc,
  updateExcerpt,
  updateFlashcard,
  updatePomodoroSettings,
  updateStudySet,
  upsertMarkdownNote,
} from './storage';
import { runStudyAgent } from './aiAgent';
import {
  loadSyncSettings,
  runWebDavSync,
  saveSyncSettings,
  testWebDavConnection,
} from './webdavSync';
import {
  buildGoogleAuthUrl,
  disconnectGoogleDrive,
  exchangeGoogleAuthCode,
  importDriveFolder,
  importSingleDriveFile,
  listGoogleDriveItems,
  loadGoogleDriveSettings,
  loadLocalStudyCompanion,
  runGoogleDriveSync,
  saveGoogleDriveSettings,
  saveLocalStudyCompanion,
} from './googleDrive';
import { extractEpubCover, parseDocumentToChapters } from './docParser';

const PORT = Number(process.env.PORT) || 3456;
const VITE_PORT = 5173;

initStorage();

const app = express();
app.use(cors());
// 50mb payload limit: high-res crop base64 images and large ink-stroke saves.
app.use(express.json({ limit: '50mb' }));

// Incoming PDFs are held in memory, then written to pdfs/<docId>.pdf by the route.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 500 * 1024 * 1024 },
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fail(res: Response, status: number, error: string): void {
  res.status(status).json({ error });
}

/** Wrap an async handler so thrown/rejected errors reach the error middleware. */
function ah(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<void> | void
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

/**
 * Multer decodes multipart filename headers as latin1, which mangles UTF-8
 * Chinese filenames. Re-interpret the raw bytes as UTF-8 when that yields a
 * sane result; keep the original otherwise.
 */
function fixFilenameEncoding(original: string): string {
  const raw = original || '';
  if (!raw) return '未命名.pdf';
  try {
    const decoded = Buffer.from(raw, 'latin1').toString('utf8');
    // Replacement characters mean the bytes were not valid UTF-8 (e.g. already fixed).
    if (decoded.includes('\uFFFD')) return raw;
    // If the raw string already contains non-latin1 chars (already decoded), keep it.
    const roundTrip = Buffer.from(decoded, 'utf8').toString('latin1');
    if (roundTrip !== raw) return raw;
    return decoded;
  } catch {
    return raw;
  }
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/**
 * Express 4 + @types/express@5 types route params as string | string[].
 * Route patterns here never repeat a param, so coerce to a single string.
 */
function param(value: unknown): string {
  return Array.isArray(value) ? String(value[0] ?? '') : String(value ?? '');
}

/**
 * Sends a file with full HTTP Range (206 Partial Content) support.
 * Used for both PDFs and crop images.
 */
function sendFileWithRanges(
  req: Request,
  res: Response,
  filePath: string,
  contentType: string
): void {
  if (!fs.existsSync(filePath)) {
    fail(res, 404, '文件不存在');
    return;
  }
  const stat = fs.statSync(filePath);
  if (stat.isDirectory()) {
    fail(res, 404, '文件不存在');
    return;
  }
  const total = stat.size;

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-cache');

  const rangeHeader = req.headers.range;
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`);
      res.end();
      return;
    }
    const [, startStr, endStr] = match;
    let start: number;
    let end: number;
    if (startStr === '' && endStr === '') {
      res.status(416).setHeader('Content-Range', `bytes */${total}`);
      res.end();
      return;
    }
    if (startStr === '') {
      // Suffix range: last N bytes.
      const suffixLen = Number(endStr);
      start = Math.max(0, total - suffixLen);
      end = total - 1;
    } else {
      start = Number(startStr);
      end = endStr === '' ? total - 1 : Math.min(Number(endStr), total - 1);
    }
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      start > end ||
      start >= total
    ) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`);
      res.end();
      return;
    }
    const chunkSize = end - start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', String(chunkSize));
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(filePath, { start, end });
    stream.on('error', (err) => {
      console.error('[pdf] stream error', err);
      if (!res.headersSent) fail(res, 500, '读取文件失败');
      else res.end();
    });
    stream.pipe(res);
    return;
  }

  res.status(200);
  res.setHeader('Content-Length', String(total));
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  stream.on('error', (err) => {
    console.error('[pdf] stream error', err);
    if (!res.headersSent) fail(res, 500, '读取文件失败');
    else res.end();
  });
  stream.pipe(res);
}

// ---------------------------------------------------------------------------
// JSON extraction from LLM output
// ---------------------------------------------------------------------------

/**
 * Extracts a JSON value from raw model output that may contain markdown code
 * fences, leading/trailing prose, or trailing commas. Returns null if nothing
 * parseable can be recovered.
 */
export function extractJson(raw: string): unknown {
  if (typeof raw !== 'string') return null;
  let text = raw.trim();
  if (!text) return null;

  // 1. Prefer fenced code block content: ```json ... ``` or ``` ... ```
  const fence = /```(?:json|JSON)?\s*([\s\S]*?)```/.exec(text);
  if (fence) {
    const inner = fence[1].trim();
    const parsedInner = tryParse(inner);
    if (parsedInner !== undefined) return parsedInner;
    // Fall through and scan the whole text if the inner block is malformed.
  }

  // 2. Direct parse of the whole text.
  const direct = tryParse(text);
  if (direct !== undefined) return direct;

  // 3. Scan for a balanced top-level object or array, respecting strings.
  const candidates = findJsonCandidates(text);
  // Prefer array/object candidates in document order; try each.
  for (const candidate of candidates) {
    const parsed = tryParse(candidate);
    if (parsed !== undefined) return parsed;
  }
  for (const candidate of candidates) {
    const repaired = candidate
      .replace(/,\s*([}\]])/g, '$1') // trailing commas
      .replace(/^\uFEFF/, '');
    const parsed = tryParse(repaired);
    if (parsed !== undefined) return parsed;
  }
  return null;
}

function tryParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Finds balanced {...} / [...] substrings in text, outside strings. */
function findJsonCandidates(text: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch !== '{' && ch !== '[') continue;
    const end = findBalancedEnd(text, i);
    if (end !== -1) {
      out.push(text.slice(i, end + 1));
      i = end;
    }
  }
  return out;
}

function findBalancedEnd(text: string, start: number): number {
  const stack: string[] = [];
  let inString = false;
  let escape = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escape) {
        escape = false;
      } else if (ch === '\\') {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{' || ch === '[') {
      stack.push(ch);
    } else if (ch === '}' || ch === ']') {
      const expected = ch === '}' ? '{' : '[';
      if (stack.length === 0 || stack[stack.length - 1] !== expected) return -1;
      stack.pop();
      if (stack.length === 0) return i;
    }
  }
  return -1;
}

// ---------------------------------------------------------------------------
// AI client (OpenAI-compatible chat completions via native fetch)
// ---------------------------------------------------------------------------

interface ChatContentPart {
  type: 'text' | 'image_url';
  text?: string;
  image_url?: { url: string };
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ChatContentPart[];
}

interface ChatResult {
  content: string;
  raw: unknown;
}

async function resolveAiConfig(): Promise<{ settings: AiSettings; endpoint: string }> {
  const settings = loadAiSettings();
  const baseUrl = (settings.baseUrl || '').trim();
  if (!baseUrl) {
    throw new HttpError(
      400,
      '尚未配置 AI 接口地址：请先在「AI 设置」中填写 baseUrl（例如 https://api.deepseek.com/v1 或 http://127.0.0.1:8080/v1）。'
    );
  }
  return {
    settings,
    endpoint: `${baseUrl.replace(/\/$/, '')}/chat/completions`,
  };
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function extractReasoningContent(raw: unknown): string {
  if (!isRecord(raw)) return '';
  const choices = raw.choices;
  if (!Array.isArray(choices) || choices.length === 0) return '';
  const first = choices[0];
  if (!isRecord(first)) return '';
  const message = first.message;
  if (isRecord(message)) {
    if (typeof message.reasoning_content === 'string') return message.reasoning_content;
    if (typeof message.reasoning === 'string') return message.reasoning;
  }
  return '';
}

async function chatCompletion(
  messages: ChatMessage[],
  opts: {
    model?: string;
    temperature?: number;
    maxTokens?: number;
    json?: boolean;
    reasoningEffort?: 'none' | 'low' | 'high' | 'max';
  } = {}
): Promise<ChatResult & { reasoning?: string }> {
  const { settings, endpoint } = await resolveAiConfig();
  const model = (opts.model || settings.model || 'deepseek-flash').trim();
  const isDeepSeek = /deepseek/i.test(endpoint) || /deepseek/i.test(model);

  const buildBody = (withThinking: boolean): Record<string, unknown> => {
    const body: Record<string, unknown> = {
      model,
      messages,
      stream: false,
    };
    const effort = withThinking && isDeepSeek ? opts.reasoningEffort : undefined;
    if (effort === 'none') {
      body.thinking = { type: 'disabled' };
      body.reasoning_effort = 'none';
      body.temperature = opts.temperature ?? 0.4;
    } else if (effort) {
      body.thinking = { type: 'enabled' };
      body.reasoning_effort = effort;
    } else {
      body.temperature = opts.temperature ?? 0.4;
    }
    if (opts.maxTokens) body.max_tokens = opts.maxTokens;
    if (opts.json) body.response_format = { type: 'json_object' };
    return body;
  };

  const doFetch = async (withThinking: boolean) =>
    fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {}),
      },
      body: JSON.stringify(buildBody(withThinking)),
    });

  let response: Awaited<ReturnType<typeof fetch>>;
  try {
    response = await doFetch(Boolean(opts.reasoningEffort));
    if (response.status === 400 && isDeepSeek && opts.reasoningEffort) {
      // Transparently retry without thinking params if proxy/model rejects them
      response = await doFetch(false);
    }
  } catch (err) {
    throw new HttpError(
      502,
      `无法连接到 AI 接口（${endpoint}）：${err instanceof Error ? err.message : String(err)}`
    );
  }

  const text = await response.text();
  if (!response.ok) {
    let detail = text.slice(0, 500);
    try {
      const parsed = JSON.parse(text);
      detail =
        (isRecord(parsed) && isRecord(parsed.error) && typeof parsed.error.message === 'string'
          ? parsed.error.message
          : detail) || detail;
    } catch {
      /* keep raw snippet */
    }
    throw new HttpError(response.status === 401 || response.status === 403 ? 502 : 502,
      `AI 接口返回错误（HTTP ${response.status}）：${detail || '无详细信息'}`
    );
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new HttpError(502, `AI 接口返回了无法解析的响应：${text.slice(0, 300)}`);
  }

  const content = extractChatContent(raw);
  const reasoning = extractReasoningContent(raw).trim() || undefined;
  if (!content.trim()) {
    throw new HttpError(502, 'AI 接口返回了空内容，请检查模型名称与接口地址是否正确。');
  }
  return { content, raw, reasoning };
}

function extractChatContent(raw: unknown): string {
  if (!isRecord(raw)) return '';
  const choices = raw.choices;
  if (!Array.isArray(choices) || choices.length === 0) return '';
  const first = choices[0];
  if (!isRecord(first)) return '';
  const message = first.message;
  if (isRecord(message)) {
    const content = message.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content
        .map((part) => {
          if (typeof part === 'string') return part;
          if (isRecord(part) && typeof part.text === 'string') return part.text;
          return '';
        })
        .join('');
    }
  }
  // Some compatible servers use `text` instead of `message.content`.
  if (typeof first.text === 'string') return first.text;
  return '';
}

function imagePart(dataUrl: string): ChatContentPart {
  return { type: 'image_url', image_url: { url: dataUrl } };
}

// ---------------------------------------------------------------------------
// Shared anchors / prompt helpers
// ---------------------------------------------------------------------------

function anchorFromExcerpt(excerpt: Excerpt): BacklinkAnchor {
  return {
    docId: excerpt.anchor.docId,
    docTitle: excerpt.anchor.docTitle || excerpt.anchor.docId,
    page: excerpt.anchor.page,
    ...(excerpt.anchor.rect ? { rect: excerpt.anchor.rect } : {}),
  };
}

function dedupeAnchors(anchors: BacklinkAnchor[]): BacklinkAnchor[] {
  const seen = new Set<string>();
  const out: BacklinkAnchor[] = [];
  for (const anchor of anchors) {
    const key = `${anchor.docId}|${anchor.page}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(anchor);
  }
  return out;
}

function excerptLine(excerpt: Excerpt): string {
  const doc = excerpt.anchor.docTitle || excerpt.anchor.docId;
  const text = (excerpt.text || excerpt.comment || '').replace(/\s+/g, ' ').trim();
  return `- [摘录ID: ${excerpt.id}] 来源：《${doc}》第 ${excerpt.anchor.page} 页：${text || '（图片摘录，无文字）'}`;
}

function pickExcerpts(setId: string, excerptIds: unknown): Excerpt[] {
  const all = listExcerpts(setId);
  const ids = Array.isArray(excerptIds) ? excerptIds.filter((v): v is string => typeof v === 'string') : [];
  if (ids.length === 0) {
    throw new HttpError(400, '请至少选择一条摘录。');
  }
  const wanted = new Set(ids);
  const selected = all.filter((e) => wanted.has(e.id));
  if (selected.length === 0) {
    throw new HttpError(404, '所选摘录不存在。');
  }
  return selected;
}

// ===========================================================================
// Routes
// ===========================================================================

// ---------------------------------------------------------------------------
// Info
// ---------------------------------------------------------------------------

app.get('/api/info', (_req, res) => {
  const lanUrls: string[] = [];
  const interfaces = os.networkInterfaces();
  for (const infos of Object.values(interfaces)) {
    if (!infos) continue;
    for (const info of infos) {
      const family = String(info.family);
      if (family !== 'IPv4' && family !== '4') continue;
      if (info.internal) continue;
      const address = info.address;
      if (!address || address.startsWith('127.') || address.startsWith('169.254.')) continue;
      lanUrls.push(`http://${address}:${VITE_PORT}`);
      lanUrls.push(`http://${address}:${PORT}`);
    }
  }
  res.json({ port: PORT, lanUrls, dataDir: dataDir() });
});

// ---------------------------------------------------------------------------
// StudySets
// ---------------------------------------------------------------------------

app.get('/api/studysets', (_req, res) => {
  res.json(listStudySets());
});

app.post('/api/studysets', (req, res) => {
  const body = isRecord(req.body) ? req.body : {};
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) {
    fail(res, 400, '学习集名称不能为空。');
    return;
  }
  const description = typeof body.description === 'string' ? body.description : '';
  res.status(201).json(createStudySet(name, description));
});

app.patch('/api/studysets/:setId', (req, res) => {
  const body = isRecord(req.body) ? req.body : {};
  const patch: Partial<Pick<StudySet, 'name' | 'description'>> = {};
  if (typeof body.name === 'string') patch.name = body.name;
  if (typeof body.description === 'string') patch.description = body.description;
  const updated = updateStudySet(req.params.setId, patch);
  if (!updated) {
    fail(res, 404, '学习集不存在。');
    return;
  }
  res.json(updated);
});

app.delete('/api/studysets/:setId', (req, res) => {
  if (!deleteStudySet(req.params.setId)) {
    fail(res, 404, '学习集不存在。');
    return;
  }
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// Docs
// ---------------------------------------------------------------------------

app.post(
  '/api/studysets/:setId/docs',
  upload.single('file'),
  ah(async (req, res) => {
    const setId = param(req.params.setId);
    const set = getStudySet(setId);
    if (!set) {
      fail(res, 404, '学习集不存在。');
      return;
    }
    const file = req.file;
    if (!file) {
      fail(res, 400, '未收到文件，请通过表单字段 file 上传文档。');
      return;
    }
    const originalName = fixFilenameEncoding(file.originalname);
    const format = detectDocFormat(originalName);
    const doc = addDoc(setId, {
      originalName,
      size: file.size,
      format,
      title: originalName.replace(/\.(pdf|epub|docx|md|markdown|txt|html|htm)$/i, ''),
    });
    if (!doc) {
      fail(res, 404, '学习集不存在。');
      return;
    }
    const target = docFilePath(setId, doc);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.buffer);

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
        // parse lazily on open
      }
    }

    res.status(201).json(finalDoc);
  })
);

const SUPPORTED_IMPORT_EXT_RE = /\.(pdf|epub|docx|md|markdown|txt|html|htm)$/i;
const MAX_DIR_IMPORT_FILES = 500;
const MAX_DIR_SCAN_DEPTH = 6;

function collectSupportedFilesInDir(
  rootDir: string,
  pdfOnly: boolean,
  recursive: boolean
): string[] {
  const results: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > MAX_DIR_SCAN_DEPTH || results.length >= MAX_DIR_IMPORT_FILES) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) =>
      a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' })
    );
    for (const entry of entries) {
      if (results.length >= MAX_DIR_IMPORT_FILES) break;
      const name = entry.name;
      if (!name || name.startsWith('.') || name.startsWith('~$')) continue;
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(dir, name);
      if (entry.isDirectory()) {
        if (recursive && name !== 'node_modules' && name !== '.git') {
          walk(fullPath, depth + 1);
        }
      } else if (entry.isFile()) {
        const matched = pdfOnly ? /\.pdf$/i.test(name) : SUPPORTED_IMPORT_EXT_RE.test(name);
        if (matched) results.push(fullPath);
      }
    }
  };
  walk(rootDir, 0);
  return results;
}

async function importLocalFilesIntoStudySet(
  setId: string,
  filePaths: string[]
): Promise<{ added: StudyDoc[]; skipped: number }> {
  const set = getStudySet(setId);
  if (!set) throw new HttpError(404, '学习集不存在。');
  const existingKeys = new Set(
    set.docs.map((d) => `${(d.filename || '').toLowerCase()}|${d.size || 0}`)
  );
  const added: StudyDoc[] = [];
  let skipped = 0;

  for (const srcPath of filePaths) {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(srcPath);
      if (!stat.isFile()) continue;
    } catch {
      continue;
    }
    const originalName = path.basename(srcPath);
    const dedupeKey = `${originalName.toLowerCase()}|${stat.size}`;
    if (existingKeys.has(dedupeKey)) {
      skipped += 1;
      continue;
    }
    const format = detectDocFormat(originalName);
    const doc = addDoc(setId, {
      originalName,
      size: stat.size,
      format,
      title: originalName.replace(SUPPORTED_IMPORT_EXT_RE, ''),
    });
    if (!doc) continue;

    const target = docFilePath(setId, doc);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(srcPath, target);
    existingKeys.add(dedupeKey);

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
        // parse lazily on open
      }
    }
    added.push(finalDoc);
  }
  return { added, skipped };
}

app.post(
  '/api/studysets/import-directory',
  ah(async (req, res) => {
    const body = isRecord(req.body) ? req.body : {};
    const dirPath = typeof body.dirPath === 'string' ? body.dirPath.trim() : '';
    const pdfOnly = body.pdfOnly === true;
    const recursive = body.recursive !== false;
    if (!dirPath) {
      fail(res, 400, '请提供有效的文件夹路径。');
      return;
    }
    if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) {
      fail(res, 400, '所选文件夹不存在或无法访问。');
      return;
    }
    const files = collectSupportedFilesInDir(dirPath, pdfOnly, recursive);
    if (files.length === 0) {
      fail(res, 400, pdfOnly ? '该文件夹中没有找到 PDF 文档。' : '该文件夹中没有找到受支持的文档。');
      return;
    }
    const dirName = path.basename(path.resolve(dirPath)) || '';
    const firstDocName = path.basename(files[0]).replace(SUPPORTED_IMPORT_EXT_RE, '').trim();
    const customName = typeof body.name === 'string' ? body.name.trim() : '';
    const finalName = customName || dirName || firstDocName || '未命名学习集';

    const created = createStudySet(finalName, '');
    const { added, skipped } = await importLocalFilesIntoStudySet(created.id, files);
    const updatedSet = getStudySet(created.id) ?? { ...created, docs: added };
    res.status(201).json({ studySet: updatedSet, added, skipped, dirName: dirName || finalName });
  })
);

app.post(
  '/api/studysets/:setId/import-directory',
  ah(async (req, res) => {
    const setId = param(req.params.setId);
    const existing = getStudySet(setId);
    if (!existing) {
      fail(res, 404, '学习集不存在。');
      return;
    }
    const body = isRecord(req.body) ? req.body : {};
    const dirPath = typeof body.dirPath === 'string' ? body.dirPath.trim() : '';
    const pdfOnly = body.pdfOnly === true;
    const recursive = body.recursive !== false;
    if (!dirPath) {
      fail(res, 400, '请提供有效的文件夹路径。');
      return;
    }
    if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) {
      fail(res, 400, '所选文件夹不存在或无法访问。');
      return;
    }
    const files = collectSupportedFilesInDir(dirPath, pdfOnly, recursive);
    if (files.length === 0) {
      fail(res, 400, pdfOnly ? '该文件夹中没有找到 PDF 文档。' : '该文件夹中没有找到受支持的文档。');
      return;
    }
    const dirName = path.basename(path.resolve(dirPath)) || dirPath;
    const wasEmptyGeneric =
      existing.docs.length === 0 &&
      /^(未命名学习集|新建学习集|默认学习集)$/.test(existing.name.trim());
    const { added, skipped } = await importLocalFilesIntoStudySet(setId, files);
    if (wasEmptyGeneric && added.length > 0 && dirName) {
      updateStudySet(setId, { name: dirName });
    }
    const updatedSet = getStudySet(setId) ?? existing;
    res.status(201).json({ studySet: updatedSet, added, skipped, dirName });
  })
);

app.patch('/api/studysets/:setId/docs/:docId', (req, res) => {
  const body = isRecord(req.body) ? req.body : {};
  const patch: Partial<
    Pick<StudyDoc, 'title' | 'lastPage' | 'lastScrollFraction' | 'lastReadAt' | 'progressUpdatedAt' | 'readSeconds' | 'pageCount'>
  > = {};
  if (typeof body.title === 'string') patch.title = body.title;
  if (typeof body.lastPage === 'number') patch.lastPage = body.lastPage;
  if (typeof body.lastScrollFraction === 'number') patch.lastScrollFraction = body.lastScrollFraction;
  if (typeof body.lastReadAt === 'number') patch.lastReadAt = body.lastReadAt;
  if (typeof body.progressUpdatedAt === 'number') patch.progressUpdatedAt = body.progressUpdatedAt;
  if (typeof body.readSeconds === 'number') patch.readSeconds = body.readSeconds;
  if (typeof body.pageCount === 'number') patch.pageCount = body.pageCount;
  const updated = updateDoc(req.params.setId, req.params.docId, patch);
  if (!updated) {
    fail(res, 404, '文档不存在。');
    return;
  }
  res.json(updated);
});

app.delete('/api/studysets/:setId/docs/:docId', (req, res) => {
  if (!deleteDoc(req.params.setId, req.params.docId)) {
    fail(res, 404, '文档不存在。');
    return;
  }
  res.status(204).end();
});

app.get('/api/studysets/:setId/docs/:docId/file', (req, res) => {
  const set = getStudySet(req.params.setId);
  if (!set) {
    fail(res, 404, '学习集不存在。');
    return;
  }
  const doc = set.docs.find((d) => d.id === req.params.docId);
  if (!doc) {
    fail(res, 404, '文档不存在。');
    return;
  }
  try {
    sendFileWithRanges(req, res, pdfPath(req.params.setId, req.params.docId), 'application/pdf');
  } catch (err) {
    fail(res, 400, err instanceof Error ? err.message : '非法请求');
  }
});

app.head('/api/studysets/:setId/docs/:docId/file', (req, res) => {
  const set = getStudySet(req.params.setId);
  if (!set) {
    fail(res, 404, '学习集不存在。');
    return;
  }
  const doc = set.docs.find((d) => d.id === req.params.docId);
  if (!doc) {
    fail(res, 404, '文档不存在。');
    return;
  }
  try {
    sendFileWithRanges(req, res, pdfPath(req.params.setId, req.params.docId), 'application/pdf');
  } catch (err) {
    fail(res, 400, err instanceof Error ? err.message : '非法请求');
  }
});

// Parsed reflowable content for EPUB / DOCX / Markdown / TXT / HTML
app.get(
  '/api/studysets/:setId/docs/:docId/content',
  ah(async (req, res) => {
    const setId = param(req.params.setId);
    const docId = param(req.params.docId);
    const set = getStudySet(setId);
    if (!set) {
      fail(res, 404, '学习集不存在。');
      return;
    }
    const doc = set.docs.find((d) => d.id === docId);
    if (!doc) {
      fail(res, 404, '文档不存在。');
      return;
    }
    const fmt = doc.format ?? detectDocFormat(doc.filename);
    const filePath = docFilePath(setId, doc);
    if (!fs.existsSync(filePath)) {
      fail(res, 404, '原始文档文件不存在。');
      return;
    }
    const parsed = await parseDocumentToChapters(filePath, fmt, doc.title || doc.filename);
    res.json(parsed);
  })
);

// Extracted cover image (e.g. EPUB real cover)
app.get('/api/studysets/:setId/docs/:docId/cover', (req, res) => {
  const { setId, docId } = req.params;
  const set = getStudySet(setId);
  if (!set) {
    fail(res, 404, '学习集不存在。');
    return;
  }
  const fp = coverPath(setId, docId);
  if (!fs.existsSync(fp)) {
    fail(res, 404, '无封面图');
    return;
  }
  res.sendFile(fp);
});

// ---------------------------------------------------------------------------
// Excerpts
// ---------------------------------------------------------------------------

app.get('/api/studysets/:setId/excerpts', (req, res) => {
  const set = getStudySet(req.params.setId);
  if (!set) {
    fail(res, 404, '学习集不存在。');
    return;
  }
  res.json(listExcerpts(req.params.setId));
});

app.post('/api/studysets/:setId/excerpts', (req, res) => {
  const setId = req.params.setId;
  if (!getStudySet(setId)) {
    fail(res, 404, '学习集不存在。');
    return;
  }
  const body = isRecord(req.body) ? req.body : {};
  const excerpt = createExcerpt(setId, body);
  if (!excerpt) {
    fail(res, 400, '摘录缺少合法的 anchor（至少需要 docId 与 page）。');
    return;
  }
  res.status(201).json(excerpt);
});

app.post('/api/studysets/:setId/excerpts/batch', (req, res) => {
  const setId = req.params.setId;
  if (!getStudySet(setId)) {
    fail(res, 404, '学习集不存在。');
    return;
  }
  const body = isRecord(req.body) ? req.body : {};
  const rawNodes = Array.isArray(body.nodes) ? body.nodes : [];
  if (rawNodes.length === 0) {
    fail(res, 400, '没有可导入的脑图节点。');
    return;
  }
  const replaceDocId =
    typeof body.replaceDocId === 'string' && body.replaceDocId.trim()
      ? body.replaceDocId.trim()
      : null;
  const replaceAllInSet = body.replaceAllInSet === true;
  const created = createExcerptsBatch(
    setId,
    rawNodes.filter((n): n is Record<string, unknown> => isRecord(n)),
    { replaceDocId, replaceAllInSet }
  );
  res.status(201).json({ created, allExcerpts: listExcerpts(setId) });
});

// ---------------------------------------------------------------------------
// Markdown Notes (bound to Study Set 'set' or individual docId)
// ---------------------------------------------------------------------------

app.get('/api/studysets/:setId/markdown-notes', (req, res) => {
  const setId = req.params.setId;
  if (!getStudySet(setId)) {
    fail(res, 404, '学习集不存在。');
    return;
  }
  res.json(listMarkdownNotes(setId));
});

app.put('/api/studysets/:setId/markdown-notes/:scopeKey', (req, res) => {
  const setId = req.params.setId;
  if (!getStudySet(setId)) {
    fail(res, 404, '学习集不存在。');
    return;
  }
  const body = isRecord(req.body) ? req.body : {};
  const content = typeof body.content === 'string' ? body.content : '';
  const saved = upsertMarkdownNote(setId, req.params.scopeKey, content);
  res.json(saved);
});

app.patch('/api/studysets/:setId/excerpts/:excerptId', (req, res) => {
  const setId = req.params.setId;
  if (!getStudySet(setId)) {
    fail(res, 404, '学习集不存在。');
    return;
  }
  const body = isRecord(req.body) ? req.body : {};
  const updated = updateExcerpt(setId, req.params.excerptId, body);
  if (!updated) {
    fail(res, 404, '摘录不存在。');
    return;
  }
  res.json(updated);
});

app.delete('/api/studysets/:setId/excerpts/:excerptId', (req, res) => {
  const setId = req.params.setId;
  if (!getStudySet(setId)) {
    fail(res, 404, '学习集不存在。');
    return;
  }
  if (!deleteExcerpt(setId, req.params.excerptId)) {
    fail(res, 404, '摘录不存在。');
    return;
  }
  res.status(204).end();
});

app.get('/api/studysets/:setId/crops/:filename', (req, res) => {
  const set = getStudySet(req.params.setId);
  if (!set) {
    fail(res, 404, '学习集不存在。');
    return;
  }
  try {
    const filePath = safeJoin(path.join(DATA_DIR, 'studysets', req.params.setId, 'crops'), req.params.filename);
    sendFileWithRanges(req, res, filePath, 'image/png');
  } catch (err) {
    fail(res, 400, err instanceof Error ? err.message : '非法请求');
  }
});

// ---------------------------------------------------------------------------
// Ink
// ---------------------------------------------------------------------------

app.get('/api/studysets/:setId/docs/:docId/ink', (req, res) => {
  const { setId, docId } = req.params;
  const set = getStudySet(setId);
  if (!set) {
    fail(res, 404, '学习集不存在。');
    return;
  }
  if (!set.docs.some((d) => d.id === docId)) {
    fail(res, 404, '文档不存在。');
    return;
  }
  res.json(getInk(setId, docId));
});

app.put('/api/studysets/:setId/docs/:docId/ink', (req, res) => {
  const { setId, docId } = req.params;
  const set = getStudySet(setId);
  if (!set) {
    fail(res, 404, '学习集不存在。');
    return;
  }
  if (!set.docs.some((d) => d.id === docId)) {
    fail(res, 404, '文档不存在。');
    return;
  }
  const ink = isRecord(req.body) ? (req.body as DocumentInkData) : {};
  saveInk(setId, docId, ink);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Flashcards
// ---------------------------------------------------------------------------

app.get('/api/studysets/:setId/flashcards', (req, res) => {
  if (!getStudySet(req.params.setId)) {
    fail(res, 404, '学习集不存在。');
    return;
  }
  res.json(listFlashcards(req.params.setId));
});

app.post('/api/studysets/:setId/flashcards/batch', (req, res) => {
  const setId = req.params.setId;
  if (!getStudySet(setId)) {
    fail(res, 404, '学习集不存在。');
    return;
  }
  const body = isRecord(req.body) ? req.body : {};
  const rawCards = Array.isArray(body.cards) ? body.cards : [];
  if (rawCards.length === 0) {
    fail(res, 400, '缺少 cards 数组。');
    return;
  }
  const now = Date.now();
  const existing = listFlashcards(setId);
  const created: Flashcard[] = [];
  for (const item of rawCards.slice(0, 500)) {
    if (!isRecord(item)) continue;
    const front = typeof item.front === 'string' ? item.front.trim() : '';
    const back = typeof item.back === 'string' ? item.back.trim() : '';
    if (!front || !back) continue;
    const type: FlashcardType =
      item.type === 'cloze' || item.type === 'occlusion' ? item.type : 'qa';
    const card = normalizeFlashcard(
      {
        id: newId('card'),
        studySetId: setId,
        type,
        front,
        back,
        anchors: Array.isArray(item.anchors) ? item.anchors : [],
        tags: Array.isArray(item.tags) ? item.tags : ['NotebookLM'],
        sm2: createInitialSm2(now),
        createdAt: now,
        updatedAt: now,
      },
      setId
    );
    if (card) created.push(card);
  }
  if (created.length === 0) {
    fail(res, 400, '没有有效的闪卡可导入。');
    return;
  }
  existing.push(...created);
  saveFlashcards(setId, existing);
  res.status(201).json({ cards: created });
});

app.post('/api/studysets/:setId/flashcards', (req, res) => {
  const setId = req.params.setId;
  if (!getStudySet(setId)) {
    fail(res, 404, '学习集不存在。');
    return;
  }
  const body = isRecord(req.body) ? req.body : {};
  const card = createFlashcard(setId, body);
  if (!card) {
    fail(res, 400, '闪卡数据无效。');
    return;
  }
  res.status(201).json(card);
});

app.patch('/api/studysets/:setId/flashcards/:cardId', (req, res) => {
  const setId = req.params.setId;
  if (!getStudySet(setId)) {
    fail(res, 404, '学习集不存在。');
    return;
  }
  const body = isRecord(req.body) ? req.body : {};
  const updated = updateFlashcard(setId, req.params.cardId, body);
  if (!updated) {
    fail(res, 404, '闪卡不存在。');
    return;
  }
  res.json(updated);
});

app.delete('/api/studysets/:setId/flashcards/:cardId', (req, res) => {
  const setId = req.params.setId;
  if (!getStudySet(setId)) {
    fail(res, 404, '学习集不存在。');
    return;
  }
  if (!deleteFlashcard(setId, req.params.cardId)) {
    fail(res, 404, '闪卡不存在。');
    return;
  }
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// AI settings
// ---------------------------------------------------------------------------

app.get('/api/settings/ai', (_req, res) => {
  res.json(loadAiSettings());
});

app.put('/api/settings/ai', (req, res) => {
  const body = isRecord(req.body) ? req.body : {};
  // Storage normalizes partial payloads and fills defaults.
  const settings = saveAiSettings({
    baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : '',
    apiKey: typeof body.apiKey === 'string' ? body.apiKey : '',
    model: typeof body.model === 'string' ? body.model : '',
    visionModel: typeof body.visionModel === 'string' ? body.visionModel : '',
  });
  res.json(settings);
});

// ---------------------------------------------------------------------------
// AI proxy endpoints
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Local Offline OCR Engine (Resident Python RapidOCR PP-OCRv6 · 0 VRAM)
// ---------------------------------------------------------------------------

const OCR_WORKER_SCRIPT = path.resolve(process.cwd(), 'server', 'ocr_worker.py');

interface OcrPending {
  resolve: (val: { text: string; elapsedMs: number }) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

let ocrWorkerProc: ChildProcess | null = null;
let ocrWorkerReady: Promise<void> | null = null;
let ocrStdoutBuf = '';
let ocrReqSeq = 0;
const ocrPendingMap = new Map<string, OcrPending>();

function rejectAllOcrPending(reason: string) {
  for (const [id, p] of ocrPendingMap.entries()) {
    clearTimeout(p.timer);
    p.reject(new Error(reason));
    ocrPendingMap.delete(id);
  }
}

function ensureOcrWorker(): Promise<void> {
  if (ocrWorkerProc && ocrWorkerProc.exitCode === null && ocrWorkerReady) {
    return ocrWorkerReady;
  }
  if (!fs.existsSync(OCR_WORKER_SCRIPT)) {
    return Promise.reject(new Error('未找到本地 OCR 脚本 server/ocr_worker.py'));
  }

  ocrStdoutBuf = '';
  const proc = spawn('python', ['-u', OCR_WORKER_SCRIPT], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, PYTHONUTF8: '1' },
    windowsHide: true,
  });
  ocrWorkerProc = proc;

  let resolveReady!: () => void;
  let rejectReady!: (err: Error) => void;
  let readySettled = false;

  const readyPromise = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  ocrWorkerReady = readyPromise;

  const readyTimer = setTimeout(() => {
    if (!readySettled) {
      readySettled = true;
      rejectReady(new Error('本地 RapidOCR 引擎启动超时'));
    }
  }, 25_000);

  proc.stdout?.on('data', (chunk: Buffer) => {
    ocrStdoutBuf += chunk.toString('utf8');
    let nlIdx: number;
    while ((nlIdx = ocrStdoutBuf.indexOf('\n')) !== -1) {
      const rawLine = ocrStdoutBuf.slice(0, nlIdx).trim();
      ocrStdoutBuf = ocrStdoutBuf.slice(nlIdx + 1);
      if (!rawLine) continue;
      try {
        const msg = JSON.parse(rawLine) as Record<string, unknown>;
        if (msg.ready === true) {
          if (!readySettled) {
            readySettled = true;
            clearTimeout(readyTimer);
            resolveReady();
          }
          continue;
        }
        const id = typeof msg.id === 'string' ? msg.id : '';
        const pending = ocrPendingMap.get(id);
        if (!pending) continue;
        ocrPendingMap.delete(id);
        clearTimeout(pending.timer);
        if (msg.ok) {
          pending.resolve({
            text: typeof msg.text === 'string' ? msg.text : '',
            elapsedMs: typeof msg.elapsedMs === 'number' ? msg.elapsedMs : 0,
          });
        } else {
          pending.reject(new Error(typeof msg.error === 'string' ? msg.error : '本地 OCR 识别失败'));
        }
      } catch {
        // Ignore non-JSON stray lines
      }
    }
  });

  proc.stderr?.on('data', (chunk: Buffer) => {
    const s = chunk.toString('utf8').trim();
    if (s && s.includes('[ocr_worker]')) console.log(s);
  });

  proc.once('error', (err) => {
    clearTimeout(readyTimer);
    if (!readySettled) {
      readySettled = true;
      rejectReady(new Error(`启动 Python RapidOCR 失败：${err.message}`));
    }
    if (ocrWorkerProc === proc) {
      ocrWorkerProc = null;
      ocrWorkerReady = null;
    }
    rejectAllOcrPending(`本地 OCR 进程异常：${err.message}`);
  });

  proc.once('exit', (code) => {
    clearTimeout(readyTimer);
    if (!readySettled) {
      readySettled = true;
      rejectReady(new Error(`本地 OCR 进程提前退出（code=${code}）`));
    }
    if (ocrWorkerProc === proc) {
      ocrWorkerProc = null;
      ocrWorkerReady = null;
    }
    rejectAllOcrPending(`本地 OCR 进程已退出（code=${code}）`);
  });

  return readyPromise;
}

async function runLocalOcr(input: {
  imagePath?: string;
  imageDataUrl?: string;
}): Promise<{ text: string; elapsedMs: number }> {
  await ensureOcrWorker();
  const proc = ocrWorkerProc;
  if (!proc || !proc.stdin || proc.exitCode !== null) {
    throw new HttpError(500, '本地 OCR 引擎未就绪');
  }
  const id = `ocr_${++ocrReqSeq}_${Date.now()}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ocrPendingMap.delete(id);
      reject(new HttpError(504, '本地 OCR 识别超时，请重试'));
    }, 35_000);
    ocrPendingMap.set(id, { resolve, reject, timer });
    proc.stdin!.write(JSON.stringify({ id, ...input }) + '\n', 'utf8');
  });
}

app.get('/api/ocr/status', (_req, res) => {
  res.json({
    available: fs.existsSync(OCR_WORKER_SCRIPT),
    warm: ocrWorkerProc !== null && ocrWorkerProc.exitCode === null,
    engine: 'RapidOCR (PP-OCRv6 · 本地离线 CPU)',
  });
});

app.post(
  '/api/ocr/image',
  ah(async (req, res) => {
    const body = isRecord(req.body) ? req.body : {};
    const imageDataUrl = typeof body.imageDataUrl === 'string' ? body.imageDataUrl.trim() : '';
    if (!imageDataUrl) {
      fail(res, 400, '缺少 imageDataUrl。');
      return;
    }
    const { text, elapsedMs } = await runLocalOcr({ imageDataUrl });
    res.json({ text: text.trim(), elapsedMs, engine: 'local' });
  })
);

// POST /api/ai/ocr  { setId, excerptId, engine?: 'local' | 'vision' }
app.post(
  '/api/ai/ocr',
  ah(async (req, res) => {
    const body = isRecord(req.body) ? req.body : {};
    const setId = typeof body.setId === 'string' ? body.setId : '';
    const excerptId = typeof body.excerptId === 'string' ? body.excerptId : '';
    const engine = body.engine === 'vision' ? 'vision' : 'local';
    if (!setId || !excerptId) {
      fail(res, 400, '缺少 setId 或 excerptId。');
      return;
    }
    if (!getStudySet(setId)) {
      fail(res, 404, '学习集不存在。');
      return;
    }
    const excerpts = listExcerpts(setId);
    const index = excerpts.findIndex((e) => e.id === excerptId);
    if (index === -1) {
      fail(res, 404, '摘录不存在。');
      return;
    }
    const excerpt = excerpts[index];
    const filePath = cropPath(setId, excerptId);
    if (!fs.existsSync(filePath)) {
      fail(res, 400, '该摘录没有可用的切片图片（crops/<id>.png 不存在），无法进行 OCR。');
      return;
    }

    let text = '';
    if (engine === 'local') {
      const result = await runLocalOcr({ imagePath: filePath });
      text = result.text.trim();
      if (!text) {
        fail(res, 422, '本地 OCR 未在选区中检测到文字，请尝试放大页面后重新框选。');
        return;
      }
    } else {
      const base64 = fs.readFileSync(filePath).toString('base64');
      const dataUrl = `data:image/png;base64,${base64}`;
      const { settings } = await resolveAiConfig();
      const model = (settings.visionModel || settings.model || 'deepseek-chat').trim();
      const messages: ChatMessage[] = [
        {
          role: 'system',
          content:
            '你是一个严谨的学术文献 OCR 助手。请识别图片中的全部文字与数学公式，保留段落与阅读顺序，' +
            '公式用 LaTeX（$...$ 或 $$...$$）表示，输出 Markdown 纯文本。只输出识别结果，不要添加任何解释或前后缀。',
        },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: `请识别这张文献摘录图片中的文字与公式，输出 Markdown。\n来源：《${excerpt.anchor.docTitle}》第 ${excerpt.anchor.page} 页。`,
            },
            imagePart(dataUrl),
          ],
        },
      ];
      const result = await chatCompletion(messages, { model, temperature: 0.1 });
      text = result.content.trim();
    }

    const updated = updateExcerpt(setId, excerptId, { text });
    const finalExcerpt = updated ?? { ...excerpt, text, updatedAt: Date.now() };
    res.json({ text, excerpt: finalExcerpt, engine });
  })
);

// POST /api/ai/flashcards  { setId, excerptIds, count }
app.post(
  '/api/ai/flashcards',
  ah(async (req, res) => {
    const body = isRecord(req.body) ? req.body : {};
    const setId = typeof body.setId === 'string' ? body.setId : '';
    if (!setId) {
      fail(res, 400, '缺少 setId。');
      return;
    }
    if (!getStudySet(setId)) {
      fail(res, 404, '学习集不存在。');
      return;
    }
    const excerptIds = Array.isArray(body.excerptIds) ? body.excerptIds : [];
    const selected = pickExcerpts(setId, excerptIds);
    const count = clampInt(body.count, 5, 1, 30);

    const sourceText = selected.map(excerptLine).join('\n');
    const messages: ChatMessage[] = [
      {
        role: 'system',
        content:
          '你是学习卡片设计专家。根据给定的摘录生成高质量闪卡。只输出一个 JSON 数组，不要输出任何解释或 Markdown 代码块。' +
          '数组元素格式：{"type":"qa"|"cloze","front":"正面","back":"背面/解释","excerptIds":["摘录ID"]}。' +
          'qa 为问答，cloze 的 front 用 {{c1::答案}} 形式挖空，back 为解释。每条闪卡的 excerptIds 必须取自所给摘录 ID。',
      },
      {
        role: 'user',
        content:
          `请基于以下跨文档摘录生成 ${count} 张复习闪卡（尽量覆盖不同摘录，混合 qa 与 cloze），输出严格 JSON 数组：\n\n${sourceText}`,
      },
    ];

    const { content } = await chatCompletion(messages, { temperature: 0.5 });
    const parsed = extractJson(content);
    const rawList: unknown[] = Array.isArray(parsed)
      ? parsed
      : isRecord(parsed) && Array.isArray(parsed.cards)
        ? (parsed.cards as unknown[])
        : isRecord(parsed) && Array.isArray(parsed.flashcards)
          ? (parsed.flashcards as unknown[])
          : [];
    if (rawList.length === 0) {
      throw new HttpError(502, 'AI 返回的内容中未解析出闪卡数组，请重试。');
    }

    const byId = new Map(selected.map((e) => [e.id, e] as const));
    const now = Date.now();
    const existing = listFlashcards(setId);
    const created: Flashcard[] = [];

    for (const item of rawList.slice(0, count + 5)) {
      if (!isRecord(item)) continue;
      const type: FlashcardType = item.type === 'cloze' ? 'cloze' : 'qa';
      const front = typeof item.front === 'string' ? item.front.trim() : '';
      const back = typeof item.back === 'string' ? item.back.trim() : '';
      if (!front || !back) continue;

      const rawIds = Array.isArray(item.excerptIds)
        ? item.excerptIds.filter((v): v is string => typeof v === 'string')
        : [];
      const validIds = rawIds.filter((id) => byId.has(id));
      // If the model produced invalid ids, fall back to every selected excerpt.
      const idsForLinks = validIds.length > 0 ? validIds : selected.map((e) => e.id);
      const anchors = dedupeAnchors(idsForLinks.map((id) => anchorFromExcerpt(byId.get(id)!)));
      const first = byId.get(idsForLinks[0]);
      const tags = Array.from(
        new Set(
          idsForLinks
            .map((id) => byId.get(id))
            .filter((e): e is Excerpt => Boolean(e))
            .flatMap((e) => e.tags)
        )
      );

      const card: Flashcard | null = normalizeFlashcard(
        {
          id: newId('card'),
          studySetId: setId,
          type,
          front,
          back,
          imageUrl: first?.cropUrl,
          excerptId: first?.id,
          anchors,
          tags,
          sm2: createInitialSm2(now),
          createdAt: now,
          updatedAt: now,
        },
        setId
      );
      if (card) created.push(card);
    }

    if (created.length === 0) {
      throw new HttpError(502, 'AI 返回的闪卡缺少 front/back 内容，无法创建。');
    }
    existing.push(...created);
    saveFlashcards(setId, existing);
    res.json({ cards: created });
  })
);

// POST /api/ai/outline  { setId, excerptIds }
app.post(
  '/api/ai/outline',
  ah(async (req, res) => {
    const body = isRecord(req.body) ? req.body : {};
    const setId = typeof body.setId === 'string' ? body.setId : '';
    if (!setId) {
      fail(res, 400, '缺少 setId。');
      return;
    }
    if (!getStudySet(setId)) {
      fail(res, 404, '学习集不存在。');
      return;
    }
    const selected = pickExcerpts(setId, body.excerptIds);
    const allowedIds = new Set(selected.map((e) => e.id));
    const sourceText = selected.map(excerptLine).join('\n');

    const messages: ChatMessage[] = [
      {
        role: 'system',
        content:
          '你是知识结构梳理专家。请把跨文档摘录组织为分层大纲。只输出一个 JSON 对象，不要输出任何解释或代码块。' +
          '格式：{"nodes":[{"title":"标题","summary":"一句话概括","excerptIds":["摘录ID"],"children":[...]}]}。' +
          '每个节点的 excerptIds 必须取自所给摘录 ID；children 可省略表示叶节点。',
      },
      {
        role: 'user',
        content: `请基于以下跨文档摘录生成结构化大纲，输出严格 JSON：\n\n${sourceText}`,
      },
    ];

    const { content } = await chatCompletion(messages, { temperature: 0.4 });
    const parsed = extractJson(content);
    const rawNodes: unknown[] = Array.isArray(parsed)
      ? parsed
      : isRecord(parsed) && Array.isArray(parsed.nodes)
        ? (parsed.nodes as unknown[])
        : isRecord(parsed) && Array.isArray(parsed.outline)
          ? (parsed.outline as unknown[])
          : [];
    if (rawNodes.length === 0) {
      throw new HttpError(502, 'AI 返回的内容中未解析出大纲节点，请重试。');
    }

    const nodes = rawNodes
      .map((n) => normalizeOutlineNode(n, allowedIds))
      .filter((n): n is AiOutlineNode => n !== null);
    if (nodes.length === 0) {
      throw new HttpError(502, 'AI 返回的大纲节点缺少有效标题。');
    }
    res.json({ nodes, markdown: outlineToMarkdown(nodes) });
  })
);

function normalizeOutlineNode(raw: unknown, allowedIds: Set<string>): AiOutlineNode | null {
  if (!isRecord(raw)) return null;
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (!title) return null;
  const summary = typeof raw.summary === 'string' ? raw.summary.trim() : '';
  const excerptIds = Array.isArray(raw.excerptIds)
    ? Array.from(
        new Set(
          raw.excerptIds.filter(
            (v): v is string => typeof v === 'string' && allowedIds.has(v)
          )
        )
      )
    : [];
  const node: AiOutlineNode = { title, summary, excerptIds };
  if (Array.isArray(raw.children)) {
    const children = raw.children
      .map((c) => normalizeOutlineNode(c, allowedIds))
      .filter((c): c is AiOutlineNode => c !== null);
    if (children.length > 0) node.children = children;
  }
  return node;
}

function outlineToMarkdown(nodes: AiOutlineNode[]): string {
  const lines: string[] = [];
  const walk = (list: AiOutlineNode[], depth: number) => {
    for (const node of list) {
      const indent = '  '.repeat(Math.max(0, depth));
      const heading = depth === 0 ? `## ${node.title}` : `${indent}- **${node.title}**`;
      if (depth === 0) {
        lines.push(heading);
        if (node.summary) lines.push(node.summary);
        if (node.excerptIds.length > 0) {
          lines.push(`> 关联摘录：${node.excerptIds.join('、')}`);
        }
        lines.push('');
      } else {
        lines.push(node.summary ? `${heading}：${node.summary}` : heading);
        if (node.excerptIds.length > 0) {
          lines.push(`${indent}  - 关联摘录：${node.excerptIds.join('、')}`);
        }
      }
      if (node.children && node.children.length > 0) walk(node.children, depth + 1);
    }
  };
  walk(nodes, 0);
  return lines.join('\n').trim();
}

// POST /api/ai/quiz  { setId, excerptIds, count }
app.post(
  '/api/ai/quiz',
  ah(async (req, res) => {
    const body = isRecord(req.body) ? req.body : {};
    const setId = typeof body.setId === 'string' ? body.setId : '';
    if (!setId) {
      fail(res, 400, '缺少 setId。');
      return;
    }
    if (!getStudySet(setId)) {
      fail(res, 404, '学习集不存在。');
      return;
    }
    const selected = pickExcerpts(setId, body.excerptIds);
    const allowedIds = new Set(selected.map((e) => e.id));
    const count = clampInt(body.count, 5, 1, 30);
    const sourceText = selected.map(excerptLine).join('\n');

    const messages: ChatMessage[] = [
      {
        role: 'system',
        content:
          '你是出题专家。根据摘录生成测验题，混合选择题（choice）与简答题（short）。只输出一个 JSON 对象，不要输出解释或代码块。' +
          '格式：{"questions":[{"kind":"choice","question":"题干","options":["A","B","C","D"],"correctIndex":0,' +
          '"answer":"正确答案文本","explanation":"解析","excerptIds":["摘录ID"]},' +
          '{"kind":"short","question":"题干","answer":"参考答案","explanation":"解析","excerptIds":["摘录ID"]}]}。' +
          'correctIndex 为 0 基下标；excerptIds 必须取自所给摘录 ID。',
      },
      {
        role: 'user',
        content: `请基于以下跨文档摘录生成 ${count} 道测验题（选择题与简答题混合），输出严格 JSON：\n\n${sourceText}`,
      },
    ];

    const { content } = await chatCompletion(messages, { temperature: 0.5 });
    const parsed = extractJson(content);
    const rawQuestions: unknown[] = Array.isArray(parsed)
      ? parsed
      : isRecord(parsed) && Array.isArray(parsed.questions)
        ? (parsed.questions as unknown[])
        : [];
    if (rawQuestions.length === 0) {
      throw new HttpError(502, 'AI 返回的内容中未解析出题目列表，请重试。');
    }

    const questions: AiQuizQuestion[] = [];
    for (const item of rawQuestions.slice(0, count + 5)) {
      if (!isRecord(item)) continue;
      const question = typeof item.question === 'string' ? item.question.trim() : '';
      if (!question) continue;
      const kind: AiQuizQuestion['kind'] = item.kind === 'short' ? 'short' : 'choice';
      const options =
        kind === 'choice' && Array.isArray(item.options)
          ? item.options.filter((o): o is string => typeof o === 'string').map((o) => o.trim()).filter(Boolean)
          : undefined;
      if (kind === 'choice' && (!options || options.length < 2)) continue;
      const answer =
        typeof item.answer === 'string' && item.answer.trim()
          ? item.answer.trim()
          : kind === 'choice' && options && typeof item.correctIndex === 'number'
            ? options[item.correctIndex] ?? ''
            : '';
      if (!answer) continue;
      const explanation = typeof item.explanation === 'string' ? item.explanation.trim() : '';
      const excerptIds = Array.isArray(item.excerptIds)
        ? Array.from(
            new Set(item.excerptIds.filter((v): v is string => typeof v === 'string' && allowedIds.has(v)))
          )
        : [];
      const questionObj: AiQuizQuestion = {
        id: newId('q'),
        kind,
        question,
        answer,
        explanation,
        excerptIds: excerptIds.length > 0 ? excerptIds : selected.map((e) => e.id),
      };
      if (kind === 'choice' && options) {
        questionObj.options = options;
        const idx =
          typeof item.correctIndex === 'number' && Number.isInteger(item.correctIndex) &&
          item.correctIndex >= 0 && item.correctIndex < options.length
            ? item.correctIndex
            : options.findIndex((o) => o === answer);
        if (idx >= 0) questionObj.correctIndex = idx;
      }
      questions.push(questionObj);
    }

    if (questions.length === 0) {
      throw new HttpError(502, 'AI 返回的题目缺少必要内容（question/answer），无法生成测验。');
    }
    res.json({ questions: questions.slice(0, count) });
  })
);

// POST /api/ai/recall-hint  — Progressive spoiler-free hint for MarginNote-style Recall Mode
app.post(
  '/api/ai/recall-hint',
  ah(async (req, res) => {
    const body = isRecord(req.body) ? req.body : {};
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    const comment = typeof body.comment === 'string' ? body.comment.trim() : '';
    const childrenSummary =
      typeof body.childrenSummary === 'string' ? body.childrenSummary.trim() : '';
    const kind =
      body.kind === 'branch' || body.kind === 'card' || body.kind === 'excerpt'
        ? body.kind
        : 'excerpt';
    const rawLevel = Number(body.level);
    const level: 1 | 2 | 3 = rawLevel === 3 ? 3 : rawLevel === 2 ? 2 : 1;
    const previousHints = Array.isArray(body.previousHints)
      ? body.previousHints.filter((h): h is string => typeof h === 'string' && h.trim().length > 0).slice(0, 4)
      : [];

    if (!text && !childrenSummary && !comment) {
      fail(res, 400, '缺少待回忆的参考内容。');
      return;
    }

    const levelRules: Record<1 | 2 | 3, string> = {
      1: '第 1 级（温和启发）：只给出思考切入点、所属维度或一个简短的苏格拉底式反问，严格禁止直接泄露答案里的核心关键词或原句，控制在 25~50 字。',
      2: '第 2 级（骨架提示）：给出逻辑结构（例如分几个维度/因果方向）或关键词的极简首字/隐喻线索，但不要直接照抄完整原句，控制在 35~70 字。',
      3: '第 3 级（深度点拨）：用换一种表述/类比/反例把核心道理点透，让学习者立刻能自己还原出原话，控制在 50~90 字。',
    };

    const materialLines = [
      title ? `【标题/主题】${title}` : '',
      text ? `【被遮挡原文】${text.slice(0, 900)}` : '',
      comment ? `【学习者批注】${comment.slice(0, 400)}` : '',
      childrenSummary ? `【被遮挡的下层分支】\n${childrenSummary.slice(0, 900)}` : '',
    ].filter(Boolean);

    const userPrompt = [
      `考察类型：${kind === 'branch' ? '脑图知识结构（下层分支）' : kind === 'card' ? '脑图卡片答案' : '文档重点摘录'}`,
      `提示级别：${levelRules[level]}`,
      previousHints.length > 0
        ? `已经给过的提示（请在此基础上更进一步，不要重复）：\n${previousHints.map((h, i) => `${i + 1}. ${h}`).join('\n')}`
        : '',
      `参考素材：\n${materialLines.join('\n')}`,
      '请直接输出这一条中文提示正文，不要加任何前缀标签、不要输出参考原文、不要解释规则。',
    ]
      .filter(Boolean)
      .join('\n\n');

    const messages: ChatMessage[] = [
      {
        role: 'system',
        content:
          '你是一位克制而敏锐的学术私教，擅长在不剧透答案的前提下，用最短、最精准的启发把卡壳的记忆勾出来。绝对不要直接背诵或粘贴被遮挡原文。',
      },
      { role: 'user', content: userPrompt },
    ];

    const { content } = await chatCompletion(messages, {
      temperature: 0.45,
      maxTokens: 220,
    });
    const model = loadAiSettings().model || 'ai';
    const cleaned = content
      .replace(/^["「『【\s]+|["」』】\s]+$/g, '')
      .replace(/^(?:提示|第[123一二三]级提示)[：:]\s*/i, '')
      .trim();

    res.json({
      hint: cleaned || '试着回想这一段在前后论证中起到的作用：它是在界定概念、推导前提，还是反驳某种观点？',
      level,
      model,
    });
  })
);

// POST /api/ai/feynman-grade  — Grade user's written/oral Feynman recall against original excerpt/branch
app.post(
  '/api/ai/feynman-grade',
  ah(async (req, res) => {
    const body = isRecord(req.body) ? req.body : {};
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const referenceText = typeof body.referenceText === 'string' ? body.referenceText.trim() : '';
    const referenceComment =
      typeof body.referenceComment === 'string' ? body.referenceComment.trim() : '';
    const childrenSummary =
      typeof body.childrenSummary === 'string' ? body.childrenSummary.trim() : '';
    const userAnswer = typeof body.userAnswer === 'string' ? body.userAnswer.trim() : '';
    const mode = body.mode === 'oral' ? 'oral' : 'write';

    if (!userAnswer) {
      fail(res, 400, '请先写下或口述你的理解再提交批改。');
      return;
    }
    if (!referenceText && !childrenSummary && !referenceComment) {
      fail(res, 400, '缺少原书参考内容，无法评卷。');
      return;
    }

    const refBlock = [
      title ? `【知识点标题】${title}` : '',
      referenceText ? `【原书内容】${referenceText.slice(0, 1200)}` : '',
      referenceComment ? `【我的批注】${referenceComment.slice(0, 450)}` : '',
      childrenSummary ? `【下层分支要点】\n${childrenSummary.slice(0, 1200)}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const messages: ChatMessage[] = [
      {
        role: 'system',
        content:
          '你是严谨的费曼学习法考官。请对照原书参考内容，客观评估学习者的默写/口述回答（注意：鼓励用自己的话表达准确含义，不要求一字不差，但绝不放过概念混淆与关键论点遗漏）。' +
          '只输出一个严格合法的 JSON 对象，不要 Markdown 代码块、不要多余说明。字段规范如下：' +
          '{"score":0到100的整数,"mastery":"again"|"hard"|"good"|"easy","verdict":"一句话总评(<=40字)",' +
          '"coveredPoints":["答对的要点1"],"missedPoints":["遗漏的关键点1"],"corrections":["需纠正的偏差(无则空数组)"],' +
          '"followUpQuestion":"一句能把理解推向更深层的追问"}。' +
          '评分档位参考：0-49=again，50-72=hard，73-89=good，90-100=easy。',
      },
      {
        role: 'user',
        content: `作答方式：${mode === 'oral' ? '口述转写（请忽略口语停顿与少量同音错别字，聚焦思想准确度）' : '文字默写'}\n\n${refBlock}\n\n【学习者作答】\n${userAnswer.slice(0, 1600)}\n\n请输出严格 JSON：`,
      },
    ];

    const { content } = await chatCompletion(messages, {
      temperature: 0.3,
      maxTokens: 700,
    });
    const model = loadAiSettings().model || 'ai';
    const parsed = extractJson(content);
    const obj = isRecord(parsed) ? parsed : {};
    const scoreRaw = Number(obj.score);
    const score = Number.isFinite(scoreRaw) ? Math.max(0, Math.min(100, Math.round(scoreRaw))) : 60;
    const masteryRaw = typeof obj.mastery === 'string' ? obj.mastery.toLowerCase() : '';
    const mastery: 'again' | 'hard' | 'good' | 'easy' =
      masteryRaw === 'again' || masteryRaw === 'hard' || masteryRaw === 'good' || masteryRaw === 'easy'
        ? masteryRaw
        : score < 50
          ? 'again'
          : score < 73
            ? 'hard'
            : score < 90
              ? 'good'
              : 'easy';

    const toStringList = (v: unknown): string[] =>
      Array.isArray(v)
        ? v.filter((x): x is string => typeof x === 'string').map((s) => s.trim()).filter(Boolean).slice(0, 5)
        : [];

    res.json({
      score,
      mastery,
      verdict:
        typeof obj.verdict === 'string' && obj.verdict.trim()
          ? obj.verdict.trim()
          : '已对照原文完成评估，请查看下方答对与遗漏要点。',
      coveredPoints: toStringList(obj.coveredPoints),
      missedPoints: toStringList(obj.missedPoints),
      corrections: toStringList(obj.corrections),
      followUpQuestion:
        typeof obj.followUpQuestion === 'string' && obj.followUpQuestion.trim()
          ? obj.followUpQuestion.trim()
          : '如果让你举一个反例来检验这一论断的边界，你会怎么构造？',
      model,
    });
  })
);

// ---------------------------------------------------------------------------
// Word Lookup & Translation (Dictionary + Google Translate + MyMemory + Local AI fallback)
// ---------------------------------------------------------------------------

interface CachedTranslation {
  sourceText: string;
  detectedLang: string;
  targetLang: string;
  translation: string;
  phonetic?: string;
  audioUrl?: string;
  definitions?: Array<{ pos: string; meanings: string[] }>;
  examples?: string[];
  engine: string;
}

const TRANSLATE_CACHE = new Map<string, CachedTranslation>();

function isMostlyChinese(text: string): boolean {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (text.match(/[A-Za-zÀ-ÿ]/g) || []).length;
  return cjk > 0 && cjk >= latin;
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 4500): Promise<unknown | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function lookupEnglishDictionary(word: string): Promise<{
  phonetic?: string;
  audioUrl?: string;
  definitions: Array<{ pos: string; meanings: string[] }>;
  examples: string[];
} | null> {
  const clean = word.trim().toLowerCase();
  if (!/^[a-z][a-z'-]{1,36}$/.test(clean)) return null;
  const raw = await fetchJsonWithTimeout(
    `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(clean)}`,
    3200
  );
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const entry = raw[0] as Record<string, unknown>;
  let phonetic = typeof entry.phonetic === 'string' ? entry.phonetic : undefined;
  let audioUrl: string | undefined;
  if (Array.isArray(entry.phonetics)) {
    for (const p of entry.phonetics as Array<Record<string, unknown>>) {
      if (!phonetic && typeof p.text === 'string' && p.text.trim()) phonetic = p.text.trim();
      if (!audioUrl && typeof p.audio === 'string' && p.audio.trim().startsWith('http')) {
        audioUrl = p.audio.trim();
      }
    }
  }
  const definitions: Array<{ pos: string; meanings: string[] }> = [];
  const examples: string[] = [];
  if (Array.isArray(entry.meanings)) {
    for (const m of entry.meanings as Array<Record<string, unknown>>) {
      const pos = typeof m.partOfSpeech === 'string' ? m.partOfSpeech : '';
      const defs = Array.isArray(m.definitions)
        ? (m.definitions as Array<Record<string, unknown>>)
        : [];
      const meanings: string[] = [];
      for (const d of defs.slice(0, 3)) {
        if (typeof d.definition === 'string' && d.definition.trim()) {
          meanings.push(d.definition.trim());
        }
        if (examples.length < 2 && typeof d.example === 'string' && d.example.trim()) {
          examples.push(d.example.trim());
        }
      }
      if (meanings.length > 0) definitions.push({ pos, meanings });
    }
  }
  return { phonetic, audioUrl, definitions, examples };
}

async function translateViaGoogle(
  text: string,
  targetLang: string
): Promise<{
  translation: string;
  detectedLang: string;
  phonetic?: string;
  definitions: Array<{ pos: string; meanings: string[] }>;
} | null> {
  const url =
    `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto` +
    `&tl=${encodeURIComponent(targetLang)}&dt=t&dt=bd&dt=rm&q=${encodeURIComponent(text)}`;
  const raw = await fetchJsonWithTimeout(url, 4200);
  if (!Array.isArray(raw)) return null;

  const segs = Array.isArray(raw[0]) ? raw[0] : [];
  const parts: string[] = [];
  let phonetic: string | undefined;
  for (const seg of segs) {
    if (Array.isArray(seg)) {
      if (typeof seg[0] === 'string') parts.push(seg[0]);
      if (!phonetic && typeof seg[3] === 'string' && seg[3].trim()) {
        phonetic = seg[3].trim();
      }
    }
  }
  const translation = parts.join('').trim();
  if (!translation) return null;

  const detectedLang = typeof raw[2] === 'string' && raw[2] ? raw[2] : 'auto';
  const definitions: Array<{ pos: string; meanings: string[] }> = [];
  if (Array.isArray(raw[1])) {
    for (const dictGroup of raw[1]) {
      if (!Array.isArray(dictGroup)) continue;
      const pos = typeof dictGroup[0] === 'string' ? dictGroup[0] : '';
      const terms = Array.isArray(dictGroup[1])
        ? (dictGroup[1] as unknown[]).filter((x): x is string => typeof x === 'string')
        : [];
      if (terms.length > 0) {
        definitions.push({ pos, meanings: terms.slice(0, 6) });
      }
    }
  }
  return { translation, detectedLang, phonetic, definitions };
}

async function translateViaMyMemory(
  text: string,
  targetLang: string
): Promise<{ translation: string; detectedLang: string } | null> {
  const src = isMostlyChinese(text) ? 'zh-CN' : 'en';
  const langpair = `${src}|${targetLang}`;
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text.slice(0, 480))}&langpair=${encodeURIComponent(langpair)}`;
  const raw = await fetchJsonWithTimeout(url, 4200);
  if (!isRecord(raw) || !isRecord(raw.responseData)) return null;
  const translated =
    typeof raw.responseData.translatedText === 'string'
      ? raw.responseData.translatedText.trim()
      : '';
  if (!translated) return null;
  return { translation: translated, detectedLang: src };
}

async function performTranslationLookup(
  rawInput: string,
  requestedTargetLang?: string
): Promise<CachedTranslation | null> {
  const text = rawInput.replace(/\s+/g, ' ').trim().slice(0, 1200);
  if (!text) return null;
  const targetLang =
    requestedTargetLang && requestedTargetLang.trim()
      ? requestedTargetLang.trim()
      : isMostlyChinese(text)
        ? 'en'
        : 'zh-CN';

  const cacheKey = `${targetLang}::${text.toLowerCase()}`;
  const cached = TRANSLATE_CACHE.get(cacheKey);
  if (cached) {
    return { ...cached, engine: 'cache' };
  }

  const isSingleWord = /^[A-Za-z][A-Za-z'-]{1,36}$/.test(text);
  const [googleRes, dictRes] = await Promise.all([
    translateViaGoogle(text, targetLang),
    isSingleWord ? lookupEnglishDictionary(text) : Promise.resolve(null),
  ]);

  let translation = googleRes?.translation || '';
  let detectedLang = googleRes?.detectedLang || (isMostlyChinese(text) ? 'zh-CN' : 'en');
  let engine = googleRes ? 'google' : '';

  if (!translation) {
    const mmRes = await translateViaMyMemory(text, targetLang);
    if (mmRes) {
      translation = mmRes.translation;
      detectedLang = mmRes.detectedLang;
      engine = 'mymemory';
    }
  }

  // Final fallback: local Qwen3.5 / configured AI model
  if (!translation) {
    try {
      const ai = loadAiSettings();
      if (ai.baseUrl && ai.model) {
        const targetName =
          targetLang === 'en'
            ? '地道英文'
            : targetLang === 'de'
              ? '德文'
              : targetLang === 'fr'
                ? '法文'
                : targetLang === 'ja'
                  ? '日文'
                  : '精准简体中文';
        const out = await chatCompletion(
          [
            {
              role: 'system',
              content: `你是精炼的学术词典与翻译助手。直接把用户输入翻译为${targetName}；若是单个外语词，给出简洁词性与释义。不要多余寒暄。`,
            },
            { role: 'user', content: text },
          ],
          { temperature: 0.1 }
        );
        translation = out.content.trim();
        engine = 'ai';
      }
    } catch {
      // handled below
    }
  }

  if (!translation && dictRes && dictRes.definitions.length > 0) {
    translation = dictRes.definitions[0].meanings[0] || '';
    engine = 'dictionary';
  }

  if (!translation) return null;

  const mergedDefs =
    googleRes && googleRes.definitions.length > 0
      ? googleRes.definitions
      : dictRes?.definitions ?? [];

  const result: CachedTranslation = {
    sourceText: text,
    detectedLang,
    targetLang,
    translation,
    ...(dictRes?.phonetic || googleRes?.phonetic
      ? { phonetic: dictRes?.phonetic || googleRes?.phonetic }
      : {}),
    ...(dictRes?.audioUrl ? { audioUrl: dictRes.audioUrl } : {}),
    ...(mergedDefs.length > 0 ? { definitions: mergedDefs } : {}),
    ...(dictRes?.examples && dictRes.examples.length > 0 ? { examples: dictRes.examples } : {}),
    engine: engine || 'translate',
  };

  if (TRANSLATE_CACHE.size >= 500) {
    const oldestKey = TRANSLATE_CACHE.keys().next().value;
    if (oldestKey) TRANSLATE_CACHE.delete(oldestKey);
  }
  TRANSLATE_CACHE.set(cacheKey, result);
  return result;
}

app.post(
  '/api/translate',
  ah(async (req, res) => {
    const body = isRecord(req.body) ? req.body : {};
    const rawText = typeof body.text === 'string' ? body.text.replace(/\s+/g, ' ').trim() : '';
    if (!rawText) {
      fail(res, 400, '请先选中要查询或翻译的文本。');
      return;
    }
    const targetLang = typeof body.targetLang === 'string' ? body.targetLang.trim() : undefined;
    const result = await performTranslationLookup(rawText, targetLang);
    if (!result) {
      fail(res, 502, '翻译服务暂时不可达，请检查网络或在设置中开启本机 Qwen3.5。');
      return;
    }
    // Persist short word/phrase lookups into Vocabulary Lookup History for AI & Flashcards
    if (result.sourceText.length <= 160 && body.recordHistory !== false) {
      addLookupHistory({
        sourceText: result.sourceText,
        detectedLang: result.detectedLang,
        targetLang: result.targetLang,
        translation: result.translation,
        phonetic: result.phonetic,
        definitions: result.definitions,
        ...(typeof body.docId === 'string' ? { docId: body.docId } : {}),
        ...(typeof body.docTitle === 'string' ? { docTitle: body.docTitle } : {}),
        ...(typeof body.page === 'number' ? { page: body.page } : {}),
      });
    }
    res.json(result);
  })
);

// ---------------------------------------------------------------------------
// Move Document Between StudySets + Lookup History + Pomodoro + Full-Permission AI Agent
// ---------------------------------------------------------------------------

app.post('/api/studysets/:setId/docs/:docId/move', (req, res) => {
  const fromSetId = req.params.setId;
  const docId = req.params.docId;
  const body = isRecord(req.body) ? req.body : {};
  const toSetId = typeof body.toSetId === 'string' ? body.toSetId.trim() : '';
  if (!toSetId) {
    fail(res, 400, '请提供目标学习集 ID。');
    return;
  }
  const moved = moveDocBetweenStudySets(fromSetId, toSetId, docId);
  if (!moved) {
    fail(res, 404, '移动失败：源文档或目标学习集不存在。');
    return;
  }
  res.json(moved);
});

app.get('/api/lookup-history', (_req, res) => {
  res.json(listLookupHistory());
});

app.delete('/api/lookup-history/:id', (req, res) => {
  if (!deleteLookupHistory(req.params.id)) {
    fail(res, 404, '记录不存在。');
    return;
  }
  res.status(204).end();
});

app.post('/api/lookup-history/mark-cards', (req, res) => {
  const body = isRecord(req.body) ? req.body : {};
  const words = Array.isArray(body.words)
    ? body.words.filter((w): w is string => typeof w === 'string')
    : [];
  markLookupHistoryCardCreated(words);
  res.json({ ok: true });
});

app.get('/api/pomodoro', (_req, res) => {
  res.json(loadPomodoroData());
});

app.get('/api/study-companion', (_req, res) => {
  res.json(loadLocalStudyCompanion());
});

app.put('/api/study-companion', (req, res) => {
  const body = isRecord(req.body)
    ? (req.body as unknown as import('../shared/types').StudyCompanionData)
    : null;
  if (!body || !body.memory || !body.readingMethods) {
    fail(res, 400, '无效的长期记忆与阅读方法数据。');
    return;
  }
  const saved = saveLocalStudyCompanion(body);
  res.json(saved);
});

app.put('/api/pomodoro/settings', (req, res) => {
  const body = isRecord(req.body) ? req.body : {};
  res.json(updatePomodoroSettings(body));
});

app.post('/api/pomodoro/sessions', (req, res) => {
  const body = isRecord(req.body) ? req.body : {};
  const durationMinutes =
    typeof body.durationMinutes === 'number' && Number.isFinite(body.durationMinutes)
      ? Math.max(1, Math.min(240, Math.round(body.durationMinutes)))
      : 25;
  const created = recordPomodoroSession({
    mode: body.mode === 'break' ? 'break' : 'focus',
    durationMinutes,
    ...(typeof body.studySetId === 'string' ? { studySetId: body.studySetId } : {}),
    ...(typeof body.studySetName === 'string' ? { studySetName: body.studySetName } : {}),
    ...(typeof body.docId === 'string' ? { docId: body.docId } : {}),
    ...(typeof body.docTitle === 'string' ? { docTitle: body.docTitle } : {}),
    ...(typeof body.label === 'string' ? { label: body.label } : {}),
    ...(typeof body.excerptsDelta === 'number' ? { excerptsDelta: body.excerptsDelta } : {}),
    ...(typeof body.lookupsDelta === 'number' ? { lookupsDelta: body.lookupsDelta } : {}),
  });
  res.status(201).json(created);
});

app.post(
  '/api/agent/run',
  ah(async (req, res) => {
    const body = isRecord(req.body) ? req.body : {};
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message) {
      fail(res, 400, '请输入给 AI 管家的指令。');
      return;
    }
    const activeSetId = typeof body.activeSetId === 'string' ? body.activeSetId : undefined;
    const activeDocId = typeof body.activeDocId === 'string' ? body.activeDocId : undefined;
    const history = Array.isArray(body.history)
      ? body.history
          .filter(
            (m): m is { role: 'user' | 'assistant'; content: string } =>
              isRecord(m) &&
              (m.role === 'user' || m.role === 'assistant') &&
              typeof m.content === 'string'
          )
      : [];
    const permissions = isRecord(body.permissions) ? body.permissions : undefined;

    const result = await runStudyAgent(
      { message, activeSetId, activeDocId, history, permissions },
      {
        chatCompletion: async (msgs, opts) => {
          const out = await chatCompletion(msgs, opts);
          return { content: out.content, model: loadAiSettings().model || 'ai' };
        },
        extractJson,
        translateWord: performTranslationLookup,
      }
    );
    res.json(result);
  })
);

// ---------------------------------------------------------------------------
// Google Drive OAuth2 Binding, Cloud File Browser, Import & Sync
// ---------------------------------------------------------------------------

function resolveGoogleRedirectUri(req: Request): string {
  const host = String(req.headers.host || `localhost:${PORT}`);
  const isHttps = req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https';
  if (isHttps) return `https://${host}/api/gdrive/callback`;
  // Google OAuth allows localhost / 127.0.0.1 over HTTP (rejects LAN IPs)
  return `http://localhost:${PORT}/api/gdrive/callback`;
}

app.get('/api/gdrive/settings', (req, res) => {
  res.json({
    ...loadGoogleDriveSettings(),
    redirectUri: resolveGoogleRedirectUri(req),
  });
});

app.put('/api/gdrive/settings', (req, res) => {
  const body = isRecord(req.body) ? req.body : {};
  const saved = saveGoogleDriveSettings(body);
  res.json({
    ...saved,
    redirectUri: resolveGoogleRedirectUri(req),
  });
});

app.get('/api/gdrive/auth-url', (req, res) => {
  try {
    const redirectUri = resolveGoogleRedirectUri(req);
    const url = buildGoogleAuthUrl(redirectUri);
    res.json({ url, redirectUri });
  } catch (err) {
    fail(res, 400, err instanceof Error ? err.message : String(err));
  }
});

app.get(
  '/api/gdrive/callback',
  ah(async (req, res) => {
    const errParam = typeof req.query.error === 'string' ? req.query.error : '';
    if (errParam) {
      res
        .status(400)
        .send(
          `<!doctype html><meta charset="utf-8"><body style="font-family:system-ui;padding:40px;text-align:center;"><h3>Google 授权已取消</h3><p>${errParam}</p></body>`
        );
      return;
    }
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!code) {
      fail(res, 400, '缺少授权码 code。');
      return;
    }
    try {
      const saved = await exchangeGoogleAuthCode(code, resolveGoogleRedirectUri(req));
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>Google Drive 已绑定 · 墨链</title></head>
<body style="font-family:'Segoe UI Variable','Noto Sans SC',system-ui,sans-serif;background:#161618;color:#f2f2f7;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;">
  <div style="text-align:center;max-width:420px;padding:32px;border-radius:18px;background:#222226;border:1px solid rgba(255,255,255,0.08);">
    <div style="font-size:32px;margin-bottom:12px;">✓</div>
    <h2 style="margin:0 0 8px;font-size:18px;">Google Drive 绑定成功</h2>
    <p style="margin:0 0 18px;color:#98989f;font-size:13px;">已连接账号：${saved.email || saved.displayName || 'Google 账号'}<br>你可以关闭此窗口并返回墨链 · StudyReader。</p>
    <button onclick="window.close()" style="background:#7463ff;color:#fff;border:none;border-radius:999px;padding:8px 22px;font-size:13px;cursor:pointer;">关闭窗口</button>
  </div>
  <script>
    try {
      if (window.opener) {
        window.opener.postMessage({ type: 'studyreader-gdrive-connected' }, '*');
      }
    } catch (e) {}
  </script>
</body>
</html>`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(
        `<!doctype html><meta charset="utf-8"><body style="font-family:system-ui;padding:40px;text-align:center;background:#161618;color:#f2f2f7;"><h3>授权失败</h3><p style="color:#fca5a5">${msg}</p></body>`
      );
    }
  })
);

app.post('/api/gdrive/disconnect', (_req, res) => {
  res.json(disconnectGoogleDrive());
});

app.get(
  '/api/gdrive/files',
  ah(async (req, res) => {
    const folderId = typeof req.query.folderId === 'string' && req.query.folderId.trim()
      ? req.query.folderId.trim()
      : 'root';
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const data = await listGoogleDriveItems(folderId, q);
    res.json(data);
  })
);

app.post(
  '/api/gdrive/import-file',
  ah(async (req, res) => {
    const body = isRecord(req.body) ? req.body : {};
    const setId = typeof body.setId === 'string' ? body.setId.trim() : '';
    const fileId = typeof body.fileId === 'string' ? body.fileId.trim() : '';
    if (!setId || !fileId) {
      fail(res, 400, '缺少学习集 ID 或云盘文件 ID。');
      return;
    }
    const result = await importSingleDriveFile(setId, fileId);
    res.status(201).json(result);
  })
);

app.post(
  '/api/gdrive/import-folder',
  ah(async (req, res) => {
    const body = isRecord(req.body) ? req.body : {};
    const folderId = typeof body.folderId === 'string' && body.folderId.trim()
      ? body.folderId.trim()
      : 'root';
    const folderName = typeof body.folderName === 'string' ? body.folderName : undefined;
    const targetSetId = typeof body.targetSetId === 'string' ? body.targetSetId.trim() : undefined;
    const createNewSet = body.createNewSet === true;
    const result = await importDriveFolder({ folderId, folderName, targetSetId, createNewSet });
    res.status(201).json(result);
  })
);

app.post(
  '/api/gdrive/sync',
  ah(async (_req, res) => {
    const result = await runGoogleDriveSync();
    res.json(result);
  })
);

// ---------------------------------------------------------------------------
// Text-to-Speech Audio Proxy (/api/tts):
// Primary: multi-language MP3 via Google TTS; Fallback: offline Windows SAPI WAV
// Solves Electron/Chromium silent speechSynthesis reliably across PC & tablet.
// ---------------------------------------------------------------------------

interface CachedTtsAudio {
  buffer: Buffer;
  contentType: string;
}

const TTS_CACHE = new Map<string, CachedTtsAudio>();

function normalizeTtsLang(rawLang: string, text: string): string {
  const l = (rawLang || '').trim().toLowerCase();
  if (l.startsWith('zh')) return 'zh-CN';
  if (l.startsWith('en')) return 'en';
  if (l.startsWith('de')) return 'de';
  if (l.startsWith('fr')) return 'fr';
  if (l.startsWith('ja')) return 'ja';
  if (l.startsWith('ko')) return 'ko';
  if (l.startsWith('es')) return 'es';
  if (l.startsWith('ru')) return 'ru';
  if (l.startsWith('it')) return 'it';
  if (isMostlyChinese(text)) return 'zh-CN';
  if (/[\u3040-\u30ff]/.test(text)) return 'ja';
  if (/[\uac00-\ud7af]/.test(text)) return 'ko';
  if (/[äöüßÄÖÜ]/.test(text)) return 'de';
  if (/[éèêëàâçîïôùûœ]/.test(text)) return 'fr';
  return 'en';
}

async function fetchGoogleTtsMp3(text: string, lang: string): Promise<Buffer | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const url =
      `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob` +
      `&tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(text.slice(0, 195))}`;
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Referer: 'https://translate.google.com/',
      },
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 256 ? buf : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function synthesizeWindowsSapiWav(text: string, lang: string): Promise<Buffer | null> {
  if (process.platform !== 'win32') return Promise.resolve(null);
  return new Promise((resolve) => {
    const tmpFile = path.join(DATA_DIR, `_tts_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.wav`);
    const culturePrefix = lang.startsWith('zh') ? 'zh' : 'en';
    const b64Text = Buffer.from(text.slice(0, 500), 'utf8').toString('base64');
    const psScript = [
      'Add-Type -AssemblyName System.Speech',
      '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
      `$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name.ToLower().StartsWith('${culturePrefix}') } | Select-Object -First 1`,
      'if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }',
      `$txt = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64Text}'))`,
      `$s.SetOutputToWaveFile('${tmpFile.replace(/'/g, "''")}')`,
      '$s.Speak($txt)',
      '$s.Dispose()',
    ].join('; ');

    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
      windowsHide: true,
      stdio: 'ignore',
    });

    const killer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      resolve(null);
    }, 8000);

    child.on('exit', () => {
      clearTimeout(killer);
      try {
        if (fs.existsSync(tmpFile)) {
          const buf = fs.readFileSync(tmpFile);
          fs.unlinkSync(tmpFile);
          resolve(buf.length > 64 ? buf : null);
          return;
        }
      } catch {
        // ignore
      }
      resolve(null);
    });

    child.on('error', () => {
      clearTimeout(killer);
      resolve(null);
    });
  });
}

app.get(
  '/api/tts',
  ah(async (req, res) => {
    const rawText = typeof req.query.text === 'string' ? req.query.text.replace(/\s+/g, ' ').trim() : '';
    if (!rawText) {
      fail(res, 400, '缺少要朗读的文本。');
      return;
    }
    const text = rawText.slice(0, 200);
    const rawLang = typeof req.query.lang === 'string' ? req.query.lang : '';
    const lang = normalizeTtsLang(rawLang, text);
    const cacheKey = `${lang}::${text}`;

    const cached = TTS_CACHE.get(cacheKey);
    if (cached) {
      res.setHeader('Content-Type', cached.contentType);
      res.setHeader('Content-Length', String(cached.buffer.length));
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(cached.buffer);
      return;
    }

    let audio: CachedTtsAudio | null = null;
    const mp3 = await fetchGoogleTtsMp3(text, lang);
    if (mp3) {
      audio = { buffer: mp3, contentType: 'audio/mpeg' };
    } else {
      const wav = await synthesizeWindowsSapiWav(text, lang);
      if (wav) {
        audio = { buffer: wav, contentType: 'audio/wav' };
      }
    }

    if (!audio) {
      fail(res, 502, '朗读音频生成失败。');
      return;
    }

    if (TTS_CACHE.size >= 200) {
      const oldest = TTS_CACHE.keys().next().value;
      if (oldest) TTS_CACHE.delete(oldest);
    }
    TTS_CACHE.set(cacheKey, audio);

    res.setHeader('Content-Type', audio.contentType);
    res.setHeader('Content-Length', String(audio.buffer.length));
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(audio.buffer);
  })
);

// ---------------------------------------------------------------------------
// Local Qwen3.5-9B Engine Manager (8GB VRAM single-instance safe)
// ---------------------------------------------------------------------------

const LOCAL_LLAMA_SERVER = 'G:\\AI\\llama-cpp\\llama-server.exe';
const LOCAL_QWEN_MODEL =
  'G:\\AI\\models\\qwen3.5-9b-uncensored\\Qwen3.5-9B-Uncensored-HauhauCS-Aggressive-Q4_K_M.gguf';
const LOCAL_QWEN_ALIAS = 'qwen3.5-9b-uncensored';

let managedLocalProc: ChildProcess | null = null;

async function probeLocalJson(url: string, timeoutMs = 1500): Promise<Record<string, unknown> | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const resp = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!resp.ok) return null;
    const data = (await resp.json()) as unknown;
    return isRecord(data) ? data : null;
  } catch {
    return null;
  }
}

async function detectLocalLlmStatus() {
  const available = fs.existsSync(LOCAL_LLAMA_SERVER) && fs.existsSync(LOCAL_QWEN_MODEL);
  const lm = await probeLocalJson('http://127.0.0.1:1234/v1/models');
  if (lm && Array.isArray(lm.data) && lm.data.length > 0) {
    const first = lm.data[0];
    const detectedModel = isRecord(first) && typeof first.id === 'string' ? first.id : LOCAL_QWEN_ALIAS;
    return {
      running: true,
      endpoint: 'http://127.0.0.1:1234/v1',
      modelAlias: detectedModel,
      managedByApp: false,
      available,
      source: 'lmstudio',
    };
  }
  const ls = await probeLocalJson('http://127.0.0.1:8080/health');
  if (ls && ls.status === 'ok') {
    return {
      running: true,
      endpoint: 'http://127.0.0.1:8080/v1',
      modelAlias: LOCAL_QWEN_ALIAS,
      managedByApp: managedLocalProc !== null && managedLocalProc.exitCode === null,
      available,
      source: 'llama-server',
    };
  }
  return {
    running: false,
    endpoint: 'http://127.0.0.1:8080/v1',
    modelAlias: LOCAL_QWEN_ALIAS,
    managedByApp: false,
    available,
    source: 'offline',
  };
}

app.post(
  '/api/ai/chat',
  ah(async (req, res) => {
    const body = isRecord(req.body) ? req.body : {};
    const setId = typeof body.setId === 'string' ? body.setId : '';
    const docId = typeof body.docId === 'string' ? body.docId : '';
    const docTitle = typeof body.docTitle === 'string' ? body.docTitle : '';
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    const attachedImageDataUrl =
      typeof body.attachedImageDataUrl === 'string' ? body.attachedImageDataUrl.trim() : '';
    let attachedOcrText =
      typeof body.attachedOcrText === 'string' ? body.attachedOcrText.trim() : '';
    const page = typeof body.page === 'number' ? body.page : undefined;
    const totalPages = typeof body.totalPages === 'number' && body.totalPages > 0 ? body.totalPages : undefined;
    const methodName = typeof body.methodName === 'string' ? body.methodName.trim() : '';
    const methodInstruction =
      typeof body.methodInstruction === 'string' ? body.methodInstruction.trim().slice(0, 8000) : '';
    const rawEffort = typeof body.reasoningEffort === 'string' ? body.reasoningEffort : '';
    const reasoningEffort =
      rawEffort === 'none' || rawEffort === 'low' || rawEffort === 'high' || rawEffort === 'max'
        ? rawEffort
        : undefined;

    if (!question && !attachedImageDataUrl) {
      fail(res, 400, '请输入问题或附加截图。');
      return;
    }

    // Auto-run local RapidOCR on attached crop when OCR text is not yet extracted,
    // so text-only models like local Qwen3.5-9B can accurately understand any scanned crop!
    if (attachedImageDataUrl && !attachedOcrText) {
      try {
        const ocrRes = await runLocalOcr({ imageDataUrl: attachedImageDataUrl });
        attachedOcrText = ocrRes.text.trim();
      } catch {
        // Non-fatal: continue with user prompt
      }
    }

    const setExcerpts = setId && getStudySet(setId) ? listExcerpts(setId) : [];
    const docExcerpts = docId
      ? setExcerpts.filter((e) => e.anchor.docId === docId)
      : setExcerpts;
    const contextExcerpts = (docExcerpts.length > 0 ? docExcerpts : setExcerpts).slice(0, 18);
    const contextBlock =
      contextExcerpts.length > 0
        ? contextExcerpts.map(excerptLine).join('\n')
        : '（当前文档暂无已保存摘录）';

    const progressText = page
      ? totalPages
        ? `第 ${page} / ${totalPages} 页（约 ${Math.min(100, Math.round((page / totalPages) * 100))}%）`
        : `第 ${page} 页`
      : '';

    const methodBlock = methodInstruction
      ? `\n\n【用户导入的伴读方法与出题规范${methodName ? `：${methodName}` : ''} — 请全程严格遵循】\n${methodInstruction}`
      : '';

    const systemPrompt =
      '你是嵌入在专业 PDF 研学软件 philosophique 右侧的学术阅读助手（风格克制、结构清晰、逻辑严谨）。\n' +
      '请结合用户提供的当前文档摘录、截图识别内容回答问题，尽量准确引用来源页码（如 [P.12]），用简洁有层次的中文回复。\n' +
      '版面要求：尽量保持文字干净利落，避免堆砌多余星号、装饰性分隔线、emoji 或无意义符号。\n' +
      `当前阅读文档：《${docTitle || '未命名 PDF'}》${progressText ? `（当前阅读进度：${progressText}；除非用户明确要求，出题与伴读请严格围绕截至此页已读内容）` : ''}\n` +
      `已保存的文档摘录参考：\n${contextBlock}${methodBlock}`;

    const messages: ChatMessage[] = [{ role: 'system', content: systemPrompt }];

    const rawHistory = Array.isArray(body.history) ? body.history : [];
    for (const item of rawHistory.slice(-8)) {
      if (!isRecord(item)) continue;
      const role = item.role === 'assistant' ? 'assistant' : 'user';
      const content = typeof item.content === 'string' ? item.content.trim() : '';
      if (content) messages.push({ role, content });
    }

    const userParts: string[] = [];
    if (attachedOcrText) {
      userParts.push(
        `【用户在 PDF ${page ? `第 ${page} 页` : ''}框选的截图文字（本地 OCR 提取）】：\n${attachedOcrText}`
      );
    }
    userParts.push(question || '请提取并清晰解释这张图片中的核心信息与要点。');

    messages.push({ role: 'user', content: userParts.join('\n\n') });

    const { settings } = await resolveAiConfig();
    const { content, reasoning } = await chatCompletion(messages, {
      temperature: 0.45,
      reasoningEffort,
    });
    res.json({
      answer: content.trim(),
      reasoning,
      ocrText: attachedOcrText || undefined,
      model: settings.model || 'local-ai',
    });
  })
);

// ---------------------------------------------------------------------------
// Jianguoyun / WebDAV Cloud Sync
// ---------------------------------------------------------------------------

app.get('/api/sync/settings', (_req, res) => {
  res.json(loadSyncSettings());
});

app.put('/api/sync/settings', (req, res) => {
  const body = isRecord(req.body) ? req.body : {};
  const saved = saveSyncSettings({
    ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
    ...(typeof body.url === 'string' ? { url: body.url } : {}),
    ...(typeof body.username === 'string' ? { username: body.username } : {}),
    ...(typeof body.password === 'string' ? { password: body.password } : {}),
    ...(typeof body.remotePath === 'string' ? { remotePath: body.remotePath } : {}),
    ...(typeof body.syncPdfs === 'boolean' ? { syncPdfs: body.syncPdfs } : {}),
    ...(typeof body.autoSync === 'boolean' ? { autoSync: body.autoSync } : {}),
  });
  res.json(saved);
});

app.post(
  '/api/sync/test',
  ah(async (req, res) => {
    const body = isRecord(req.body) ? req.body : {};
    const result = await testWebDavConnection({
      ...(typeof body.url === 'string' ? { url: body.url } : {}),
      ...(typeof body.username === 'string' ? { username: body.username } : {}),
      ...(typeof body.password === 'string' ? { password: body.password } : {}),
      ...(typeof body.remotePath === 'string' ? { remotePath: body.remotePath } : {}),
    });
    res.json(result);
  })
);

app.post(
  '/api/sync/now',
  ah(async (_req, res) => {
    const result = await runWebDavSync();
    res.json(result);
  })
);

app.get(
  '/api/local-llm/status',
  ah(async (_req, res) => {
    const status = await detectLocalLlmStatus();
    res.json(status);
  })
);

app.post(
  '/api/local-llm/start',
  ah(async (_req, res) => {
    let status = await detectLocalLlmStatus();
    if (!status.running) {
      if (!status.available) {
        fail(res, 404, '未在本机找到 llama-server.exe 或 Qwen3.5-9B 模型文件。');
        return;
      }
      const proc = spawn(
        LOCAL_LLAMA_SERVER,
        [
          '-m',
          LOCAL_QWEN_MODEL,
          '--alias',
          LOCAL_QWEN_ALIAS,
          '--host',
          '127.0.0.1',
          '--port',
          '8080',
          '-ngl',
          '99',
          '--ctx-size',
          '16384',
          '--flash-attn',
          'on',
          '-ctk',
          'q8_0',
          '-ctv',
          'q8_0',
          '--jinja',
          '--top-k',
          '20',
          '--min-p',
          '0.0',
          '--temp',
          '0.7',
          '--top-p',
          '0.8',
          '--reasoning-budget',
          '0',
        ],
        { stdio: 'ignore', windowsHide: true }
      );
      managedLocalProc = proc;
      proc.once('exit', () => {
        if (managedLocalProc === proc) managedLocalProc = null;
      });

      const deadline = Date.now() + 50_000;
      let ready = false;
      while (Date.now() < deadline) {
        if (proc.exitCode !== null) {
          throw new HttpError(500, `本地 Qwen3.5 启动失败（退出码 ${proc.exitCode}）`);
        }
        const health = await probeLocalJson('http://127.0.0.1:8080/health', 1200);
        if (health && health.status === 'ok') {
          ready = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      if (!ready) {
        try {
          proc.kill();
        } catch {
          // ignore
        }
        throw new HttpError(504, '等待本地 Qwen3.5 加载模型超时，请检查显存占用后重试。');
      }
      status = await detectLocalLlmStatus();
    }

    const current = loadAiSettings();
    const saved = saveAiSettings({
      baseUrl: status.endpoint,
      apiKey: current.apiKey || 'local-qwen',
      model: status.modelAlias,
      visionModel: current.visionModel || status.modelAlias,
    });
    res.json({ ...status, settings: saved });
  })
);

app.post(
  '/api/local-llm/stop',
  ah(async (_req, res) => {
    if (managedLocalProc && managedLocalProc.exitCode === null) {
      try {
        managedLocalProc.kill();
      } catch {
        // ignore
      }
      managedLocalProc = null;
      await new Promise((r) => setTimeout(r, 400));
    }
    const status = await detectLocalLlmStatus();
    res.json(status);
  })
);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.once(sig, () => {
    if (managedLocalProc && managedLocalProc.exitCode === null) {
      try {
        managedLocalProc.kill();
      } catch {
        // ignore
      }
    }
    if (ocrWorkerProc && ocrWorkerProc.exitCode === null) {
      try {
        ocrWorkerProc.kill();
      } catch {
        // ignore
      }
    }
    process.exit(0);
  });
}

// ---------------------------------------------------------------------------
// Static frontend (production build) + SPA fallback
// ---------------------------------------------------------------------------

const distDir = process.env.STUDYREADER_DIST_DIR
  ? path.resolve(process.env.STUDYREADER_DIST_DIR)
  : path.resolve(process.cwd(), 'dist');
const distIndex = path.join(distDir, 'index.html');
if (fs.existsSync(distIndex)) {
  app.use(express.static(distDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) {
      next();
      return;
    }
    res.sendFile(distIndex);
  });
}

// Unknown API routes return JSON 404.
app.use('/api', (_req, res) => {
  fail(res, 404, 'API 路由不存在。');
});

// ---------------------------------------------------------------------------
// Error handling
// ---------------------------------------------------------------------------

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) {
    fail(res, err.status, err.message);
    return;
  }
  // Multer errors (e.g. file too large)
  if (err instanceof multer.MulterError) {
    fail(res, 400, `上传失败：${err.message}`);
    return;
  }
  // Body-parser payload too large
  if (isRecord(err) && (err.type === 'entity.too.large' || err.status === 413)) {
    fail(res, 413, '请求体过大，超出 50MB 限制。');
    return;
  }
  if (isRecord(err) && err.type === 'entity.parse.failed') {
    fail(res, 400, '请求体不是合法的 JSON。');
    return;
  }
  console.error('[server] 未处理错误', err);
  const message = err instanceof Error ? err.message : '服务器内部错误';
  fail(res, 500, message);
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

app.listen(PORT, '0.0.0.0', () => {
  const lan: string[] = [];
  for (const infos of Object.values(os.networkInterfaces())) {
    for (const info of infos ?? []) {
      const family = String(info.family);
      if ((family === 'IPv4' || family === '4') && !info.internal) {
        if (!info.address.startsWith('127.') && !info.address.startsWith('169.254.')) {
          lan.push(info.address);
        }
      }
    }
  }
  console.log(`\nStudyReader API 已启动`);
  console.log(`  本机访问:   http://localhost:${PORT}`);
  if (lan.length > 0) {
    console.log(`  局域网访问: ${lan.map((ip) => `http://${ip}:${PORT}`).join('  ')}`);
  }
  console.log(`  数据目录:   ${DATA_DIR}\n`);
});

export default app;
