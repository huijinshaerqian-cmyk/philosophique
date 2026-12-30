// Shared data contracts between Express backend and React frontend

export interface NormalizedRect {
  x: number; // 0..1 relative to page width
  y: number; // 0..1 relative to page height
  w: number; // 0..1
  h: number; // 0..1
}

export interface BacklinkAnchor {
  docId: string;
  docTitle: string;
  page: number; // 1-based page number
  rect?: NormalizedRect;
  /** Optional per-line rects for crisp multi-line highlights & underlines */
  rects?: NormalizedRect[];
}

export type DocFormat = 'pdf' | 'epub' | 'docx' | 'md' | 'txt' | 'html';

export interface StudyDoc {
  id: string;
  title: string;
  filename: string;
  format?: DocFormat;
  hasCover?: boolean;
  size: number;
  pageCount?: number;
  addedAt: number;
  lastPage?: number;
  /** Exact vertical scroll fraction (0..1) inside lastPage / chapter */
  lastScrollFraction?: number;
  /** Epoch ms when the book was last opened or read */
  lastReadAt?: number;
  /** Epoch ms when actual reading position (lastPage / lastScrollFraction) last changed */
  progressUpdatedAt?: number;
  /** Cumulative active reading time in seconds (synced across devices via max) */
  readSeconds?: number;
}

export interface ParsedDocChapter {
  index: number; // 1-based chapter/section index
  title: string;
  html: string;
}

export interface ParsedDocContent {
  format: DocFormat;
  title: string;
  author?: string;
  chapters: ParsedDocChapter[];
}

export interface MarkdownNoteDoc {
  /** 'set' for study-set note, or docId for document-bound note */
  scopeKey: string;
  content: string;
  updatedAt: number;
}

export type MarkdownNotesMap = Record<string, MarkdownNoteDoc>;

export interface MindmapDraftNode {
  tempId: string;
  parentTempId?: string | null;
  anchor: BacklinkAnchor;
  kind: 'text';
  title?: string;
  isTitleOnly?: boolean;
  text: string;
  comment?: string;
  color: string;
  tags?: string[];
}

export interface StudySet {
  id: string;
  name: string;
  description?: string;
  createdAt: number;
  updatedAt: number;
  docs: StudyDoc[];
}

export interface Excerpt {
  id: string;
  studySetId: string;
  anchor: BacklinkAnchor;
  kind: 'crop' | 'text';
  title?: string;          // Mindmap card title (typed or promoted from selected text)
  isTitleOnly?: boolean;   // True when the selected highlight text itself serves as the title
  parentId?: string | null;// Optional parent Excerpt ID in the Mindmap hierarchy
  text: string;            // Extracted text, OCR result, or user note
  comment?: string;        // User commentary / thought
  cropUrl?: string;        // e.g. /api/studysets/:setId/crops/:id.png
  color: string;           // highlight color hex
  style?: 'highlight' | 'underline'; // 'highlight' = soft fill, 'underline' = thick colored underline
  tags: string[];
  createdAt: number;
  updatedAt: number;
}

export interface InkPoint {
  x: number; // 0..1 relative to page width
  y: number; // 0..1 relative to page height
  p: number; // pressure 0..1
}

export interface InkStroke {
  id: string;
  tool: 'pen' | 'highlighter';
  color: string;
  width: number; // base width in normalized page-width units (e.g. 0.003)
  opacity: number;
  points: InkPoint[];
  createdAt: number;
}

// Map of pageNumber (string "1", "2"...) -> InkStroke[]
export type DocumentInkData = Record<string, InkStroke[]>;

export interface OcclusionBox {
  id: string;
  x: number; // 0..1 relative to crop image width
  y: number; // 0..1 relative to crop image height
  w: number;
  h: number;
  label?: string;
}

export interface Sm2State {
  interval: number;     // days
  repetitions: number;
  easeFactor: number;   // default 2.5
  dueAt: number;        // epoch ms
  lastReviewedAt?: number;
  /** Optional FSRS serialized card state powered by ts-fsrs */
  fsrsCard?: Record<string, unknown>;
}

export type UiTheme = 'zotero-light' | 'dark';

export interface ZoteroColorPreset {
  hex: string;
  name: string;
  meaning: string;
  detail: string;
}

export const ZOTERO_COLORS: ZoteroColorPreset[] = [
  { hex: '#e6b84c', name: '暖琥珀', meaning: '核心命题', detail: '主旨观点与核心论断' },
  { hex: '#52a675', name: '青苔绿', meaning: '概念界定', detail: '术语定义与范畴区分' },
  { hex: '#4a90d9', name: '静谧蓝', meaning: '逻辑推演', detail: '论证链条与因果结构' },
  { hex: '#de6464', name: '绯烟红', meaning: '质疑反驳', detail: '争议难点与批判交锋' },
  { hex: '#967adc', name: '暮光紫', meaning: '延伸联想', detail: '互文对照与个人灵感' },
];

