import type {
  AiAgentPermissions,
  AiAgentResponse,
  AiOutlineNode,
  AiQuizQuestion,
  AiSettings,
  AiThinkingEffort,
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
  ParsedDocContent,
  PomodoroData,
  PomodoroSession,
  PomodoroSettings,
  RecallHintResponse,
  StudyCompanionData,
  StudyDoc,
  StudySet,
  SyncResult,
  TranslateLookupResult,
  WebDavSyncSettings,
} from '../../shared/types';
import { isStandaloneMobileRuntime, mobileApi } from '../platform/mobileApiAdapter';

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, options);
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
    } catch {
      const text = await res.text();
      if (text) msg = text;
    }
    throw new Error(msg);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

const serverApi = {
  // Server info (LAN URLs for tablet)
  getServerInfo: () =>
    request<{ port: number; lanUrls: string[]; dataDir: string }>('/api/info'),

  // Study Sets
  listStudySets: () => request<StudySet[]>('/api/studysets'),
  createStudySet: (name: string, description = '') =>
    request<StudySet>('/api/studysets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description }),
    }),
  updateStudySet: (setId: string, patch: Partial<Pick<StudySet, 'name' | 'description'>>) =>
    request<StudySet>(`/api/studysets/${setId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  deleteStudySet: (setId: string) =>
    request<void>(`/api/studysets/${setId}`, { method: 'DELETE' }),

  // Documents (Multi-PDF per Study Set)
  uploadPdf: async (setId: string, file: File): Promise<StudyDoc> => {
    const form = new FormData();
    form.append('file', file);
    return request<StudyDoc>(`/api/studysets/${setId}/docs`, {
      method: 'POST',
      body: form,
    });
  },
  importDirectoryToSet: (
    setId: string,
    dirPath: string,
    options?: { pdfOnly?: boolean; recursive?: boolean }
  ) =>
    request<{ studySet: StudySet; added: StudyDoc[]; skipped: number; dirName: string }>(
      `/api/studysets/${setId}/import-directory`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dirPath,
          pdfOnly: options?.pdfOnly ?? false,
          recursive: options?.recursive ?? true,
        }),
      }
    ),
  createStudySetFromDirectory: (
    dirPath: string,
    options?: { name?: string; pdfOnly?: boolean; recursive?: boolean }
  ) =>
    request<{ studySet: StudySet; added: StudyDoc[]; skipped: number; dirName: string }>(
      `/api/studysets/import-directory`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dirPath,
          name: options?.name,
          pdfOnly: options?.pdfOnly ?? false,
          recursive: options?.recursive ?? true,
        }),
      }
    ),
  updateDocMeta: (
    setId: string,
    docId: string,
    patch: Partial<
      Pick<StudyDoc, 'title' | 'lastPage' | 'lastScrollFraction' | 'lastReadAt' | 'progressUpdatedAt' | 'readSeconds' | 'pageCount'>
    >
  ) =>
    request<StudyDoc>(`/api/studysets/${setId}/docs/${docId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  deleteDoc: (setId: string, docId: string) =>
    request<void>(`/api/studysets/${setId}/docs/${docId}`, { method: 'DELETE' }),
  getPdfUrl: (setId: string, docId: string) => `/api/studysets/${setId}/docs/${docId}/file`,
  resolvePdfUrl: async (setId: string, docId: string) =>
    `/api/studysets/${setId}/docs/${docId}/file`,
  pinPdfUrl: (_setId: string, _docId: string) => {},
  unpinPdfUrl: (_setId: string, _docId: string) => {},
  releasePdfUrl: (_setId: string, _docId: string) => {},
  getCachedThumb: async (_cacheKey: string): Promise<string | null> => null,
  saveCachedThumb: async (_cacheKey: string, _dataUrl: string): Promise<void> => {},
  getDocCoverUrl: (setId: string, docId: string) => `/api/studysets/${setId}/docs/${docId}/cover`,
  getDocContent: (setId: string, docId: string) =>
    request<ParsedDocContent>(`/api/studysets/${setId}/docs/${docId}/content`),

  // Excerpts (Crops & Text Highlights)
  listExcerpts: (setId: string) => request<Excerpt[]>(`/api/studysets/${setId}/excerpts`),
  createExcerpt: (
    setId: string,
    payload: Omit<Excerpt, 'id' | 'studySetId' | 'createdAt' | 'updatedAt' | 'cropUrl'> & {
      cropDataUrl?: string;
    }
  ) =>
    request<Excerpt>(`/api/studysets/${setId}/excerpts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  updateExcerpt: (setId: string, excerptId: string, patch: Partial<Excerpt>) =>
    request<Excerpt>(`/api/studysets/${setId}/excerpts/${excerptId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  deleteExcerpt: (setId: string, excerptId: string) =>
    request<void>(`/api/studysets/${setId}/excerpts/${excerptId}`, { method: 'DELETE' }),
  createExcerptsBatch: (
    setId: string,
    payload: {
      nodes: MindmapDraftNode[];
      replaceDocId?: string | null;
      replaceAllInSet?: boolean;
    }
  ) =>
    request<{ created: Excerpt[]; allExcerpts: Excerpt[] }>(
      `/api/studysets/${setId}/excerpts/batch`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),

  // Markdown Notes (bound to StudySet 'set' or docId)
  listMarkdownNotes: (setId: string) =>
    request<MarkdownNotesMap>(`/api/studysets/${setId}/markdown-notes`),
  saveMarkdownNote: (setId: string, scopeKey: string, content: string) =>
    request<MarkdownNoteDoc>(
      `/api/studysets/${setId}/markdown-notes/${encodeURIComponent(scopeKey)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      }
    ),

  // Stylus Ink Strokes per Document
  getDocInk: (setId: string, docId: string) =>
    request<DocumentInkData>(`/api/studysets/${setId}/docs/${docId}/ink`),
  saveDocInk: (setId: string, docId: string, ink: DocumentInkData) =>
    request<{ ok: boolean }>(`/api/studysets/${setId}/docs/${docId}/ink`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ink),
    }),

  // Flashcards
  listFlashcards: (setId: string) => request<Flashcard[]>(`/api/studysets/${setId}/flashcards`),
  createFlashcard: (
    setId: string,
    payload: Omit<Flashcard, 'id' | 'studySetId' | 'createdAt' | 'updatedAt'>
  ) =>
    request<Flashcard>(`/api/studysets/${setId}/flashcards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  importFlashcardsBatch: (
    setId: string,
    cards: Array<{
      type: 'qa' | 'cloze' | 'occlusion';
      front: string;
      back: string;
      tags?: string[];
    }>
  ) =>
    request<{ cards: Flashcard[] }>(`/api/studysets/${setId}/flashcards/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cards }),
    }),
  updateFlashcard: (setId: string, cardId: string, patch: Partial<Flashcard>) =>
    request<Flashcard>(`/api/studysets/${setId}/flashcards/${cardId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  deleteFlashcard: (setId: string, cardId: string) =>
    request<void>(`/api/studysets/${setId}/flashcards/${cardId}`, { method: 'DELETE' }),

  // AI Settings & Local Qwen3.5 Engine
  getAiSettings: () => request<AiSettings>('/api/settings/ai'),
  saveAiSettings: (settings: AiSettings) =>
    request<AiSettings>('/api/settings/ai', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    }),
  getLocalLlmStatus: () =>
    request<{
      running: boolean;
      endpoint: string;
      modelAlias: string;
      managedByApp: boolean;
      available: boolean;
      source: string;
    }>('/api/local-llm/status'),
  startLocalLlm: () =>
    request<{
      running: boolean;
      endpoint: string;
      modelAlias: string;
      managedByApp: boolean;
      available: boolean;
      source: string;
      settings: AiSettings;
    }>('/api/local-llm/start', { method: 'POST' }),
  stopLocalLlm: () =>
    request<{
      running: boolean;
      endpoint: string;
      modelAlias: string;
      managedByApp: boolean;
      available: boolean;
      source: string;
    }>('/api/local-llm/stop', { method: 'POST' }),
  getOcrStatus: () =>
    request<{ available: boolean; warm: boolean; engine: string }>('/api/ocr/status'),
  ocrImage: (imageDataUrl: string) =>
    request<{ text: string; elapsedMs: number; engine: string }>('/api/ocr/image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageDataUrl }),
    }),
  aiOcrExcerpt: (setId: string, excerptId: string, engine: 'local' | 'vision' = 'local') =>
    request<{ text: string; excerpt: Excerpt; engine?: string }>(`/api/ai/ocr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ setId, excerptId, engine }),
    }),
  aiGenerateFlashcards: (setId: string, excerptIds: string[], count = 5) =>
    request<{ cards: Flashcard[] }>(`/api/ai/flashcards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ setId, excerptIds, count }),
    }),
  aiGenerateOutline: (setId: string, excerptIds: string[]) =>
    request<{ nodes: AiOutlineNode[]; markdown: string }>(`/api/ai/outline`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ setId, excerptIds }),
    }),
  aiGenerateQuiz: (setId: string, excerptIds: string[], count = 5) =>
    request<{ questions: AiQuizQuestion[] }>(`/api/ai/quiz`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ setId, excerptIds, count }),
    }),
  aiChat: (payload: {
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
    reasoningEffort?: AiThinkingEffort;
  }) =>
    request<{ answer: string; reasoning?: string; ocrText?: string; model: string }>(`/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  aiRecallHint: (payload: {
    title?: string;
    text: string;
    comment?: string;
    childrenSummary?: string;
    kind?: 'card' | 'branch' | 'excerpt';
    level: 1 | 2 | 3;
    previousHints?: string[];
  }) =>
    request<RecallHintResponse>('/api/ai/recall-hint', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  aiFeynmanGrade: (payload: {
    title?: string;
    referenceText: string;
    referenceComment?: string;
    childrenSummary?: string;
    userAnswer: string;
    mode?: 'write' | 'oral';
  }) =>
    request<FeynmanGradeResult>('/api/ai/feynman-grade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  // Jianguoyun WebDAV Sync
  getSyncSettings: () => request<WebDavSyncSettings>('/api/sync/settings'),
  saveSyncSettings: (patch: Partial<WebDavSyncSettings>) =>
    request<WebDavSyncSettings>('/api/sync/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  testSync: (patch: Partial<WebDavSyncSettings>) =>
    request<{ ok: boolean; message: string }>('/api/sync/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  syncNow: () =>
    request<SyncResult>('/api/sync/now', {
      method: 'POST',
    }),

  // Word Lookup & Translation
  translateLookup: (
    text: string,
    targetLang?: string,
    meta?: { docId?: string; docTitle?: string; page?: number }
  ) =>
    request<TranslateLookupResult>('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        ...(targetLang ? { targetLang } : {}),
        ...(meta ?? {}),
      }),
    }),
  listLookupHistory: () => request<LookupHistoryEntry[]>('/api/lookup-history'),
  deleteLookupHistory: (id: string) =>
    request<void>(`/api/lookup-history/${id}`, { method: 'DELETE' }),

  // Move Document Between StudySets
  moveDoc: (fromSetId: string, docId: string, toSetId: string) =>
    request<{ doc: StudyDoc; movedExcerpts: number; movedCards: number }>(
      `/api/studysets/${fromSetId}/docs/${docId}/move`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toSetId }),
      }
    ),

  // Pomodoro Focus Timer
  getPomodoro: () => request<PomodoroData>('/api/pomodoro'),
  getStudyCompanion: () => request<StudyCompanionData>('/api/study-companion'),
  saveStudyCompanion: (payload: StudyCompanionData) =>
    request<StudyCompanionData>('/api/study-companion', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  updatePomodoroSettings: (patch: Partial<PomodoroSettings>) =>
    request<PomodoroData>('/api/pomodoro/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  recordPomodoroSession: (
    payload: Omit<PomodoroSession, 'id' | 'completedAt'>
  ) =>
    request<PomodoroSession>('/api/pomodoro/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  // Full-Permission AI Study Agent
  runAgent: (payload: {
    message: string;
    activeSetId?: string;
    activeDocId?: string;
    history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    permissions?: Partial<AiAgentPermissions>;
  }) =>
    request<AiAgentResponse>('/api/agent/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  // Google Drive Binding, Browser, Import & Bidirectional Sync
  getGoogleDriveSettings: () =>
    request<GoogleDriveSettings & { redirectUri: string }>('/api/gdrive/settings'),
  saveGoogleDriveSettings: (patch: Partial<GoogleDriveSettings>) =>
    request<GoogleDriveSettings & { redirectUri: string }>('/api/gdrive/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  getGoogleDriveAuthUrl: () =>
    request<{ url: string; redirectUri: string }>('/api/gdrive/auth-url'),
  authorizeGoogleDriveNative: async (): Promise<GoogleDriveSettings & { redirectUri: string }> => {
    throw new Error('Desktop uses browser OAuth callback');
  },
  disconnectGoogleDrive: () =>
    request<GoogleDriveSettings>('/api/gdrive/disconnect', { method: 'POST' }),
  listGoogleDriveFiles: (folderId = 'root', q = '') =>
    request<{ folderId: string; folderName: string; items: GoogleDriveItem[] }>(
      `/api/gdrive/files?folderId=${encodeURIComponent(folderId)}&q=${encodeURIComponent(q)}`
    ),
  importGoogleDriveFile: (setId: string, fileId: string) =>
    request<{ doc: StudyDoc; skipped: boolean; repaired?: boolean }>('/api/gdrive/import-file', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ setId, fileId }),
    }),
  importGoogleDriveFolder: (payload: {
    folderId: string;
    folderName?: string;
    targetSetId?: string;
    createNewSet?: boolean;
  }) =>
    request<{
      studySet: StudySet;
      added: StudyDoc[];
      skipped: number;
      failed?: number;
      lastError?: string;
      folderName: string;
    }>(
      '/api/gdrive/import-folder',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),
  syncGoogleDriveNow: () =>
    request<SyncResult>('/api/gdrive/sync', { method: 'POST' }),
};

export const api: typeof serverApi = isStandaloneMobileRuntime()
  ? (mobileApi as unknown as typeof serverApi)
  : serverApi;
