import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  BookOpen,
  Check,
  ChevronRight,
  Copy,
  Cpu,
  Download,
  FileText,
  ImagePlus,
  Languages,
  Layers,
  Loader2,
  Network,
  NotebookPen,
  Play,
  RotateCcw,
  Send,
  Settings2,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  AiOutlineNode,
  AiThinkingEffort,
  BacklinkAnchor,
  Excerpt,
  Flashcard,
  MindmapDraftNode,
  RecallConfig,
  StudySet,
  UiTheme,
} from '../../shared/types';
import type { ReviewRating } from '../utils/sm2';
import type { RecallHintTarget } from './RecallHintPopover';
import type { FeynmanTarget } from './FeynmanTestModal';
import { api } from '../api/client';
import {
  copyMarkdownText,
  downloadMarkdownFile,
  exportNotesToMarkdown,
  exportOutlineToMarkdown,
  htmlToMarkdown,
} from '../utils/markdownExport';
import ReadestHighlightsPane from './ReadestHighlightsPane';
import EmbeddedBrowserPane from './EmbeddedBrowserPane';
import MindmapStudio from './MindmapStudio';
import MarkdownNotesPane from './MarkdownNotesPane';
import ReadingMethodDrawer, { type MethodDrawerTab } from './ReadingMethodDrawer';
import CleanMarkdownText from './CleanMarkdownText';
import { parseImportedFlashcards } from '../utils/flashcardImport';
import {
  THINKING_EFFORT_OPTIONS,
  buildNotebookLmPacket,
  buildProgressQuizPrompt,
  formatProgressLabel,
  loadAiThinkingEffort,
  loadReadingMethodBindings,
  loadReadingMethods,
  resolveActiveReadingMethod,
  saveAiThinkingEffort,
  saveReadingMethodBindings,
  saveReadingMethods,
  type ReadingMethodBindings,
  type ReadingMethodProfile,
} from '../utils/readingMethods';
import {
  buildMemoryPromptBlock,
  loadLongTermMemory,
  saveLongTermMemory,
  type LongTermMemoryState,
} from '../utils/longTermMemory';

export type RightStudioTab = 'chat' | 'browser' | 'mdnote' | 'notes' | 'outline' | 'cards';

export interface PendingCropForAi {
  imageDataUrl: string;
  text: string;
  page: number;
  nonce: number;
}

interface ChatItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  imageDataUrl?: string;
  ocrText?: string;
  page?: number;
  model?: string;
  outlineNodes?: AiOutlineNode[];
}

export interface ReaderRightStudioProps {
  studySet: StudySet;
  studySets?: StudySet[];
  onSelectStudySet?: (setId: string) => void;
  activeDocId: string | null;
  activeDocTitle: string;
  currentPage: number;
  totalPages?: number;
  theme: UiTheme;
  activeTab: RightStudioTab;
  excerpts: Excerpt[];
  selectedExcerptId: string | null;
  pendingCrop: PendingCropForAi | null;
  onClearPendingCrop: () => void;
  onClose: () => void;
  onJumpToAnchor: (anchor: BacklinkAnchor, excerptId?: string) => void;
  onUpdateExcerpt: (excerptId: string, patch: Partial<Excerpt>) => Promise<void>;
  onDeleteExcerpt: (excerptId: string) => Promise<void>;
  onOcrExcerpt: (excerptId: string) => Promise<void>;
  onMakeCardFromExcerpt: (excerpt: Excerpt) => void;
  onCreateExcerpt?: (payload: {
    anchor: BacklinkAnchor;
    kind: 'crop' | 'text';
    text: string;
    title?: string;
    isTitleOnly?: boolean;
    comment?: string;
    cropDataUrl?: string;
    color: string;
    tags?: string[];
    createCardImmediately?: boolean;
  }) => Promise<void>;
  onQuickTitleCard?: (excerpt: Excerpt, children?: Excerpt[]) => Promise<void>;
  onImportMindmapNodes?: (payload: {
    nodes: MindmapDraftNode[];
    replaceDocId?: string | null;
    replaceAllInSet?: boolean;
  }) => Promise<number>;
  onSwitchTab?: (tab: RightStudioTab) => void;
  annotationStyle?: 'highlight' | 'underline';
  onChangeAnnotationStyle?: (style: 'highlight' | 'underline') => void;
  activeParentId?: string | null;
  onSetActiveParent?: (id: string | null) => void;
  mindmapWide?: boolean;
  onToggleMindmapWide?: () => void;
  onCardsGenerated?: (cards: Flashcard[]) => void;
  onOpenSettings?: () => void;
  /** Synced Multi-Angle Recall Mode props for split-screen Mindmap */
  recallMode?: boolean;
  onToggleRecallMode?: () => void;
  recallConfig?: RecallConfig;
  onChangeRecallConfig?: (patch: Partial<RecallConfig>) => void;
  revealedCardIds?: Set<string>;
  revealedBranchIds?: Set<string>;
  onToggleRevealCard?: (excerptId: string) => void;
  onToggleRevealBranch?: (excerptId: string) => void;
  onResetAllRecall?: () => void;
  onOpenRecallHint?: (target: RecallHintTarget) => void;
  onOpenFeynman?: (target: FeynmanTarget) => void;
  onRateExcerptFsrs?: (excerpt: Excerpt, rating: ReviewRating, children?: Excerpt[]) => Promise<void>;
}

