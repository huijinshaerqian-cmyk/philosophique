import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { marked } from 'marked';
import {
  ArrowLeftToLine,
  Bookmark,
  Check,
  Copy,
  Download,
  Eye,
  Loader2,
  Network,
  PenLine,
} from 'lucide-react';
import type {
  BacklinkAnchor,
  Excerpt,
  MarkdownNotesMap,
  MindmapDraftNode,
  StudySet,
  UiTheme,
} from '../../shared/types';
import { api } from '../api/client';
import {
  copyMarkdownText,
  downloadMarkdownFile,
  exportMindmapExcerptsToMarkdown,
  htmlToMarkdown,
  parseMarkdownToMindmapDrafts,
} from '../utils/markdownExport';

export interface MarkdownNotesPaneProps {
  studySet: StudySet;
  activeDocId: string | null;
  activeDocTitle: string;
  currentPage: number;
  theme: UiTheme;
  excerpts: Excerpt[];
  /** Optional external request to switch scope & pull/write content (e.g. triggered from Mindmap -> Markdown) */
  incomingNoteSignal?: {
    scope: 'set' | 'doc';
    markdown: string;
    nonce: number;
  } | null;
  onClearIncomingSignal?: () => void;
  onJumpToAnchor: (anchor: BacklinkAnchor, excerptId?: string) => void;
  onImportMindmapNodes: (payload: {
    nodes: MindmapDraftNode[];
    replaceDocId?: string | null;
    replaceAllInSet?: boolean;
  }) => Promise<number>;
  onSwitchToMindmap?: () => void;
}