export function findColorPreset(hex?: string): ZoteroColorPreset {
  const key = (hex || '').toLowerCase();
  const exact = ZOTERO_COLORS.find((c) => c.hex.toLowerCase() === key);
  if (exact) return exact;
  // Smooth fallback for legacy hexes
  if (key.includes('ff66') || key.includes('ef44') || key.includes('de64')) return ZOTERO_COLORS[3];
  if (key.includes('5fb2') || key.includes('10b9') || key.includes('52a6')) return ZOTERO_COLORS[1];
  if (key.includes('2ea8') || key.includes('38bd') || key.includes('4a90')) return ZOTERO_COLORS[2];
  if (key.includes('a28a') || key.includes('967a')) return ZOTERO_COLORS[4];
  return ZOTERO_COLORS[0];
}

export type FlashcardType = 'qa' | 'cloze' | 'occlusion';

export interface Flashcard {
  id: string;
  studySetId: string;
  type: FlashcardType;
  front: string;             // Question, or cloze text with {{c1::...}}, or occlusion prompt
  back: string;              // Answer / explanation
  imageUrl?: string;         // Crop image URL (especially for occlusion or visual Q&A)
  occlusions?: OcclusionBox[];
  excerptId?: string;
  anchors: BacklinkAnchor[]; // Supports multi-document backlinks!
  tags: string[];
  sm2: Sm2State;
  createdAt: number;
  updatedAt: number;
}

export type AiThinkingEffort = 'none' | 'low' | 'high' | 'max';

export interface AiSettings {
  baseUrl: string;      // e.g. https://api.deepseek.com/v1 or http://127.0.0.1:8080/v1
  apiKey: string;
  model: string;        // e.g. deepseek-flash / deepseek-v4-pro / qwen2.5-vl
  visionModel?: string; // Optional separate model for OCR on scanned PDF crops
  reasoningEffort?: AiThinkingEffort;
}

export interface AiOutlineNode {
  title: string;
  summary: string;
  excerptIds: string[];
  children?: AiOutlineNode[];
}

export interface AiQuizQuestion {
  id: string;
  kind: 'choice' | 'short';
  question: string;
  options?: string[];
  correctIndex?: number;
  answer: string;
  explanation: string;
  excerptIds: string[];
}

export type ReaderFilterMode = 'normal' | 'enhance' | 'warm' | 'dark';
export type ReaderToolMode = 'select' | 'crop' | 'pen' | 'highlighter' | 'eraser';

export interface ActiveJumpTarget {
  docId: string;
  page: number;
  rect?: NormalizedRect;
  excerptId?: string;
  nonce: number; // incremented so jumping to the same target re-triggers scroll & pulse
}

export interface WebDavSyncSettings {
  enabled: boolean;
  url: string;          // e.g. https://dav.jianguoyun.com/dav/
  username: string;     // Jianguoyun account email
  password: string;     // Jianguoyun App Password (应用密码)
  remotePath: string;   // e.g. /StudyReader
  syncPdfs: boolean;    // Sync PDF binaries as well as notes/progress/cards
  autoSync: boolean;    // Periodic background sync
  lastSyncedAt?: number;
  lastSyncSummary?: string;
}

export interface SyncResult {
  ok: boolean;
  syncedAt: number;
  uploadedFiles: number;
  downloadedFiles: number;
  mergedSets: number;
  mergedExcerpts: number;
  mergedFlashcards: number;
  updatedProgressDocs: number;
  summary: string;
}