export default function ReaderRightStudio({
  studySet,
  studySets = [],
  onSelectStudySet,
  activeDocId,
  activeDocTitle,
  currentPage,
  totalPages,
  theme,
  activeTab,
  excerpts,
  selectedExcerptId,
  pendingCrop,
  onClearPendingCrop,
  onClose,
  onJumpToAnchor,
  onUpdateExcerpt,
  onDeleteExcerpt,
  onOcrExcerpt,
  onMakeCardFromExcerpt,
  onCreateExcerpt,
  onQuickTitleCard,
  onImportMindmapNodes,
  onSwitchTab,
  annotationStyle = 'highlight',
  onChangeAnnotationStyle,
  activeParentId = null,
  onSetActiveParent,
  mindmapWide = false,
  onToggleMindmapWide,
  onCardsGenerated,
  onOpenSettings,
  recallMode,
  onToggleRecallMode,
  recallConfig,
  onChangeRecallConfig,
  revealedCardIds,
  revealedBranchIds,
  onToggleRevealCard,
  onToggleRevealBranch,
  onResetAllRecall,
  onOpenRecallHint,
  onOpenFeynman,
  onRateExcerptFsrs,
}: ReaderRightStudioProps) {
  const isDark = theme === 'dark';

  const [messages, setMessages] = useState<ChatItem[]>([]);
  const [input, setInput] = useState('');
  const [attachedCrop, setAttachedCrop] = useState<PendingCropForAi | null>(null);
  const [sending, setSending] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [outlineNodes, setOutlineNodes] = useState<AiOutlineNode[]>([]);
  const [outlineBusy, setOutlineBusy] = useState(false);
  const [outlineErr, setOutlineErr] = useState<string | null>(null);

  const [cardsBusy, setCardsBusy] = useState(false);
  const [cardsMsg, setCardsMsg] = useState<string | null>(null);
  const [mdCopiedKey, setMdCopiedKey] = useState<string | null>(null);
  const [notesDropOver, setNotesDropOver] = useState(false);
  const [browserMounted, setBrowserMounted] = useState(activeTab === 'browser');
  const [incomingNoteSignal, setIncomingNoteSignal] = useState<{
    scope: 'set' | 'doc';
    markdown: string;
    nonce: number;
  } | null>(null);

  useEffect(() => {
    if (activeTab === 'browser' && !browserMounted) setBrowserMounted(true);
  }, [activeTab, browserMounted]);

  const [localStatus, setLocalStatus] = useState<{
    running: boolean;
    available: boolean;
    modelAlias: string;
  } | null>(null);
  const [startingLocal, setStartingLocal] = useState(false);

  // Reading Method Profiles (imported .md instructions following user progress) & NotebookLM bridge
  const [methods, setMethods] = useState<ReadingMethodProfile[]>(() => loadReadingMethods());
  const [methodBindings, setMethodBindings] = useState<ReadingMethodBindings>(() =>
    loadReadingMethodBindings()
  );
  const [methodDrawerOpen, setMethodDrawerOpen] = useState(false);
  const [methodDrawerTab, setMethodDrawerTab] = useState<MethodDrawerTab>('methods');
  const [lmCopied, setLmCopied] = useState(false);
  const [memory, setMemory] = useState<LongTermMemoryState>(() => loadLongTermMemory());
  const [prefillConceptNote, setPrefillConceptNote] = useState<string | null>(null);
  const [thinkingEffort, setThinkingEffort] = useState<AiThinkingEffort>(() => loadAiThinkingEffort());
  const [quizCount, setQuizCount] = useState<number>(8);
  const [expandedReasoningIds, setExpandedReasoningIds] = useState<Set<string>>(() => new Set());

  const changeThinkingEffort = (next: AiThinkingEffort) => {
    setThinkingEffort(next);
    saveAiThinkingEffort(next);
  };
  const toggleReasoningExpand = (id: string) => {
    setExpandedReasoningIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleMemoryChange = (next: LongTermMemoryState) => {
    setMemory(next);
    saveLongTermMemory(next);
  };

  const handleMethodsChange = (next: ReadingMethodProfile[]) => {
    setMethods(next);
    saveReadingMethods(next);
  };
  const handleBindingsChange = (next: ReadingMethodBindings) => {
    setMethodBindings(next);
    saveReadingMethodBindings(next);
  };
  const resolvedMethod = useMemo(
    () => resolveActiveReadingMethod(methods, methodBindings, studySet.id, activeDocId),
    [methods, methodBindings, studySet.id, activeDocId]
  );
  const progressLabel = useMemo(
    () => formatProgressLabel(currentPage, totalPages),
    [currentPage, totalPages]
  );
  const latestAssistantMsg = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant' && messages[i].content.trim()) {
        return messages[i].content;
      }
    }
    return '';
  }, [messages]);

  const copyNotebookLmPacket = async (overrideQuizText?: string) => {
    const packet = buildNotebookLmPacket({
      docTitle: activeDocTitle,
      currentPage,
      totalPages,
      method: resolvedMethod.method,
      excerpts: docExcerpts.length > 0 ? docExcerpts : excerpts,
      latestQuizText: overrideQuizText ?? latestAssistantMsg,
    });
    const ok = await copyMarkdownText(packet);
    if (ok) {
      setLmCopied(true);
      window.setTimeout(() => setLmCopied(false), 1800);
    }
  };

  const handleImportNotebookLmToNotes = async (text: string) => {
    const scopeKey = activeDocId || 'set';
    const stamp = new Date().toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    const block = `\n\n### NotebookLM 导入 · [[P.${currentPage || 1}]]（${stamp}）\n\n${text}\n`;
    const map = await api.listMarkdownNotes(studySet.id).catch(() => ({} as Record<string, { content?: string }>));
    const existing = map[scopeKey]?.content ?? '';
    await api.saveMarkdownNote(studySet.id, scopeKey, `${existing}${block}`);
    setIncomingNoteSignal({
      scope: activeDocId ? 'doc' : 'set',
      markdown: block.trim(),
      nonce: Date.now(),
    });
  };

  const handleImportNotebookLmToCards = async (text: string): Promise<number> => {
    const parsed = parseImportedFlashcards(text, 'NotebookLM');
    if (parsed.length === 0) return 0;
    const res = await api.importFlashcardsBatch(
      studySet.id,
      parsed.map((c) => ({
        type: c.type,
        front: c.front,
        back: c.back,
        tags: c.tags,
      }))
    );
    onCardsGenerated?.(res.cards || []);
    return (res.cards || []).length;
  };

  const scrollRef = useRef<HTMLDivElement | null>(null);

  const docExcerpts = useMemo(
    () => excerpts.filter((e) => !activeDocId || e.anchor.docId === activeDocId),
    [excerpts, activeDocId]
  );

  const excerptById = useMemo(() => {
    const map = new Map<string, Excerpt>();
    for (const e of excerpts) map.set(e.id, e);
    return map;
  }, [excerpts]);

  useEffect(() => {
    api
      .getLocalLlmStatus()
      .then((st) =>
        setLocalStatus({
          running: st.running,
          available: st.available,
          modelAlias: st.modelAlias,
        })
      )
      .catch(() => {});
  }, []);

  // Receive cropped PDF region sent via "问 AI"
  useEffect(() => {
    if (!pendingCrop) return;
    setAttachedCrop(pendingCrop);
    setInput((prev) => (prev.trim() ? prev : '提取图片信息，并解释。'));
    onClearPendingCrop();
  }, [pendingCrop, onClearPendingCrop]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, sending]);

  const handleStartLocalQwen = async () => {
    setStartingLocal(true);
    try {
      const res = await api.startLocalLlm();
      setLocalStatus({
        running: res.running,
        available: res.available,
        modelAlias: res.modelAlias,
      });
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content: `启动本机 Qwen3.5 失败：${err instanceof Error ? err.message : String(err)}`,
        },
      ]);
    } finally {
      setStartingLocal(false);
    }
  };

  const sendPrompt = async (overrideQuestion?: string, overrideCrop?: PendingCropForAi | null) => {
    const q = (overrideQuestion ?? input).trim();
    const crop = overrideCrop !== undefined ? overrideCrop : attachedCrop;
    if ((!q && !crop) || sending) return;

    const userMsg: ChatItem = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: q || '提取图片信息，并解释。',
      imageDataUrl: crop?.imageDataUrl,
      ocrText: crop?.text,
      page: crop?.page ?? currentPage,
    };

    const history = messages.slice(-8).map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, userMsg]);
    if (overrideQuestion === undefined) setInput('');
    if (overrideCrop === undefined) setAttachedCrop(null);
    setSending(true);

    try {
      const memoryBlock = buildMemoryPromptBlock(memory);
      const combinedMethod = `${resolvedMethod.method?.content ?? ''}${memoryBlock}`.trim() || undefined;
      const res = await api.aiChat({
        setId: studySet.id,
        docId: activeDocId ?? undefined,
        docTitle: activeDocTitle,
        question: userMsg.content,
        history,
        attachedImageDataUrl: crop?.imageDataUrl,
        attachedOcrText: crop?.text || undefined,
        page: crop?.page ?? currentPage,
        totalPages,
        methodName: resolvedMethod.method?.name,
        methodInstruction: combinedMethod,
        reasoningEffort: thinkingEffort,
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: res.answer,
          reasoning: res.reasoning,
          ocrText: res.ocrText,
          model: res.model,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-err-${Date.now()}`,
          role: 'assistant',
          content: `请求失败：${err instanceof Error ? err.message : String(err)}\n\n提示：如尚未启动模型，可点击左下角「本机 Qwen3.5」一键启动，或点击右上角设置配置 API。`,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleGenerateOutline = async (alsoAppendToChat = false) => {
    const targetExcerpts = docExcerpts.length > 0 ? docExcerpts : excerpts;
    if (targetExcerpts.length === 0) {
      const msg = '请先在 PDF 上划词或框选至少一条摘录，再一键生成带页码回链的知识大纲导图。';
      setOutlineErr(msg);
      if (alsoAppendToChat) {
        setMessages((prev) => [...prev, { id: `a-${Date.now()}`, role: 'assistant', content: msg }]);
      }
      return;
    }
    setOutlineBusy(true);
    setOutlineErr(null);
    try {
      const res = await api.aiGenerateOutline(
        studySet.id,
        targetExcerpts.map((e) => e.id)
      );
      setOutlineNodes(res.nodes || []);
      if (alsoAppendToChat) {
        setMessages((prev) => [
          ...prev,
          {
            id: `u-mind-${Date.now()}`,
            role: 'user',
            content: '基于当前摘录生成结构化思维导图与回链大纲',
          },
          {
            id: `a-mind-${Date.now()}`,
            role: 'assistant',
            content: res.markdown || '已生成结构化知识导图（点击任意节点的页码徽章可直接跳回原文）：',
            outlineNodes: res.nodes || [],
          },
        ]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '生成思维导图失败';
      setOutlineErr(msg);
      if (alsoAppendToChat) {
        setMessages((prev) => [...prev, { id: `a-${Date.now()}`, role: 'assistant', content: msg }]);
      }
    } finally {
      setOutlineBusy(false);
    }
  };

  const handleGenerateCards = async () => {
    const targetExcerpts = docExcerpts.length > 0 ? docExcerpts : excerpts;
    if (targetExcerpts.length === 0) {
      setCardsMsg('当前还没有摘录，先在左侧 PDF 划词或框选后再一键制卡。');
      return;
    }
    setCardsBusy(true);
    setCardsMsg(null);
    try {
      const res = await api.aiGenerateFlashcards(
        studySet.id,
        targetExcerpts.map((e) => e.id),
        5
      );
      onCardsGenerated?.(res.cards || []);
      setCardsMsg(`已生成 ${res.cards?.length ?? 0} 张带原文回链的复习闪卡，已加入 FSRS 复习队列。`);
    } catch (err) {
      setCardsMsg(err instanceof Error ? err.message : '生成闪卡失败');
    } finally {
      setCardsBusy(false);
    }
  };

  const attachLatestCrop = () => {
    const latestCrop = [...docExcerpts, ...excerpts].find((e) => e.cropUrl);
    if (!latestCrop?.cropUrl) return;
    setAttachedCrop({
      imageDataUrl: latestCrop.cropUrl,
      text: latestCrop.text || '',
      page: latestCrop.anchor.page,
      nonce: Date.now(),
    });
    if (!input.trim()) setInput('提取图片信息，并解释。');
  };

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore
    }
  };

  const handleExportNotesMd = async (download: boolean) => {
    const targetExcerpts = docExcerpts.length > 0 ? docExcerpts : excerpts;
    const md = exportNotesToMarkdown({
      title: activeDocTitle || studySet.name,
      docs: studySet.docs,
      excerpts: targetExcerpts,
      outlineNodes,
    });
    if (download) {
      downloadMarkdownFile(`${activeDocTitle || studySet.name}-笔记`, md);
    } else {
      await copyMarkdownText(md);
      setMdCopiedKey('notes');
      window.setTimeout(() => setMdCopiedKey(null), 1600);
    }
  };

  const handleExportOutlineMd = async (download: boolean) => {
    const md = exportOutlineToMarkdown(activeDocTitle || studySet.name, outlineNodes, excerpts);
    if (download) {
      downloadMarkdownFile(`${activeDocTitle || studySet.name}-导图`, md);
    } else {
      await copyMarkdownText(md);
      setMdCopiedKey('outline');
      window.setTimeout(() => setMdCopiedKey(null), 1600);
    }
  };

  const handleDropIntoNotes = (e: DragEvent<HTMLDivElement>) => {
    if (!onCreateExcerpt || !activeDocId) return;
    const html = e.dataTransfer.getData('text/html');
    const plain = e.dataTransfer.getData('text/plain');
    if (!html && !plain) return;
    e.preventDefault();
    e.stopPropagation();
    setNotesDropOver(false);
    const md = htmlToMarkdown(html, plain);
    if (!md) return;
    void onCreateExcerpt({
      anchor: {
        docId: activeDocId,
        docTitle: activeDocTitle,
        page: currentPage || 1,
      },
      kind: 'text',
      text: md,
      color: '#A28AE5',
      tags: ['AI回答'],
    });
  };

  const surfaceBg = isDark ? 'bg-[#1f1f23] text-[#ececf0]' : 'bg-[#f8f8fa] text-[#1c1c1e]';
  const borderCol = isDark ? 'border-white/[0.07]' : 'border-black/[0.07]';
  const mutedText = isDark ? 'text-[#8e8e93]' : 'text-[#7a7a80]';
  const cardSurface = isDark
    ? 'bg-[#28282d] border-white/[0.07]'
    : 'bg-white border-black/[0.07] shadow-[0_2px_10px_rgba(0,0,0,0.03)]';

  const headerTitle: Record<RightStudioTab, string> = {
    chat: 'PDF 问答',
    browser: 'Gemini · NotebookLM',
    mdnote: 'Markdown 笔记',
    notes: `摘录与批注 (${docExcerpts.length})`,
    outline: `脑图 (${docExcerpts.length})`,
    cards: '闪卡与研学',
  };

  return (
    <aside
      className={`flex h-full w-full flex-col border-l ${surfaceBg} ${borderCol}`}
      aria-label="右侧研学工作室"
    >
      {/* Studio Header — Clean UPDF Desktop style */}
      <div className={`flex h-[44px] shrink-0 items-center justify-between border-b px-4 ${borderCol}`}>
        <div className="flex items-center gap-2">
          <span className="text-[13.5px] font-semibold tracking-tight">
            {headerTitle[activeTab]}
          </span>
        </div>
        <div className="flex items-center gap-1">
          {activeTab === 'chat' && messages.length > 0 && (
            <button
              type="button"
              onClick={() => setMessages([])}
              aria-label="清空对话"
              className={`flex h-7 w-7 items-center justify-center rounded-[7px] transition-colors ${
                isDark ? 'text-[#8e8e93] hover:bg-white/[0.08] hover:text-white' : 'text-[#6e6e73] hover:bg-black/[0.06]'
              }`}
            >
              <RotateCcw size={14} strokeWidth={1.7} />
            </button>
          )}
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="AI 与本机模型设置"
              className={`flex h-7 w-7 items-center justify-center rounded-[7px] transition-colors ${
                isDark ? 'text-[#8e8e93] hover:bg-white/[0.08] hover:text-white' : 'text-[#6e6e73] hover:bg-black/[0.06]'
              }`}
            >
              <Settings2 size={14} strokeWidth={1.7} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="收起右侧面板"
            className={`flex h-7 w-7 items-center justify-center rounded-[7px] transition-colors ${
              isDark ? 'text-[#8e8e93] hover:bg-white/[0.08] hover:text-white' : 'text-[#6e6e73] hover:bg-black/[0.06]'
            }`}
          >
            <X size={14} strokeWidth={1.8} />
          </button>
        </div>
      </div>

      {/* ================= TAB 1: PDF 问答 (Exact UPDF AI Studio!) ================= */}
      {activeTab === 'chat' && (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Compact Companion Method + Reading Progress + NotebookLM Round-Trip Bar */}
          <div
            className={`shrink-0 border-b px-3.5 py-2.5 ${borderCol} ${
              isDark ? 'bg-white/[0.02]' : 'bg-[#fafafe]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setMethodDrawerTab('methods');
                  setMethodDrawerOpen(true);
                }}
                className="flex min-w-0 items-center gap-1.5 text-left"
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    resolvedMethod.method ? 'bg-[#6d5dfc]' : isDark ? 'bg-white/25' : 'bg-black/25'
                  }`}
                />
                <span className="truncate text-[11.5px] font-medium">
                  {resolvedMethod.method ? resolvedMethod.method.name : '未启用伴读方法'}
                </span>
                <span className={`shrink-0 text-[10.5px] tabular-nums ${mutedText}`}>
                  · {progressLabel}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMethodDrawerTab('methods');
                  setMethodDrawerOpen(true);
                }}
                className={`shrink-0 rounded-[6px] px-1.5 py-0.5 text-[10.5px] font-medium ${
                  isDark
                    ? 'bg-white/[0.07] text-[#c7bfff] hover:bg-white/[0.12]'
                    : 'bg-[#6d5dfc]/10 text-[#5344df] hover:bg-[#6d5dfc]/16'
                }`}
              >
                导入/切换
              </button>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <div className="inline-flex items-center overflow-hidden rounded-[7px] bg-[#6d5dfc]">
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => {
                    const q = buildProgressQuizPrompt({
                      docTitle: activeDocTitle,
                      currentPage,
                      totalPages,
                      method: resolvedMethod.method,
                      excerpts: docExcerpts.length > 0 ? docExcerpts : excerpts,
                      quizCount,
                    });
                    void sendPrompt(q);
                  }}
                  className="inline-flex h-[26px] items-center gap-1 px-2.5 text-[11px] font-medium text-white transition-colors hover:bg-[#5f4ef5] disabled:opacity-45"
                >
                  <Sparkles size={11} />
                  <span>按进度出 {quizCount} 题</span>
                </button>
                <button
                  type="button"
                  onClick={() => setQuizCount((c) => (c === 5 ? 8 : c === 8 ? 12 : c === 12 ? 15 : 5))}
                  data-tip="点击切换题量：5 / 8 / 12 / 15"
                  className="h-[26px] border-l border-white/20 px-1.5 text-[10px] font-medium text-white/90 hover:bg-[#5f4ef5]"
                >
                  ▾
                </button>
              </div>

              <button
                type="button"
                onClick={() => void copyNotebookLmPacket()}
                className={`inline-flex h-[26px] items-center gap-1 rounded-[7px] border px-2 text-[11px] font-medium transition-colors ${
                  isDark
                    ? 'border-white/[0.12] bg-white/[0.04] text-[#d6d6de] hover:bg-white/[0.09]'
                    : 'border-black/[0.08] bg-white text-[#33333c] hover:bg-black/[0.04]'
                }`}
              >
                {lmCopied ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
                <span>{lmCopied ? '已复制题包' : '复制给 NotebookLM'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMethodDrawerTab('notebooklm');
                  setMethodDrawerOpen(true);
                }}
                className={`inline-flex h-[26px] items-center gap-1 rounded-[7px] border px-2 text-[11px] font-medium transition-colors ${
                  isDark
                    ? 'border-[#5FB236]/35 bg-[#5FB236]/12 text-[#9be077] hover:bg-[#5FB236]/20'
                    : 'border-[#5FB236]/30 bg-[#f1fae9] text-[#3a7c1c] hover:bg-[#e5f5d7]'
                }`}
              >
                <NotebookPen size={11} />
                <span>粘回 NotebookLM</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMethodDrawerTab('memory');
                  setMethodDrawerOpen(true);
                }}
                className={`inline-flex h-[26px] items-center gap-1 rounded-[7px] border px-2 text-[11px] font-medium transition-colors ${
                  isDark
                    ? 'border-amber-400/30 bg-amber-500/12 text-amber-300 hover:bg-amber-500/20'
                    : 'border-amber-500/28 bg-amber-50 text-amber-700 hover:bg-amber-100/80'
                }`}
              >
                <Download size={11} />
                <span>记忆/导出{memory.concepts.length > 0 ? ` (${memory.concepts.length})` : ''}</span>
              </button>
            </div>

            {/* Thinking Effort Selector (DeepSeek reasoning_effort: none / low / high / max) */}
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className={`text-[10.5px] ${mutedText}`}>思考程度</span>
              <div
                className={`inline-flex rounded-[7px] p-0.5 ${
                  isDark ? 'bg-white/[0.06]' : 'bg-black/[0.05]'
                }`}
              >
                {THINKING_EFFORT_OPTIONS.map((opt) => {
                  const active = thinkingEffort === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-tip={opt.desc}
                      onClick={() => changeThinkingEffort(opt.id)}
                      className={`rounded-[5px] px-2 py-[2px] text-[10.5px] font-medium transition-colors ${
                        active
                          ? isDark
                            ? 'bg-[#2e2e36] text-white shadow-sm'
                            : 'bg-white text-[#1c1c22] shadow-sm'
                          : mutedText
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Chat Stream */}
          <div ref={scrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
            {messages.length === 0 ? (
              <div className="space-y-3.5">
                <div className={`text-[11px] font-medium tracking-wide ${mutedText}`}>
                  STUDY AI · 研学助手
                </div>

                {/* Visual Mindmap Preview Card (inspired by screenshot's clean top card) */}
                <div className={`overflow-hidden rounded-[14px] border p-3.5 ${cardSurface}`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="updf-ai-btn flex h-7 w-7 items-center justify-center rounded-[8px]">
                        <Network size={14} />
                      </span>
                      <div>
                        <div className="text-[13px] font-medium leading-tight">知识结构与回链大纲</div>
                        <div className={`text-[11px] ${mutedText}`}>
                          基于本篇 {docExcerpts.length} 条摘录自动梳理脉络
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={outlineBusy}
                      onClick={() => void handleGenerateOutline(true)}
                      className={`inline-flex items-center gap-1 rounded-[8px] px-2.5 py-1.5 text-[11.5px] font-medium transition-colors ${
                        isDark
                          ? 'bg-white/[0.08] text-[#ececf0] hover:bg-white/[0.14]'
                          : 'bg-black/[0.05] text-[#1c1c1e] hover:bg-black/[0.1]'
                      }`}
                    >
                      {outlineBusy ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                      生成思维导图
                    </button>
                    <button
                      type="button"
                      onClick={() => void sendPrompt('请总结当前文档已有摘录的核心论点与论证结构。')}
                      className={`inline-flex items-center gap-1 rounded-[8px] px-2.5 py-1.5 text-[11.5px] font-medium transition-colors ${
                        isDark
                          ? 'bg-white/[0.06] text-[#c7c7cc] hover:bg-white/[0.12]'
                          : 'bg-black/[0.04] text-[#48484a] hover:bg-black/[0.08]'
                      }`}
                    >
                      <FileText size={12} />
                      总结全文要点
                    </button>
                  </div>
                </div>

                {/* Gentle tip on scanning crop -> Ask AI */}
                <div
                  className={`rounded-[12px] border border-dashed px-3.5 py-3 text-[12px] leading-relaxed ${
                    isDark ? 'border-white/[0.1] text-[#98989d]' : 'border-black/[0.1] text-[#6e6e73]'
                  }`}
                >
                  使用顶部工具栏的 <strong className={isDark ? 'text-[#e5e5ea]' : 'text-[#1c1c1e]'}>框选截图</strong> 工具框选图表或扫描段落，点击「问 AI」即可把图片发到这里并自动调用本地 RapidOCR 提取解释。
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <div key={m.id} className={m.role === 'user' ? 'flex flex-col items-end gap-2' : 'space-y-2'}>
                  {m.imageDataUrl && (
                    <div
                      className={`max-w-[140px] overflow-hidden rounded-[10px] border p-1 ${
                        isDark ? 'border-white/10 bg-[#2a2a30]' : 'border-black/10 bg-white shadow-sm'
                      }`}
                    >
                      <img
                        src={m.imageDataUrl}
                        alt="PDF 选区"
                        className="max-h-[120px] w-full rounded-[7px] object-contain"
                      />
                    </div>
                  )}

                  {m.role === 'user' ? (
                    <div
                      className={`max-w-[88%] rounded-[14px] rounded-tr-[4px] px-3.5 py-2 text-[13px] leading-relaxed ${
                        isDark ? 'bg-[#303038] text-[#f2f2f7]' : 'bg-[#e8e8ee] text-[#1c1c1e]'
                      }`}
                    >
                      {m.content}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className={`text-[11px] font-medium tracking-wide ${mutedText}`}>
                        STUDY AI{m.model ? ` · ${m.model}` : ''}
                      </div>
                      {m.reasoning && (() => {
                        const openReasoning = expandedReasoningIds.has(m.id);
                        return (
                          <div
                            className={`overflow-hidden rounded-[10px] border ${
                              isDark ? 'border-white/[0.08] bg-white/[0.03]' : 'border-black/[0.06] bg-[#f7f7fb]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => toggleReasoningExpand(m.id)}
                              className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-[11px] font-medium ${mutedText} hover:opacity-100`}
                            >
                              <span>思考过程（{m.reasoning.length} 字）</span>
                              <span className="text-[10px]">{openReasoning ? '收起' : '展开'}</span>
                            </button>
                            {openReasoning && (
                              <div
                                className={`max-h-[260px] overflow-y-auto border-t px-3 py-2 text-[11.5px] leading-relaxed whitespace-pre-wrap ${
                                  isDark ? 'border-white/[0.06] text-[#a8a8b4]' : 'border-black/[0.05] text-[#5c5c68]'
                                }`}
                              >
                                {m.reasoning}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                      <div className={`rounded-[14px] border px-3.5 py-3 ${cardSurface}`}>
                        <CleanMarkdownText text={m.content} isDark={isDark} />
                      </div>

                      {m.outlineNodes && m.outlineNodes.length > 0 && (
                        <div className={`rounded-[14px] border p-3 ${cardSurface}`}>
                          <MiniOutlineTree
                            nodes={m.outlineNodes}
                            excerptById={excerptById}
                            isDark={isDark}
                            onJumpToAnchor={onJumpToAnchor}
                          />
                        </div>
                      )}

                      <div className="flex items-center gap-1.5 pl-0.5">
                        <button
                          type="button"
                          onClick={() => void copyText(m.id, m.content)}
                          aria-label="复制回答"
                          className={`inline-flex h-7 items-center gap-1 rounded-[7px] px-2 text-[11px] transition-colors ${
                            isDark
                              ? 'text-[#8e8e93] hover:bg-white/[0.08] hover:text-white'
                              : 'text-[#6e6e73] hover:bg-black/[0.05] hover:text-black'
                          }`}
                        >
                          {copiedId === m.id ? <Check size={12} /> : <Copy size={12} />}
                          {copiedId === m.id ? '已复制' : '复制'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void copyNotebookLmPacket(m.content)}
                          aria-label="精简打包给 NotebookLM"
                          className={`inline-flex h-7 items-center gap-1 rounded-[7px] px-2 text-[11px] transition-colors ${
                            isDark
                              ? 'text-[#8e8e93] hover:bg-white/[0.08] hover:text-[#9be077]'
                              : 'text-[#6e6e73] hover:bg-black/[0.05] hover:text-[#3a7c1c]'
                          }`}
                        >
                          <Sparkles size={11} />
                          转给 NotebookLM
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPrefillConceptNote(m.content.replace(/\s+/g, ' ').trim().slice(0, 140));
                            setMethodDrawerTab('memory');
                            setMethodDrawerOpen(true);
                          }}
                          aria-label="记入长期记忆"
                          className={`inline-flex h-7 items-center gap-1 rounded-[7px] px-2 text-[11px] transition-colors ${
                            isDark
                              ? 'text-[#8e8e93] hover:bg-white/[0.08] hover:text-amber-300'
                              : 'text-[#6e6e73] hover:bg-black/[0.05] hover:text-amber-700'
                          }`}
                        >
                          记入记忆
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}

            {sending && (
              <div className={`flex items-center gap-2 text-[12px] ${mutedText}`}>
                <Loader2 size={14} className="animate-spin text-[#7463ff]" />
                <span>AI 正在分析并思考…</span>
              </div>
            )}
          </div>

          {/* Bottom Dock: Quick Action Chips + UPDF Glowing Indigo-Violet Prompt Box */}
          <div className={`shrink-0 border-t px-3.5 pb-3.5 pt-2.5 ${borderCol}`}>
            {/* Quick Chips (Exact UPDF bottom chips: 总结 / 翻译 / 生成思维导图) */}
            <div className="no-scrollbar mb-2.5 flex items-center gap-1.5 overflow-x-auto">
              <button
                type="button"
                disabled={sending}
                onClick={() => void sendPrompt('请用结构化要点总结当前文档摘录的核心观点。')}
                className={`inline-flex shrink-0 items-center gap-1 rounded-[8px] border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  isDark
                    ? 'border-white/[0.08] bg-[#28282d] text-[#d1d1d6] hover:bg-[#323238] hover:text-white'
                    : 'border-black/[0.08] bg-white text-[#3a3a3c] hover:bg-black/[0.03]'
                }`}
              >
                <FileText size={12} strokeWidth={1.7} />
                总结
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={() =>
                  void sendPrompt('请将上述选区或最新摘录精准翻译为流畅自然的学术中文，并解释关键术语。')
                }
                className={`inline-flex shrink-0 items-center gap-1 rounded-[8px] border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  isDark
                    ? 'border-white/[0.08] bg-[#28282d] text-[#d1d1d6] hover:bg-[#323238] hover:text-white'
                    : 'border-black/[0.08] bg-white text-[#3a3a3c] hover:bg-black/[0.03]'
                }`}
              >
                <Languages size={12} strokeWidth={1.7} />
                翻译
              </button>
              <button
                type="button"
                disabled={outlineBusy}
                onClick={() => void handleGenerateOutline(true)}
                className={`inline-flex shrink-0 items-center gap-1 rounded-[8px] border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  isDark
                    ? 'border-white/[0.08] bg-[#28282d] text-[#d1d1d6] hover:bg-[#323238] hover:text-white'
                    : 'border-black/[0.08] bg-white text-[#3a3a3c] hover:bg-black/[0.03]'
                }`}
              >
                <Network size={12} strokeWidth={1.7} />
                生成思维导图
              </button>
            </div>

            {/* Attached Crop Preview Chip */}
            {attachedCrop && (
              <div
                className={`mb-2 flex items-center gap-2 rounded-[10px] border p-1.5 ${
                  isDark ? 'border-white/10 bg-[#26262b]' : 'border-black/10 bg-white'
                }`}
              >
                <img
                  src={attachedCrop.imageDataUrl}
                  alt="已附加截图"
                  className="h-9 w-9 rounded-[6px] object-cover"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[11.5px] font-medium">
                    PDF 第 {attachedCrop.page} 页选区截图
                  </div>
                  <div className={`truncate text-[10.5px] ${mutedText}`}>
                    {attachedCrop.text ? attachedCrop.text : '发送时将自动本地 OCR 识字'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAttachedCrop(null)}
                  className="rounded-full p-1 opacity-60 hover:opacity-100"
                >
                  <X size={13} />
                </button>
              </div>
            )}

            {/* Prompt Box (Signature UPDF indigo-violet glowing border) */}
            <div
              className={`rounded-[13px] px-3 pb-2.5 pt-2.5 transition-all ${
                isDark ? 'updf-ai-input-dark' : 'updf-ai-input-light'
              }`}
            >
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendPrompt();
                  }
                }}
                rows={2}
                placeholder="提问当前文档、解释术语或发送截图…"
                className={`w-full resize-none bg-transparent text-[13px] leading-relaxed outline-none ${
                  isDark
                    ? 'text-[#f2f2f7] placeholder:text-[#6e6e73]'
                    : 'text-[#1c1c1e] placeholder:text-[#98989d]'
                }`}
              />
              <div className="mt-1.5 flex items-center justify-between gap-2">
                {/* Local Qwen3.5 Status / One-Click Start Pill */}
                {localStatus?.running ? (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className={`inline-flex h-[28px] items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium ${
                      isDark
                        ? 'border-white/[0.1] bg-white/[0.05] text-[#c7c7cc] hover:bg-white/[0.1]'
                        : 'border-black/[0.08] bg-black/[0.03] text-[#3a3a3c] hover:bg-black/[0.06]'
                    }`}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    <span>Qwen3.5 本地</span>
                  </button>
                ) : localStatus?.available ? (
                  <button
                    type="button"
                    disabled={startingLocal}
                    onClick={() => void handleStartLocalQwen()}
                    className={`inline-flex h-[28px] items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-colors ${
                      isDark
                        ? 'border-[#7463ff]/40 bg-[#7463ff]/12 text-[#b9b0ff] hover:bg-[#7463ff]/20'
                        : 'border-[#6d5dfc]/30 bg-[#6d5dfc]/10 text-[#5b4ce8] hover:bg-[#6d5dfc]/15'
                    }`}
                  >
                    {startingLocal ? (
                      <Loader2 size={11} className="animate-spin" />
                    ) : (
                      <Play size={10} fill="currentColor" />
                    )}
                    <span>{startingLocal ? '启动千问中…' : '启动本机 Qwen3.5'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className={`inline-flex h-[28px] items-center gap-1 rounded-full border px-2.5 text-[11px] ${
                      isDark
                        ? 'border-white/[0.1] text-[#8e8e93] hover:text-white'
                        : 'border-black/[0.08] text-[#6e6e73] hover:text-black'
                    }`}
                  >
                    <Cpu size={11} />
                    <span>配置模型</span>
                  </button>
                )}

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={attachLatestCrop}
                    aria-label="附加最近一次框选截图"
                    className={`flex h-[30px] w-[30px] items-center justify-center rounded-[8px] transition-colors ${
                      isDark
                        ? 'text-[#98989d] hover:bg-white/[0.08] hover:text-white'
                        : 'text-[#6e6e73] hover:bg-black/[0.05] hover:text-black'
                    }`}
                  >
                    <ImagePlus size={15} strokeWidth={1.7} />
                  </button>
                  <button
                    type="button"
                    disabled={sending || (!input.trim() && !attachedCrop)}
                    onClick={() => void sendPrompt()}
                    aria-label="发送"
                    className="updf-ai-btn flex h-[30px] w-[42px] items-center justify-center rounded-[8px] transition-all disabled:opacity-40"
                  >
                    {sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 1B: 内嵌浏览器 (Gemini / NotebookLM，切页保活不重载) ================= */}
      {browserMounted && (
        <div className={activeTab === 'browser' ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'}>
          <EmbeddedBrowserPane
            theme={theme}
            activeDocId={activeDocId}
            activeDocTitle={activeDocTitle}
            currentPage={currentPage}
            excerpts={excerpts}
            onCreateExcerpt={onCreateExcerpt}
          />
        </div>
      )}

      {/* ================= TAB 2: 摘录与批注 (支持直接拖入 AI 回答 + 一键转 Markdown) ================= */}
      {activeTab === 'notes' && (
        <div
          className={`relative flex min-h-0 flex-1 flex-col overflow-hidden ${
            notesDropOver ? 'ring-2 ring-inset ring-[#7463ff]' : ''
          }`}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('text/plain') || e.dataTransfer.types.includes('text/html')) {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
              if (!notesDropOver) setNotesDropOver(true);
            }
          }}
          onDragLeave={() => setNotesDropOver(false)}
          onDrop={handleDropIntoNotes}
        >
          <div className={`flex shrink-0 items-center justify-between gap-2 border-b px-3.5 py-2 ${borderCol}`}>
            <span className={`text-[11px] ${mutedText}`}>支持直接拖入外部回答</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={docExcerpts.length === 0 && excerpts.length === 0}
                onClick={() => void handleExportNotesMd(false)}
                className={`inline-flex h-[26px] items-center gap-1 rounded-[7px] px-2 text-[11px] font-medium transition-colors disabled:opacity-35 ${
                  isDark
                    ? 'bg-white/[0.07] text-[#e5e5ea] hover:bg-white/[0.13]'
                    : 'bg-black/[0.06] text-[#1c1c1e] hover:bg-black/[0.1]'
                }`}
              >
                {mdCopiedKey === 'notes' ? <Check size={11.5} className="text-emerald-400" /> : <Copy size={11.5} />}
                <span>{mdCopiedKey === 'notes' ? '已复制 MD' : '复制 MD'}</span>
              </button>
              <button
                type="button"
                disabled={docExcerpts.length === 0 && excerpts.length === 0}
                onClick={() => void handleExportNotesMd(true)}
                className="updf-ai-btn inline-flex h-[26px] items-center gap-1 rounded-[7px] px-2 text-[11px] font-medium disabled:opacity-35"
              >
                <Download size={11.5} />
                <span>导出 .md</span>
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-hidden">
            <ReadestHighlightsPane
              studySet={studySet}
              activeDocId={activeDocId}
              theme={theme}
              excerpts={excerpts}
              selectedExcerptId={selectedExcerptId}
              onJumpToAnchor={onJumpToAnchor}
              onUpdateExcerpt={onUpdateExcerpt}
              onDeleteExcerpt={onDeleteExcerpt}
              onOcrExcerpt={onOcrExcerpt}
              onMakeCardFromExcerpt={onMakeCardFromExcerpt}
              onQuickTitleCard={onQuickTitleCard ? (ex) => onQuickTitleCard(ex) : undefined}
              annotationStyle={annotationStyle}
              onChangeAnnotationStyle={onChangeAnnotationStyle}
            />
          </div>

          {notesDropOver && (
            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-[#7463ff]/15 backdrop-blur-[2px]">
              <div className="rounded-[12px] bg-[#1f1f23]/95 px-4 py-2.5 text-[12.5px] font-medium text-white shadow-xl">
                松手即可转为 Markdown 存入第 {currentPage} 页笔记
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================= TAB 2B: 随手 Markdown 笔记 (绑定文档/学习集 + 与脑图双向互转) ================= */}
      {activeTab === 'mdnote' && (
        <MarkdownNotesPane
          studySet={studySet}
          activeDocId={activeDocId}
          activeDocTitle={activeDocTitle}
          currentPage={currentPage}
          theme={theme}
          excerpts={excerpts}
          incomingNoteSignal={incomingNoteSignal}
          onClearIncomingSignal={() => setIncomingNoteSignal(null)}
          onJumpToAnchor={onJumpToAnchor}
          onImportMindmapNodes={onImportMindmapNodes ?? (async () => 0)}
          onSwitchToMindmap={() => onSwitchTab?.('outline')}
        />
      )}

      {/* ================= TAB 3: 实时同步脑图画布 (学习集 / 单文档双层级 + 分屏横向脑图!) ================= */}
      {activeTab === 'outline' && (
        <MindmapStudio
          studySetName={studySet.name}
          studySets={studySets}
          activeStudySetId={studySet.id}
          onSelectStudySet={onSelectStudySet}
          docTitle={activeDocTitle}
          activeDocId={activeDocId}
          docs={studySet.docs}
          theme={theme}
          excerpts={excerpts}
          selectedExcerptId={selectedExcerptId}
          mode="side"
          expandedWide={mindmapWide}
          onToggleWide={onToggleMindmapWide}
          activeParentId={activeParentId}
          onSetActiveParent={onSetActiveParent}
          onJumpToAnchor={onJumpToAnchor}
          onUpdateExcerpt={onUpdateExcerpt}
          onDeleteExcerpt={onDeleteExcerpt}
          onQuickTitleCard={
            onQuickTitleCard
              ? (ex, kids) => onQuickTitleCard(ex, kids)
              : async (ex) => onMakeCardFromExcerpt(ex)
          }
          onSendToMarkdownNote={({ scope, markdown }) => {
            setIncomingNoteSignal({ scope, markdown, nonce: Date.now() });
            onSwitchTab?.('mdnote');
          }}
          recallMode={recallMode}
          onToggleRecallMode={onToggleRecallMode}
          recallConfig={recallConfig}
          onChangeRecallConfig={onChangeRecallConfig}
          revealedCardIds={revealedCardIds}
          revealedBranchIds={revealedBranchIds}
          onToggleRevealCard={onToggleRevealCard}
          onToggleRevealBranch={onToggleRevealBranch}
          onResetAllRecall={onResetAllRecall}
          onOpenRecallHint={onOpenRecallHint}
          onOpenFeynman={onOpenFeynman}
          onRateExcerptFsrs={onRateExcerptFsrs}
        />
      )}

      {/* ================= TAB 4: 闪卡快捷制卡 ================= */}
      {activeTab === 'cards' && (
        <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-4">
          <div className={`rounded-[14px] border p-3.5 ${cardSurface}`}>
            <div className="flex items-center gap-2 text-[13px] font-medium">
              <Layers size={15} className="text-[#7463ff]" />
              <span>一键批量生成 FSRS 闪卡</span>
            </div>
            <div className={`mt-1 text-[11.5px] leading-relaxed ${mutedText}`}>
              将本篇已保存的 {docExcerpts.length} 条摘录批量转化为问答/挖空闪卡，自动绑定原文回链并加入间隔复习。
            </div>
            <button
              type="button"
              disabled={cardsBusy}
              onClick={() => void handleGenerateCards()}
              className="updf-ai-btn mt-3 inline-flex h-[34px] w-full items-center justify-center gap-1.5 rounded-[10px] text-[12.5px] font-medium disabled:opacity-50"
            >
              {cardsBusy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
              {cardsBusy ? '正在生成闪卡…' : 'AI 批量生成 5 张闪卡'}
            </button>
            {cardsMsg && <div className={`mt-2.5 text-[11.5px] leading-relaxed ${mutedText}`}>{cardsMsg}</div>}
          </div>

          <div className={`rounded-[14px] border p-3.5 ${cardSurface}`}>
            <div className="mb-2 flex items-center gap-2 text-[12.5px] font-medium">
              <NotebookPen size={14} className="opacity-75" />
              <span>最近摘录快速制卡</span>
            </div>
            {docExcerpts.length === 0 ? (
              <div className={`py-4 text-center text-[11.5px] ${mutedText}`}>
                在左侧 PDF 划词或框选后即可单条制卡
              </div>
            ) : (
              <div className="space-y-2">
                {docExcerpts.slice(0, 6).map((ex) => (
                  <div
                    key={ex.id}
                    className={`flex items-start justify-between gap-2 rounded-[10px] p-2 ${
                      isDark ? 'bg-white/[0.04]' : 'bg-black/[0.03]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="line-clamp-2 text-[12px] leading-snug">
                        {ex.text || '（图片摘录）'}
                      </div>
                      <button
                        type="button"
                        onClick={() => onJumpToAnchor(ex.anchor, ex.id)}
                        className={`mt-1 inline-flex items-center gap-1 text-[10.5px] ${mutedText} hover:underline`}
                      >
                        <BookOpen size={10} />
                        P.{ex.anchor.page}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => onMakeCardFromExcerpt(ex)}
                      className={`shrink-0 rounded-[7px] px-2 py-1 text-[11px] font-medium ${
                        isDark
                          ? 'bg-white/10 text-white hover:bg-white/15'
                          : 'bg-black/[0.07] text-[#1c1c1e] hover:bg-black/[0.12]'
                      }`}
                    >
                      制卡
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      <ReadingMethodDrawer
        open={methodDrawerOpen}
        initialTab={methodDrawerTab}
        theme={theme}
        studySetId={studySet.id}
        studySetName={studySet.name}
        activeDocId={activeDocId}
        activeDocTitle={activeDocTitle}
        currentPage={currentPage}
        methods={methods}
        bindings={methodBindings}
        resolvedMethodId={resolvedMethod.method?.id ?? null}
        resolvedSource={resolvedMethod.source}
        memory={memory}
        allStudySets={studySets.length > 0 ? studySets : [studySet]}
        excerpts={excerpts}
        prefillConceptNote={prefillConceptNote}
        onClearPrefillConcept={() => setPrefillConceptNote(null)}
        onClose={() => setMethodDrawerOpen(false)}
        onChangeMethods={handleMethodsChange}
        onChangeBindings={handleBindingsChange}
        onChangeMemory={handleMemoryChange}
        onImportNotebookLmToNotes={handleImportNotebookLmToNotes}
        onImportNotebookLmToCards={handleImportNotebookLmToCards}
        onSendNotebookLmToChat={(text) => {
          onSwitchTab?.('chat');
          void sendPrompt(
            `以下是我在 NotebookLM 中获得的题目/讨论内容（当前进度 ${progressLabel}），请结合伴读方法帮我批改、指出盲点或进一步追问：\n\n${text}`
          );
        }}
      />
    </aside>
  );
}

function MiniOutlineTree({
  nodes,
  excerptById,
  isDark,
  onJumpToAnchor,
  depth = 0,
}: {
  nodes: AiOutlineNode[];
  excerptById: Map<string, Excerpt>;
  isDark: boolean;
  onJumpToAnchor: (anchor: BacklinkAnchor, excerptId?: string) => void;
  depth?: number;
}) {
  return (
    <ul className={depth > 0 ? 'mt-2 space-y-2 border-l border-white/10 pl-3' : 'space-y-2.5'}>
      {nodes.map((node, idx) => {
        const sources = (node.excerptIds || [])
          .map((id) => excerptById.get(id))
          .filter((e): e is Excerpt => Boolean(e));
        return (
          <li key={`${depth}-${idx}-${node.title}`}>
            <div className="flex items-start gap-1.5">
              <ChevronRight size={13} className="mt-0.5 shrink-0 text-[#7463ff]" />
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-medium leading-snug">{node.title}</div>
                {node.summary && (
                  <div
                    className={`mt-0.5 text-[11.5px] leading-relaxed ${
                      isDark ? 'text-[#98989d]' : 'text-[#6e6e73]'
                    }`}
                  >
                    {node.summary}
                  </div>
                )}
                {sources.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {sources.map((ex) => (
                      <button
                        key={ex.id}
                        type="button"
                        onClick={() => onJumpToAnchor(ex.anchor, ex.id)}
                        className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium tabular-nums transition-colors ${
                          isDark
                            ? 'bg-[#7463ff]/18 text-[#c2baff] hover:bg-[#7463ff]/30'
                            : 'bg-[#6d5dfc]/10 text-[#5b4ce8] hover:bg-[#6d5dfc]/20'
                        }`}
                      >
                        P.{ex.anchor.page}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            {node.children && node.children.length > 0 && (
              <MiniOutlineTree
                nodes={node.children}
                excerptById={excerptById}
                isDark={isDark}
                onJumpToAnchor={onJumpToAnchor}
                depth={depth + 1}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