export default function MarkdownNotesPane({
  studySet,
  activeDocId,
  activeDocTitle,
  currentPage,
  theme,
  excerpts,
  incomingNoteSignal,
  onClearIncomingSignal,
  onJumpToAnchor,
  onImportMindmapNodes,
  onSwitchToMindmap,
}: MarkdownNotesPaneProps) {
  const isDark = theme === 'dark';
  const [scope, setScope] = useState<'set' | 'doc'>(activeDocId ? 'doc' : 'set');
  const [viewMode, setViewMode] = useState<'edit' | 'preview'>('edit');
  const [notesMap, setNotesMap] = useState<MarkdownNotesMap>({});
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [converting, setConverting] = useState(false);
  const [convertMenuOpen, setConvertMenuOpen] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [dropOver, setDropOver] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef<{ setId: string; scopeKey: string; content: string } | null>(null);
  const handledSignalRef = useRef<number>(0);

  const effectiveScope: 'set' | 'doc' = scope === 'doc' && activeDocId ? 'doc' : 'set';
  const scopeKey = effectiveScope === 'doc' && activeDocId ? activeDocId : 'set';
  const scopeTitle = effectiveScope === 'doc' ? activeDocTitle : studySet.name;

  const flushSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = dirtyRef.current;
    if (!pending) return;
    dirtyRef.current = null;
    setSaveState('saving');
    try {
      const saved = await api.saveMarkdownNote(pending.setId, pending.scopeKey, pending.content);
      setNotesMap((prev) => ({ ...prev, [saved.scopeKey]: saved }));
      setSaveState('saved');
    } catch {
      setSaveState('idle');
    }
  }, []);

  // Load all Markdown notes for current StudySet
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .listMarkdownNotes(studySet.id)
      .then((map) => {
        if (cancelled) return;
        setNotesMap(map || {});
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      void flushSave();
    };
  }, [studySet.id, flushSave]);

  // Sync editor draft whenever studySet / scopeKey / loaded notes change
  useEffect(() => {
    if (dirtyRef.current && dirtyRef.current.scopeKey !== scopeKey) {
      void flushSave();
    }
    const existing = notesMap[scopeKey]?.content ?? '';
    setDraft(existing);
    setSaveState('idle');
    setConvertMenuOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey, loading]);

  const scheduleSave = useCallback(
    (nextContent: string, targetScopeKey = scopeKey) => {
      setDraft(nextContent);
      setNotesMap((prev) => ({
        ...prev,
        [targetScopeKey]: {
          scopeKey: targetScopeKey,
          content: nextContent,
          updatedAt: Date.now(),
        },
      }));
      dirtyRef.current = { setId: studySet.id, scopeKey: targetScopeKey, content: nextContent };
      setSaveState('saving');
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        void flushSave();
      }, 500);
    },
    [scopeKey, studySet.id, flushSave]
  );

  const flashBanner = useCallback((msg: string) => {
    setStatusBanner(msg);
    window.setTimeout(() => {
      setStatusBanner((cur) => (cur === msg ? null : cur));
    }, 2800);
  }, []);

  // Handle incoming "Mindmap -> Markdown Note" trigger (wait until notes finish loading)
  useEffect(() => {
    if (loading || !incomingNoteSignal || incomingNoteSignal.nonce === handledSignalRef.current) return;
    handledSignalRef.current = incomingNoteSignal.nonce;
    const targetScope: 'set' | 'doc' =
      incomingNoteSignal.scope === 'doc' && activeDocId ? 'doc' : 'set';
    const targetKey = targetScope === 'doc' && activeDocId ? activeDocId : 'set';
    setScope(targetScope);
    const currentText = (notesMap[targetKey]?.content ?? '').trim();
    const incomingText = incomingNoteSignal.markdown.trim();
    const nextText = currentText
      ? `${currentText}\n\n---\n\n${incomingText}\n`
      : `${incomingText}\n`;
    scheduleSave(nextText, targetKey);
    setViewMode('edit');
    flashBanner(currentText ? '已将脑图转为 Markdown 并追加到末尾' : '已将脑图一键转为 Markdown 笔记');
    onClearIncomingSignal?.();
  }, [loading, incomingNoteSignal, activeDocId, notesMap, scheduleSave, flashBanner, onClearIncomingSignal]);

  const scopeExcerpts = useMemo(
    () =>
      excerpts.filter(
        (e) => effectiveScope === 'set' || !activeDocId || e.anchor.docId === activeDocId
      ),
    [excerpts, effectiveScope, activeDocId]
  );

  // Pull current scope's Mindmap into Markdown note
  const handlePullFromMindmap = () => {
    if (scopeExcerpts.length === 0) {
      flashBanner('当前范围还没有脑图节点，先在正文划词或标注即可');
      return;
    }
    const md = exportMindmapExcerptsToMarkdown(scopeTitle, scopeExcerpts).trim();
    const existing = draft.trim();
    if (!existing) {
      scheduleSave(`${md}\n`);
      flashBanner(`已从脑图转换 ${scopeExcerpts.length} 个节点到笔记`);
      return;
    }
    const replace = window.confirm(
      '当前笔记已有内容：\n点击「确定」用最新脑图覆盖；\n点击「取消」追加到笔记末尾。'
    );
    const next = replace ? `${md}\n` : `${existing}\n\n---\n\n${md}\n`;
    scheduleSave(next);
    flashBanner(replace ? '已用最新脑图覆盖 Markdown 笔记' : '已将脑图追加到 Markdown 笔记末尾');
  };

  // Convert current Markdown note -> Mindmap nodes
  const handleConvertToMindmap = async (mode: 'append' | 'replace') => {
    setConvertMenuOpen(false);
    const content = draft.trim();
    if (!content) {
      flashBanner('请先写一些 Markdown 内容（# 标题、- 列表均可）');
      return;
    }
    const fallbackDoc = studySet.docs[0];
    const targetDocId = activeDocId || fallbackDoc?.id || '';
    const targetDocTitle =
      activeDocTitle || fallbackDoc?.title || fallbackDoc?.filename || studySet.name;
    if (!targetDocId) {
      flashBanner('当前学习集还没有文档，无法挂载脑图节点');
      return;
    }
    const nodes = parseMarkdownToMindmapDrafts(content, {
      docId: targetDocId,
      docTitle: targetDocTitle,
      defaultPage: currentPage || 1,
    });
    if (nodes.length === 0) {
      flashBanner('没有解析到有效的标题或列表内容');
      return;
    }
    if (mode === 'replace') {
      const ok = window.confirm(
        effectiveScope === 'doc'
          ? `确定用这份 Markdown 替换当前文档的脑图节点（将生成 ${nodes.length} 张卡片）？`
          : `确定用这份 Markdown 替换整个学习集的脑图节点（将生成 ${nodes.length} 张卡片）？`
      );
      if (!ok) return;
    }
    setConverting(true);
    try {
      await flushSave();
      const count = await onImportMindmapNodes({
        nodes,
        replaceDocId: mode === 'replace' && effectiveScope === 'doc' ? targetDocId : null,
        replaceAllInSet: mode === 'replace' && effectiveScope === 'set',
      });
      if (count > 0) {
        flashBanner(`已生成 ${count} 张脑图卡片`);
        onSwitchToMindmap?.();
      }
    } finally {
      setConverting(false);
    }
  };

  const insertAtCursor = (snippet: string) => {
    const el = textareaRef.current;
    if (!el || viewMode !== 'edit') {
      scheduleSave(draft ? `${draft}${snippet}` : snippet);
      return;
    }
    const start = el.selectionStart ?? draft.length;
    const end = el.selectionEnd ?? draft.length;
    const next = draft.slice(0, start) + snippet + draft.slice(end);
    scheduleSave(next);
    window.requestAnimationFrame(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handleEditorKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      if (e.shiftKey) {
        const lineStart = draft.lastIndexOf('\n', start - 1) + 1;
        if (draft.slice(lineStart, lineStart + 2) === '  ') {
          const next = draft.slice(0, lineStart) + draft.slice(lineStart + 2);
          scheduleSave(next);
          window.requestAnimationFrame(() => {
            el.setSelectionRange(Math.max(lineStart, start - 2), Math.max(lineStart, end - 2));
          });
        }
      } else {
        insertAtCursor('  ');
      }
    }
  };

  // Drag AI answers (Gemini / NotebookLM) directly into Markdown note
  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    const html = e.dataTransfer.getData('text/html');
    const plain = e.dataTransfer.getData('text/plain');
    if (!html && !plain) return;
    e.preventDefault();
    e.stopPropagation();
    setDropOver(false);
    const md = htmlToMarkdown(html, plain);
    if (!md) return;
    const prefix = draft.trim() ? '\n\n' : '';
    const pageTag = currentPage ? ` [[P.${currentPage}]]` : '';
    scheduleSave(`${draft}${prefix}${md}${pageTag}\n`);
    flashBanner('已将拖入内容转为 Markdown 笔记');
  };

  // Render preview HTML with clickable [[P.xx]] / (P.xx) jump chips
  const previewHtml = useMemo(() => {
    if (viewMode !== 'preview') return '';
    const raw = marked.parse(draft || '*暂无内容，点击「编辑」开始记录…*', {
      gfm: true,
      breaks: true,
    }) as string;
    return raw.replace(
      /(?:\[\[\s*P\.?\s*(\d+)\s*\]\]|\[\s*P\.?\s*(\d+)\s*\]|\*\(\s*P\.?\s*(\d+)\s*\)\*|\(\s*P\.?\s*(\d+)\s*\))/gi,
      (_m, g1, g2, g3, g4) => {
        const p = g1 || g2 || g3 || g4;
        return `<button type="button" data-jump-page="${p}" class="inline-flex items-center rounded px-1.5 py-0.5 mx-0.5 text-[11px] font-medium tabular-nums bg-[#7463ff]/15 text-[#7463ff] hover:bg-[#7463ff]/25 cursor-pointer">P.${p}</button>`;
      }
    );
  }, [draft, viewMode]);

  const handlePreviewClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-jump-page]');
    if (!target) return;
    const pageNum = Number(target.dataset.jumpPage);
    const fallbackDocId = activeDocId || studySet.docs[0]?.id;
    if (!Number.isFinite(pageNum) || pageNum < 1 || !fallbackDocId) return;
    onJumpToAnchor({
      docId: fallbackDocId,
      docTitle: activeDocTitle || studySet.name,
      page: pageNum,
    });
  };

  const borderCol = isDark ? 'border-white/[0.07]' : 'border-black/[0.07]';
  const mutedText = isDark ? 'text-[#8e8e93]' : 'text-[#7a7a80]';
  const btnGhost = isDark
    ? 'bg-white/[0.07] text-[#e5e5ea] hover:bg-white/[0.13]'
    : 'bg-black/[0.055] text-[#1c1c1e] hover:bg-black/[0.1]';

  return (
    <div
      className={`relative flex min-h-0 flex-1 flex-col overflow-hidden ${
        dropOver ? 'ring-2 ring-inset ring-[#7463ff]' : ''
      }`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('text/plain') || e.dataTransfer.types.includes('text/html')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          if (!dropOver) setDropOver(true);
        }
      }}
      onDragLeave={() => setDropOver(false)}
      onDrop={handleDrop}
    >
      {/* Row 1: Binding Scope (学习集 / 单文档) + Edit/Preview + Save Indicator */}
      <div className={`flex shrink-0 items-center justify-between gap-2 border-b px-3.5 py-2 ${borderCol}`}>
        <div className="flex min-w-0 items-center gap-2">
          <div
            className={`inline-flex h-[26px] shrink-0 items-center rounded-[7px] p-0.5 text-[11px] font-medium ${
              isDark ? 'bg-white/[0.06]' : 'bg-black/[0.05]'
            }`}
          >
            <button
              type="button"
              onClick={() => setScope('set')}
              className={`h-[22px] rounded-[5px] px-2 transition-colors ${
                effectiveScope === 'set' ? 'updf-ai-btn' : mutedText
              }`}
            >
              学习集
            </button>
            <button
              type="button"
              disabled={!activeDocId}
              onClick={() => setScope('doc')}
              className={`h-[22px] rounded-[5px] px-2 transition-colors disabled:opacity-35 ${
                effectiveScope === 'doc' ? 'updf-ai-btn' : mutedText
              }`}
            >
              单文档
            </button>
          </div>
          <span className={`truncate text-[11px] ${mutedText}`} title={scopeTitle}>
            {scopeTitle}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {saveState === 'saving' && (
            <span className={`text-[10.5px] ${mutedText}`}>保存中…</span>
          )}
          {saveState === 'saved' && (
            <span className="text-[10.5px] text-emerald-500">已保存</span>
          )}
          <div
            className={`inline-flex h-[26px] items-center rounded-[7px] p-0.5 text-[11px] font-medium ${
              isDark ? 'bg-white/[0.06]' : 'bg-black/[0.05]'
            }`}
          >
            <button
              type="button"
              onClick={() => setViewMode('edit')}
              className={`inline-flex h-[22px] items-center gap-1 rounded-[5px] px-2 transition-colors ${
                viewMode === 'edit'
                  ? isDark
                    ? 'bg-white/[0.14] text-white'
                    : 'bg-white text-[#1c1c1e] shadow-xs'
                  : mutedText
              }`}
            >
              <PenLine size={11} />
              <span>编辑</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('preview')}
              className={`inline-flex h-[22px] items-center gap-1 rounded-[5px] px-2 transition-colors ${
                viewMode === 'preview'
                  ? isDark
                    ? 'bg-white/[0.14] text-white'
                    : 'bg-white text-[#1c1c1e] shadow-xs'
                  : mutedText
              }`}
            >
              <Eye size={11} />
              <span>预览</span>
            </button>
          </div>
        </div>
      </div>

      {/* Row 2: Bidirectional Mindmap <-> Markdown Controls + Page Anchor + Copy/Export */}
      <div className={`relative flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b px-3.5 py-1.5 ${borderCol}`}>
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => insertAtCursor(` [[P.${currentPage || 1}]]`)}
            data-tip="插入当前页码锚点"
            className={`inline-flex h-[25px] items-center gap-1 rounded-[6px] px-2 text-[11px] font-medium transition-colors ${btnGhost}`}
          >
            <Bookmark size={11} />
            <span>P.{currentPage || 1}</span>
          </button>

          <button
            type="button"
            onClick={handlePullFromMindmap}
            data-tip="把当前脑图转为 Markdown"
            className={`inline-flex h-[25px] items-center gap-1 rounded-[6px] px-2 text-[11px] font-medium transition-colors ${btnGhost}`}
          >
            <ArrowLeftToLine size={11} />
            <span>脑图转入</span>
          </button>

          <div className="relative">
            <button
              type="button"
              disabled={converting || !draft.trim()}
              onClick={() => setConvertMenuOpen((v) => !v)}
              className="updf-ai-btn inline-flex h-[25px] items-center gap-1 rounded-[6px] px-2.5 text-[11px] font-medium disabled:opacity-40"
            >
              {converting ? <Loader2 size={11} className="animate-spin" /> : <Network size={11} />}
              <span>{converting ? '转换中…' : '转为脑图'}</span>
            </button>

            {convertMenuOpen && (
              <div
                className={`absolute left-0 top-[30px] z-30 w-[184px] rounded-[10px] border p-1.5 shadow-xl ${
                  isDark
                    ? 'border-white/12 bg-[#26262c] text-[#ececf0]'
                    : 'border-black/10 bg-white text-[#1c1c1e]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => void handleConvertToMindmap('append')}
                  className={`flex w-full flex-col items-start rounded-[7px] px-2.5 py-1.5 text-left transition-colors ${
                    isDark ? 'hover:bg-white/[0.08]' : 'hover:bg-black/[0.05]'
                  }`}
                >
                  <span className="text-[11.5px] font-medium">追加到脑图</span>
                  <span className={`text-[10px] ${mutedText}`}>保留已有摘录并新增节点</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleConvertToMindmap('replace')}
                  className={`mt-0.5 flex w-full flex-col items-start rounded-[7px] px-2.5 py-1.5 text-left transition-colors ${
                    isDark ? 'hover:bg-white/[0.08]' : 'hover:bg-black/[0.05]'
                  }`}
                >
                  <span className="text-[11.5px] font-medium">同步覆盖当前脑图</span>
                  <span className={`text-[10px] ${mutedText}`}>
                    以这份 Markdown 重建{effectiveScope === 'doc' ? '本文档' : '本学习集'}脑图
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!draft.trim()}
            data-tip={copied ? '已复制' : '复制 Markdown'}
            onClick={() => {
              void copyMarkdownText(draft).then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1500);
              });
            }}
            className={`flex h-[25px] w-[25px] items-center justify-center rounded-[6px] transition-colors disabled:opacity-35 ${btnGhost}`}
          >
            {copied ? <Check size={11.5} className="text-emerald-400" /> : <Copy size={11.5} />}
          </button>
          <button
            type="button"
            disabled={!draft.trim()}
            data-tip="导出 .md 文件"
            onClick={() => downloadMarkdownFile(`${scopeTitle}-笔记`, draft)}
            className={`flex h-[25px] w-[25px] items-center justify-center rounded-[6px] transition-colors disabled:opacity-35 ${btnGhost}`}
          >
            <Download size={11.5} />
          </button>
        </div>
      </div>

      {statusBanner && (
        <div
          className={`shrink-0 border-b px-3.5 py-1.5 text-[11px] font-medium ${
            isDark
              ? 'border-[#7463ff]/25 bg-[#7463ff]/12 text-[#c8c0ff]'
              : 'border-[#6d5dfc]/20 bg-[#6d5dfc]/8 text-[#5b4ce8]'
          }`}
        >
          {statusBanner}
        </div>
      )}

      {/* Main Editor / Preview Area */}
      <div
        className="min-h-0 flex-1 overflow-hidden"
        onClick={() => {
          if (convertMenuOpen) setConvertMenuOpen(false);
        }}
      >
        {loading ? (
          <div className={`flex h-full items-center justify-center text-[12px] ${mutedText}`}>
            正在加载笔记…
          </div>
        ) : viewMode === 'edit' ? (
          <textarea
            ref={textareaRef}
            value={draft}
            onChange={(e) => scheduleSave(e.target.value)}
            onBlur={() => void flushSave()}
            onKeyDown={handleEditorKeyDown}
            spellCheck={false}
            placeholder={`在这里随时记录 ${scopeTitle} 的 Markdown 笔记…\n\n小技巧：\n## 核心主题 [[P.${currentPage || 1}]]\n- **关键概念**：简要阐释\n  - 延伸要点（按 Tab 缩进层级）\n\n写完点击上方「转为脑图」，即可一键生成可交互脑图；\n也可以直接把右侧 Gemini / NotebookLM 的回答拖进来。`}
            className={`h-full w-full resize-none bg-transparent px-4 py-3.5 font-mono text-[13px] leading-[1.75] outline-none ${
              isDark
                ? 'text-[#ececf0] placeholder:text-[#5c5c63]'
                : 'text-[#1c1c1e] placeholder:text-[#98989f]'
            }`}
          />
        ) : (
          <div
            onClick={handlePreviewClick}
            className={`reflow-prose h-full overflow-y-auto px-4 py-3.5 text-[13.5px] leading-[1.75] ${
              isDark ? 'text-[#e5e5ea]' : 'text-[#1c1c1e]'
            }`}
            dangerouslySetInnerHTML={{ __html: previewHtml }}
          />
        )}
      </div>

      {dropOver && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-[#7463ff]/15 backdrop-blur-[2px]">
          <div className="rounded-[12px] bg-[#1f1f23]/95 px-4 py-2.5 text-[12.5px] font-medium text-white shadow-xl">
            松手即可转为 Markdown 追加到当前笔记
          </div>
        </div>
      )}
    </div>
  );
}