export interface TranslateLookupResult {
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

export interface LookupHistoryEntry {
  id: string;
  sourceText: string;
  detectedLang: string;
  targetLang: string;
  translation: string;
  phonetic?: string;
  definitions?: Array<{ pos: string; meanings: string[] }>;
  docId?: string;
  docTitle?: string;
  page?: number;
  createdAt: number;
  cardCreated?: boolean;
}

export interface PomodoroSettings {
  focusMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  soundEnabled: boolean;
  autoStartBreak: boolean;
}

export interface PomodoroSession {
  id: string;
  mode: 'focus' | 'break';
  durationMinutes: number;
  studySetId?: string;
  studySetName?: string;
  docId?: string;
  docTitle?: string;
  label?: string;
  excerptsDelta?: number;
  lookupsDelta?: number;
  completedAt: number;
}

export interface PomodoroData {
  settings: PomodoroSettings;
  sessions: PomodoroSession[];
}

export interface AiAgentPermissions {
  library: boolean;
  lookup: boolean;
  flashcards: boolean;
  notesAndMindmap: boolean;
  pomodoro: boolean;
  autoExecute: boolean;
}

export interface AiAgentActionResult {
  tool: string;
  ok: boolean;
  summary: string;
  detail?: string;
}

export interface AiAgentResponse {
  reply: string;
  actions: AiAgentActionResult[];
  mutated: boolean;
  startPomodoro?: {
    minutes: number;
    label: string;
    studySetId?: string;
    docId?: string;
  };
  model: string;
}

export interface GoogleDriveSettings {
  enabled: boolean;
  clientId: string;
  clientSecret: string;
  connected: boolean;
  email?: string;
  displayName?: string;
  /** Desktop-only: direct mounted cloud drive folder (e.g. N:\我的云端硬盘\StudyReader) — zero OAuth required! */
  localSyncPath?: string;
  syncFolderName: string;
  syncPdfs: boolean;
  autoSync: boolean;
  lastSyncedAt?: number;
  lastSyncSummary?: string;
}

export interface GoogleDriveItem {
  id: string;
  name: string;
  mimeType: string;
  isFolder: boolean;
  size: number;
  modifiedTime?: string;
  isGoogleDoc?: boolean;
}

export type RecallCardCoverMode = 'in-place' | 'collapse-title';
export type RecallAfterRevealMode = 'keep-until-reset' | 'auto-rehide-prev';

export interface RecallConfig {
  /** 回忆时挡住：脑图卡片正文/答案 */
  hideCardAnswer: boolean;
  /** 回忆时挡住：脑图下一层分支 */
  hideChildBranches: boolean;
  /** 回忆时挡住：荧光笔（短词高亮与荧光笔手绘笔迹） */
  hideHighlights: boolean;
  /** 回忆时挡住：划重点（下划线）与截图图片 */
  hideUnderlinesAndImages: boolean;
  /** 回忆时挡住：文档摘录（正文段落摘录） */
  hideDocExcerpts: boolean;
  /** 没摘录的段落（点一下盖住） */
  tapParagraphToCover: boolean;
  /** 盖住的卡片形态 */
  cardCoverMode: RecallCardCoverMode;
  /** 揭开以后的行为 */
  afterRevealMode: RecallAfterRevealMode;
  /** AI 渐进提示开关 */
  aiHintEnabled: boolean;
  /** 五色逻辑角色定向筛选（null = 全部） */
  colorFilter: string | null;
}

export interface RecallHintResponse {
  hint: string;
  level: 1 | 2 | 3;
  model: string;
}

export interface FeynmanGradeResult {
  score: number;
  mastery: 'again' | 'hard' | 'good' | 'easy';
  verdict: string;
  coveredPoints: string[];
  missedPoints: string[];
  corrections: string[];
  followUpQuestion: string;
  model: string;
}

export interface StudyCompanionConcept {
  id: string;
  term: string;
  note: string;
  mastery: 'fuzzy' | 'learning' | 'mastered';
  source?: string;
  studySetName?: string;
  updatedAt: number;
}

export interface StudyCompanionQuestion {
  id: string;
  text: string;
  source?: string;
  createdAt: number;
}

export interface StudyCompanionMemory {
  includeInAiChat: boolean;
  learnerProfile: string;
  concepts: StudyCompanionConcept[];
  openQuestions: StudyCompanionQuestion[];
  updatedAt?: number;
}

export interface StudyCompanionMethod {
  id: string;
  name: string;
  content: string;
  createdAt: number;
  updatedAt: number;
  isTemplate?: boolean;
}

export interface StudyCompanionBindings {
  globalId: string | null;
  bySetId: Record<string, string | null>;
  byDocId: Record<string, string | null>;
}

export interface StudyCompanionPlanItem {
  id: string;
  text: string;
  done: boolean;
  tag: string;
  estPomodoros?: number;
  studySetId?: string;
  createdAt: number;
  updatedAt?: number;
}

export interface AiHomeReminder {
  id: string;
  title: string;
  detail: string;
  level: 'info' | 'nudge' | 'urgent';
  actionLabel?: string;
  setId?: string;
  docId?: string;
  navTarget?: 'pdfs' | 'studysets' | 'review' | 'excerpts' | 'cards' | 'ai' | 'mindmap' | 'gdrive';
}

export interface AiHomeRecommendation {
  setId?: string;
  docId?: string;
  title: string;
  reason: string;
  badge: string;
  suggestedMinutes?: number;
}

export interface AiHomeCycle {
  name: string;
  dayIndex: number;
  totalDays: number;
  weeklyTargetPomodoros: number;
  cadenceNote: string;
  updatedAt: number;
}

export interface AiHomeState {
  greetingTitle?: string;
  greetingSub?: string;
  focusRecommendations: AiHomeRecommendation[];
  reminders: AiHomeReminder[];
  cycle: AiHomeCycle | null;
  updatedAt: number;
  generatedByModel?: string;
}

export interface StudyCompanionData {
  memory: StudyCompanionMemory;
  readingMethods: {
    methods: StudyCompanionMethod[];
    bindings: StudyCompanionBindings;
    updatedAt?: number;
  };
  studyPlans: StudyCompanionPlanItem[];
  aiHome?: AiHomeState;
}
