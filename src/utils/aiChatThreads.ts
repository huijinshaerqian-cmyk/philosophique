import type { AiOutlineNode } from '../../shared/types';

export interface SavedChatItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  hasImage?: boolean;
  ocrText?: string;
  page?: number;
  model?: string;
  outlineNodes?: AiOutlineNode[];
  createdAt?: number;
}

export interface AiChatThread {
  id: string;
  setId: string;
  docId: string | null;
  title: string;
  messages: SavedChatItem[];
  createdAt: number;
  updatedAt: number;
}

const STORAGE_KEY = 'philosophique.aiThreads.v1';
const MAX_THREADS = 60;
const MAX_MESSAGES_PER_THREAD = 60;

export function loadAllAiThreads(): AiChatThread[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t): t is AiChatThread => Boolean(t && typeof t.id === 'string' && Array.isArray(t.messages)))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  } catch {
    return [];
  }
}

export function saveAllAiThreads(threads: AiChatThread[]): void {
  try {
    const trimmed = [...threads]
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, MAX_THREADS)
      .map((t) => ({
        ...t,
        messages: t.messages.slice(-MAX_MESSAGES_PER_THREAD).map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          ...(m.reasoning ? { reasoning: m.reasoning } : {}),
          ...(m.hasImage ? { hasImage: true } : {}),
          ...(m.ocrText ? { ocrText: m.ocrText } : {}),
          ...(typeof m.page === 'number' ? { page: m.page } : {}),
          ...(m.model ? { model: m.model } : {}),
          ...(m.outlineNodes && m.outlineNodes.length > 0 ? { outlineNodes: m.outlineNodes } : {}),
          ...(m.createdAt ? { createdAt: m.createdAt } : {}),
        })),
      }));
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Fallback if quota tight: drop reasoning fields and retry with fewer threads
    try {
      const compact = [...threads]
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .slice(0, 25)
        .map((t) => ({
          ...t,
          messages: t.messages.slice(-30).map((m) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            ...(m.page ? { page: m.page } : {}),
            ...(m.model ? { model: m.model } : {}),
          })),
        }));
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // ignore
    }
  }
}

export function getThreadsForScope(
  all: AiChatThread[],
  setId: string,
  docId: string | null
): AiChatThread[] {
  return all
    .filter((t) => t.setId === setId && (docId ? t.docId === docId : t.docId === null))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export function deriveThreadTitle(firstText: string): string {
  const clean = firstText.replace(/\s+/g, ' ').trim();
  if (!clean) return '新对话';
  return clean.length > 18 ? `${clean.slice(0, 18)}…` : clean;
}

export function createAiThread(setId: string, docId: string | null, title = '新对话'): AiChatThread {
  const now = Date.now();
  return {
    id: `chat_${now}_${Math.random().toString(36).slice(2, 6)}`,
    setId,
    docId,
    title,
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function formatRelativeThreadTime(ts: number): string {
  const diff = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins}分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}小时前`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}天前`;
  return new Date(ts).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}
