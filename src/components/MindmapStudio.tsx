import { useMemo, useState, type DragEvent } from 'react';
import {
  ArrowUpLeft,
  BookOpen,
  Check,
  Columns2,
  Copy,
  Download,
  Eye,
  EyeOff,
  FilePenLine,
  FolderOpen,
  Heading,
  Layers,
  Lightbulb,
  Minimize2,
  Network,
  PenTool,
  Pin,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  ZOTERO_COLORS,
  findColorPreset,
  type BacklinkAnchor,
  type Excerpt,
  type RecallConfig,
  type StudyDoc,
  type StudySet,
  type UiTheme,
} from '../../shared/types';
import {
  copyMarkdownText,
  downloadMarkdownFile,
  exportMindmapExcerptsToMarkdown,
} from '../utils/markdownExport';
import {
  loadRecallConfig,
  saveRecallConfig,
  shouldOccludeMindmapCardAnswer,
} from '../utils/recallConfig';
import type { ReviewRating } from '../utils/sm2';
import RecallSettingsPopover from './RecallSettingsPopover';
import RecallHintPopover, { type RecallHintTarget } from './RecallHintPopover';
import FeynmanTestModal, { type FeynmanTarget } from './FeynmanTestModal';

export interface MindmapStudioProps {
  studySetName: string;
  studySets?: StudySet[];
  activeStudySetId?: string | null;
  onSelectStudySet?: (setId: string) => void;
  docTitle: string;
  activeDocId: string | null;
  docs?: StudyDoc[];
  theme: UiTheme;
  excerpts: Excerpt[];
  selectedExcerptId: string | null;
  /** 'side' inside PDF reader panel, 'full' on dedicated Mindmap page */
  mode?: 'side' | 'full';
  expandedWide?: boolean;
  onToggleWide?: () => void;
  /** Newly created content highlights automatically attach under this parent card */
  activeParentId?: string | null;
  onSetActiveParent?: (id: string | null) => void;
  onJumpToAnchor: (anchor: BacklinkAnchor, excerptId?: string) => void;
  onUpdateExcerpt: (excerptId: string, patch: Partial<Excerpt>) => Promise<void>;
  onDeleteExcerpt: (excerptId: string) => Promise<void>;
  /** 1-click convert mindmap card into Title-Front / Content-Back flashcard */
  onQuickTitleCard: (excerpt: Excerpt, children: Excerpt[]) => Promise<void>;
  /** 1-click send current mindmap tree into the bound Markdown note */
  onSendToMarkdownNote?: (payload: { scope: 'set' | 'doc'; markdown: string }) => void;
  /** Multi-angle Recall Mode (synced with Reader in side mode, or self-contained in full mode) */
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

function getChildrenRecursive(
  rootId: string,
  childrenMap: Map<string, Excerpt[]>,
  visited = new Set<string>()
): Excerpt[] {
  const out: Excerpt[] = [];
  for (const child of childrenMap.get(rootId) ?? []) {
    if (visited.has(child.id)) continue;
    visited.add(child.id);
    out.push(child);
    out.push(...getChildrenRecursive(child.id, childrenMap, visited));
  }
  return out;
}

function isDescendant(
  candidateChildId: string,
  ancestorId: string,
  byId: Map<string, Excerpt>
): boolean {
  let cur = byId.get(candidateChildId);
  const seen = new Set<string>();
  while (cur && cur.parentId && !seen.has(cur.id)) {
    seen.add(cur.id);
    if (cur.parentId === ancestorId) return true;
    cur = byId.get(cur.parentId);
  }
  return false;
}

export default function MindmapStudio({
  studySetName,
  studySets = [],
  activeStudySetId = null,
  onSelectStudySet,
  docTitle,
  activeDocId,
  docs = [],
  theme,
  excerpts,
  selectedExcerptId,
  mode = 'side',
  expandedWide = false,
  onToggleWide,
  activeParentId = null,
  onSetActiveParent,
  onJumpToAnchor,
  onUpdateExcerpt,
  onDeleteExcerpt,
  onQuickTitleCard,
  onSendToMarkdownNote,
  recallMode: controlledRecallMode,
  onToggleRecallMode,
  recallConfig: controlledRecallConfig,
  onChangeRecallConfig,
  revealedCardIds: controlledRevealedCards,
  revealedBranchIds: controlledRevealedBranches,
  onToggleRevealCard: controlledToggleRevealCard,
  onToggleRevealBranch: controlledToggleRevealBranch,
  onResetAllRecall: controlledResetAllRecall,
  onOpenRecallHint: controlledOpenHint,
  onOpenFeynman: controlledOpenFeynman,
  onRateExcerptFsrs,
}: MindmapStudioProps) {
  const isDark = theme === 'dark';
  const isFull = mode === 'full';
  // Use spacious horizontal branching board in BOTH full page AND split-screen wide mode right beside the PDF!
  const useHorizontalBoard = isFull || expandedWide;

  // Local fallback Recall state when MindmapStudio runs standalone (full-page Mindmap view)
  const [localRecallMode, setLocalRecallMode] = useState(false);
  const [localRecallConfig, setLocalRecallConfig] = useState<RecallConfig>(() => loadRecallConfig());
  const [localRevealedCards, setLocalRevealedCards] = useState<Set<string>>(new Set());
  const [localRevealedBranches, setLocalRevealedBranches] = useState<Set<string>>(new Set());
  const [recallSettingsOpen, setRecallSettingsOpen] = useState(false);
  const [localHintTarget, setLocalHintTarget] = useState<RecallHintTarget | null>(null);
  const [localFeynmanTarget, setLocalFeynmanTarget] = useState<FeynmanTarget | null>(null);
  const [ratedCardMap, setRatedCardMap] = useState<Record<string, ReviewRating>>({});

  const effRecallMode = controlledRecallMode ?? localRecallMode;
  const effRecallConfig = controlledRecallConfig ?? localRecallConfig;
  const effRevealedCards = controlledRevealedCards ?? localRevealedCards;
  const effRevealedBranches = controlledRevealedBranches ?? localRevealedBranches;

  const handleToggleRecall = () => {
    if (onToggleRecallMode) onToggleRecallMode();
    else {
      setLocalRecallMode((v) => !v);
      setLocalRevealedCards(new Set());
      setLocalRevealedBranches(new Set());
    }
  };

  const handlePatchRecallConfig = (patch: Partial<RecallConfig>) => {
    if (onChangeRecallConfig) onChangeRecallConfig(patch);
    else {
      setLocalRecallConfig((prev) => {
        const next = { ...prev, ...patch };
        saveRecallConfig(next);
        return next;
      });
    }
  };

  const handleRevealCard = (id: string) => {
    if (controlledToggleRevealCard) {
      controlledToggleRevealCard(id);
      return;
    }
    setLocalRevealedCards((prev) => {
      if (prev.has(id)) {
        const next = new Set(prev);
        next.delete(id);
        return next;
      }
      const next =
        effRecallConfig.afterRevealMode === 'auto-rehide-prev'
          ? new Set<string>()
          : new Set(prev);
      next.add(id);
      return next;
    });
  };

  const handleRevealBranch = (id: string) => {
    if (controlledToggleRevealBranch) {
      controlledToggleRevealBranch(id);
      return;
    }
    setLocalRevealedBranches((prev) => {
      if (prev.has(id)) {
        const next = new Set(prev);
        next.delete(id);
        return next;
      }
      const next =
        effRecallConfig.afterRevealMode === 'auto-rehide-prev'
          ? new Set<string>()
          : new Set(prev);
      next.add(id);
      return next;
    });
  };

  const handleResetAllCovers = () => {
    if (controlledResetAllRecall) controlledResetAllRecall();
    else {
      setLocalRevealedCards(new Set());
      setLocalRevealedBranches(new Set());
    }
  };

  const triggerHint = (target: RecallHintTarget) => {
    if (controlledOpenHint) controlledOpenHint(target);
    else setLocalHintTarget(target);
  };

  const triggerFeynman = (target: FeynmanTarget) => {
    if (controlledOpenFeynman) controlledOpenFeynman(target);
    else setLocalFeynmanTarget(target);
  };

  // Strict 2-level scope: 'set' (entire Study Set) vs 'doc' (single PDF document)
  const [scope, setScope] = useState<'set' | 'doc'>(activeDocId ? 'doc' : 'set');
  const [selectedDocIdInFull, setSelectedDocIdInFull] = useState<string>(
    activeDocId ?? docs[0]?.id ?? ''
  );
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [cardPromptId, setCardPromptId] = useState<string | null>(null);
  const [cardTitleDraft, setCardTitleDraft] = useState('');
  const [madeCardIds, setMadeCardIds] = useState<Set<string>>(new Set());

  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | 'ROOT' | null>(null);
  const [mdCopied, setMdCopied] = useState(false);

  const effectiveDocId = activeDocId || selectedDocIdInFull || docs[0]?.id || null;
  const activeScopeDoc = docs.find((d) => d.id === effectiveDocId);
  const effectiveDocTitle = activeScopeDoc?.title || activeScopeDoc?.filename || docTitle;

  const visibleExcerpts = useMemo(() => {
    return excerpts
      .filter((e) => scope === 'set' || !effectiveDocId || e.anchor.docId === effectiveDocId)
      .sort((a, b) => (a.anchor.page || 0) - (b.anchor.page || 0) || a.createdAt - b.createdAt);
  }, [excerpts, scope, effectiveDocId]);

  const { byId, childrenMap, rootNodes } = useMemo(() => {
    const map = new Map<string, Excerpt>(visibleExcerpts.map((e) => [e.id, e]));
    const kids = new Map<string, Excerpt[]>();
    const roots: Excerpt[] = [];

    for (const ex of visibleExcerpts) {
      if (ex.parentId && map.has(ex.parentId) && ex.parentId !== ex.id) {
        const list = kids.get(ex.parentId) ?? [];
        list.push(ex);
        kids.set(ex.parentId, list);
      } else {
        roots.push(ex);
      }
    }
    return { byId: map, childrenMap: kids, rootNodes: roots };
  }, [visibleExcerpts]);

  const activeParentCard = activeParentId ? byId.get(activeParentId) ?? null : null;

  const startTitleEdit = (ex: Excerpt) => {
    setCardPromptId(null);
    setEditingTitleId(ex.id);
    setTitleDraft(ex.title || '');
  };

  const commitTitleEdit = async (ex: Excerpt) => {
    const trimmed = titleDraft.trim();
    setEditingTitleId(null);
    await onUpdateExcerpt(ex.id, {
      title: trimmed || (null as unknown as string),
      ...(trimmed ? {} : { isTitleOnly: false }),
    });
  };

  const togglePromoteTextToTitle = async (ex: Excerpt) => {
    if (ex.isTitleOnly) {
      await onUpdateExcerpt(ex.id, {
        isTitleOnly: false,
        title: null as unknown as string,
      });
    } else {
      const candidate = (ex.text || '').trim();
      if (!candidate) return;
      await onUpdateExcerpt(ex.id, {
        title: candidate,
        isTitleOnly: true,
      });
      onSetActiveParent?.(ex.id);
    }
  };

  const handleTriggerQuickCard = async (ex: Excerpt) => {
    const kids = getChildrenRecursive(ex.id, childrenMap);
    const hasTitle = Boolean(ex.title?.trim() || ex.isTitleOnly);
    if (!hasTitle) {
      setEditingTitleId(null);
      setCardPromptId(ex.id);
      setCardTitleDraft('');
      return;
    }
    await onQuickTitleCard(ex, kids);
    setMadeCardIds((prev) => new Set(prev).add(ex.id));
    window.setTimeout(() => {
      setMadeCardIds((prev) => {
        const next = new Set(prev);
        next.delete(ex.id);
        return next;
      });
    }, 2200);
  };

  const commitTitleAndMakeCard = async (ex: Excerpt) => {
    const t = cardTitleDraft.trim();
    if (!t) return;
    setCardPromptId(null);
    await onUpdateExcerpt(ex.id, { title: t, isTitleOnly: false });
    const kids = getChildrenRecursive(ex.id, childrenMap);
    await onQuickTitleCard({ ...ex, title: t, isTitleOnly: false }, kids);
    setMadeCardIds((prev) => new Set(prev).add(ex.id));
    window.setTimeout(() => {
      setMadeCardIds((prev) => {
        const next = new Set(prev);
        next.delete(ex.id);
        return next;
      });
    }, 2200);
  };

  const handleCardDrop = async (targetId: string | 'ROOT', e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const dragged = draggingId || e.dataTransfer.getData('text/x-mindmap-id');
    setDraggingId(null);
    setDropTargetId(null);
    if (!dragged || dragged === targetId) return;
    if (targetId === 'ROOT') {
      await onUpdateExcerpt(dragged, { parentId: null });
      return;
    }
    if (isDescendant(targetId, dragged, byId)) return;
    await onUpdateExcerpt(dragged, { parentId: targetId });
  };

  const handleExportMd = async (download: boolean) => {
    const exportTitle = scope === 'set' ? studySetName : effectiveDocTitle || studySetName;
    const md = exportMindmapExcerptsToMarkdown(exportTitle || '研学脑图', visibleExcerpts);
    if (download) {
      downloadMarkdownFile(`${exportTitle || 'study'}-脑图`, md);
    } else {
      await copyMarkdownText(md);
      setMdCopied(true);
      window.setTimeout(() => setMdCopied(false), 1600);
    }
  };

  const borderCol = isDark ? 'border-white/[0.07]' : 'border-black/[0.07]';
  const mutedText = isDark ? 'text-[#8e8e93]' : 'text-[#7a7a80]';
  const branchLineCol = isDark ? 'border-white/[0.18]' : 'border-black/[0.16]';
  const dotGridStyle = {
    backgroundImage: isDark
      ? 'radial-gradient(rgba(255,255,255,0.075) 1px, transparent 1px)'
      : 'radial-gradient(rgba(0,0,0,0.085) 1px, transparent 1px)',
    backgroundSize: '18px 18px',
  };

  const renderNodeCard = (ex: Excerpt, depth: number) => {
    const kids = childrenMap.get(ex.id) ?? [];
    const isSel = ex.id === selectedExcerptId;
    const isActiveParent = ex.id === activeParentId;
    const isDropTarget = dropTargetId === ex.id && draggingId !== ex.id;
    const isEditingTitle = editingTitleId === ex.id;
    const isPromptingCard = cardPromptId === ex.id;
    const justMadeCard = madeCardIds.has(ex.id);
    const preset = findColorPreset(ex.color);

    const cardTitle = ex.title?.trim() || (ex.isTitleOnly ? ex.text.trim() : '');
    const cardBody = ex.isTitleOnly ? '' : ex.text.trim();
    const isHeadingCard = Boolean(ex.isTitleOnly || cardTitle);

    const canCoverAnswer = effRecallMode && shouldOccludeMindmapCardAnswer(ex, effRecallConfig);
    const isCardCovered = canCoverAnswer && !effRevealedCards.has(ex.id);
    const isCardRevealedInRecall = canCoverAnswer && effRevealedCards.has(ex.id);
    const isCollapseTitleOnly = isCardCovered && effRecallConfig.cardCoverMode === 'collapse-title';
    const isBranchHidden =
      effRecallMode &&
      effRecallConfig.hideChildBranches &&
      kids.length > 0 &&
      !effRevealedBranches.has(ex.id);
    const allDescendants = kids.length > 0 ? getChildrenRecursive(ex.id, childrenMap) : [];

    const renderHiddenBranchPlaceholder = (horizontal: boolean) => (
      <div
        onClick={(e) => {
          e.stopPropagation();
          handleRevealBranch(ex.id);
        }}
        className={`group/br cursor-pointer rounded-[12px] border border-dashed transition-all ${
          horizontal ? 'w-[228px] shrink-0 px-3.5 py-3' : 'px-3 py-2.5'
        } ${
          isDark
            ? 'border-[#7463ff]/45 bg-[#252530]/90 hover:border-[#7463ff] hover:bg-[#2a2a38]'
            : 'border-[#6d5dfc]/40 bg-[#f3f2ff]/90 hover:border-[#6d5dfc] hover:bg-[#eceaff]'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#7463ff]">
            <EyeOff size={13} />
            <span>已隐藏 {kids.length} 个下层分支</span>
          </div>
          <span className={`text-[10.5px] ${mutedText}`}>点击揭开</span>
        </div>
        <div className={`mt-1 text-[11px] ${mutedText}`}>
          先在脑中回想「{cardTitle || preset.meaning}」包含哪些分点结构
        </div>
        <div className="mt-2 flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          {effRecallConfig.aiHintEnabled && (
            <button
              type="button"
              onClick={() =>
                triggerHint({ excerpt: ex, children: allDescendants, kind: 'branch' })
              }
              className={`inline-flex h-[22px] items-center gap-1 rounded-[6px] px-2 text-[10.5px] font-medium ${
                isDark
                  ? 'bg-amber-500/18 text-amber-300 hover:bg-amber-500/28'
                  : 'bg-amber-500/14 text-amber-700 hover:bg-amber-500/22'
              }`}
            >
              <Lightbulb size={10.5} />
              <span>AI 提示结构</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => triggerFeynman({ excerpt: ex, children: allDescendants })}
            className="inline-flex h-[22px] items-center gap-1 rounded-[6px] bg-[#7463ff]/15 px-2 text-[10.5px] font-medium text-[#7463ff] hover:bg-[#7463ff]/25"
          >
            <PenTool size={10.5} />
            <span>费曼考结构</span>
          </button>
        </div>
      </div>
    );

    return (
      <div key={ex.id} className={useHorizontalBoard ? 'relative flex items-start' : 'relative'}>
        {/* Curved elbow connector from parent branch */}
        {depth > 0 && !useHorizontalBoard && (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute -left-4 top-0 h-6 w-4 rounded-bl-[10px] border-b-2 border-l-2 ${branchLineCol}`}
          />
        )}

        <div className={useHorizontalBoard ? 'w-[272px] shrink-0' : 'w-full'}>
          {/* Mindmap Card */}
          <div
            draggable={!effRecallMode}
            onDragStart={(e) => {
              setDraggingId(ex.id);
              e.dataTransfer.setData('text/x-mindmap-id', ex.id);
              e.dataTransfer.effectAllowed = 'move';
            }}
            onDragEnd={() => {
              setDraggingId(null);
              setDropTargetId(null);
            }}
            onDragOver={(e) => {
              if (!draggingId || draggingId === ex.id) return;
              e.preventDefault();
              e.stopPropagation();
              if (dropTargetId !== ex.id) setDropTargetId(ex.id);
            }}
            onDragLeave={() => {
              if (dropTargetId === ex.id) setDropTargetId(null);
            }}
            onDrop={(e) => void handleCardDrop(ex.id, e)}
            onClick={() => {
              if (canCoverAnswer) {
                handleRevealCard(ex.id);
              } else {
                onJumpToAnchor(ex.anchor, ex.id);
              }
            }}
            className={`group relative cursor-pointer overflow-hidden rounded-[12px] border transition-all ${
              isDropTarget
                ? 'border-[#7463ff] bg-[#7463ff]/12 ring-2 ring-[#7463ff]/40'
                : isCardCovered
                  ? isDark
                    ? 'border-[#7463ff]/35 bg-[#24242c] hover:border-[#7463ff]/70'
                    : 'border-[#6d5dfc]/30 bg-white shadow-xs hover:border-[#6d5dfc]/65'
                  : isActiveParent
                    ? isDark
                      ? 'border-[#7463ff]/80 bg-[#2a2a34] shadow-md'
                      : 'border-[#6d5dfc]/75 bg-white shadow-md'
                    : isSel
                      ? isDark
                        ? 'border-white/25 bg-[#2a2a32] shadow-md'
                        : 'border-black/20 bg-white shadow-md'
                      : isDark
                        ? 'border-white/[0.09] bg-[#25252b] hover:border-white/[0.18] hover:bg-[#2a2a31]'
                        : 'border-black/[0.08] bg-white shadow-[0_2px_10px_rgba(0,0,0,0.04)] hover:border-black/[0.16]'
            }`}
          >
            {/* Top or Left Semantic Color Accent */}
            {isHeadingCard || isCollapseTitleOnly ? (
              <div
                className="flex items-center justify-between px-3 py-1 text-[10px] font-medium"
                style={{
                  backgroundColor: isDark
                    ? `color-mix(in srgb, ${preset.hex} 20%, transparent)`
                    : `color-mix(in srgb, ${preset.hex} 16%, transparent)`,
                }}
              >
                <span className="flex items-center gap-1.5">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: preset.hex }}
                  />
                  <span>{preset.meaning}</span>
                  {ex.isTitleOnly && <span className="opacity-65">· 标题</span>}
                </span>
                <span className="tabular-nums opacity-70">P.{ex.anchor.page || 1}</span>
              </div>
            ) : (
              <span
                aria-hidden="true"
                className="absolute inset-y-0 left-0 w-[4px]"
                style={{ backgroundColor: preset.hex }}
              />
            )}

            <div className={isHeadingCard || isCollapseTitleOnly ? 'px-3 py-2.5' : 'py-2.5 pl-3.5 pr-3'}>
              {/* Title Area (or Inline Title Editor) */}
              {isEditingTitle ? (
                <div
                  className="mb-1.5 flex items-center gap-1.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <input
                    autoFocus
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void commitTitleEdit(ex);
                      if (e.key === 'Escape') setEditingTitleId(null);
                    }}
                    placeholder="输入节点标题，回车保存…"
                    className={`h-[28px] min-w-0 flex-1 rounded-[7px] border px-2 text-[12.5px] font-medium outline-none ${
                      isDark
                        ? 'border-[#7463ff]/60 bg-[#1a1a1f] text-white'
                        : 'border-[#6d5dfc]/60 bg-[#f8f8fb] text-[#1c1c1e]'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => void commitTitleEdit(ex)}
                    className="updf-ai-btn flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[7px]"
                  >
                    <Check size={13} />
                  </button>
                </div>
              ) : cardTitle ? (
                <div
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    startTitleEdit(ex);
                  }}
                  className={`mb-1 text-[13px] font-semibold leading-snug ${
                    isDark ? 'text-white' : 'text-[#1c1c1e]'
                  }`}
                >
                  {cardTitle}
                </div>
              ) : isCardCovered ? (
                <div className={`mb-1 text-[12px] font-medium ${mutedText}`}>
                  {preset.meaning} · P.{ex.anchor.page || 1}
                </div>
              ) : null}

              {/* Mode A: Collapsed to Title Only ("收成只剩标题") */}
              {isCollapseTitleOnly ? (
                <div
                  className="mt-1.5 flex items-center justify-between gap-1.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => handleRevealCard(ex.id)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#7463ff] hover:underline"
                  >
                    <Eye size={11.5} />
                    <span>点击展开答案</span>
                  </button>
                  <div className="flex items-center gap-1">
                    {effRecallConfig.aiHintEnabled && (
                      <button
                        type="button"
                        data-tip="AI 渐进提示"
                        data-tip-pos="top"
                        onClick={() =>
                          triggerHint({ excerpt: ex, children: allDescendants, kind: 'card' })
                        }
                        className={`flex h-[22px] w-[22px] items-center justify-center rounded-[6px] ${
                          isDark
                            ? 'bg-amber-500/18 text-amber-300 hover:bg-amber-500/28'
                            : 'bg-amber-500/14 text-amber-700 hover:bg-amber-500/22'
                        }`}
                      >
                        <Lightbulb size={11} />
                      </button>
                    )}
                    <button
                      type="button"
                      data-tip="费曼默写抽考"
                      data-tip-pos="top"
                      onClick={() => triggerFeynman({ excerpt: ex, children: allDescendants })}
                      className="flex h-[22px] w-[22px] items-center justify-center rounded-[6px] bg-[#7463ff]/15 text-[#7463ff] hover:bg-[#7463ff]/25"
                    >
                      <PenTool size={11} />
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Mode B: Original Body / Crop / Comment — either visible OR occluded in-place ("大小不变，原地盖住") */}
                  <div className="relative">
                    <div className={isCardCovered ? 'pointer-events-none select-none opacity-0' : ''}>
                      {/* Cropped Scanned Image */}
                      {ex.cropUrl && (
                        <div className="mb-1.5 overflow-hidden rounded-[6px] border border-black/10 bg-white">
                          <img
                            src={ex.cropUrl}
                            alt="摘录截图"
                            loading="lazy"
                            className="max-h-28 w-full object-contain"
                          />
                        </div>
                      )}

                      {/* Highlighted Body Content (hidden when isTitleOnly) */}
                      {cardBody && (
                        <div
                          className={`text-[12px] leading-relaxed ${
                            cardTitle
                              ? isDark
                                ? 'text-[#b8b8c0]'
                                : 'text-[#4a4a50]'
                              : isDark
                                ? 'text-[#e5e5ea]'
                                : 'text-[#26262a]'
                          }`}
                        >
                          {cardBody}
                        </div>
                      )}

                      {/* Personal Comment */}
                      {ex.comment?.trim() && (
                        <div
                          className={`mt-1.5 rounded-[7px] px-2 py-1 text-[11.5px] leading-relaxed ${
                            isDark ? 'bg-white/[0.05] text-[#c7c7cc]' : 'bg-black/[0.035] text-[#48484a]'
                          }`}
                        >
                          {ex.comment}
                        </div>
                      )}
                    </div>

                    {/* In-Place Frosted Cover keeping exact card height */}
                    {isCardCovered && (
                      <div
                        className={`absolute inset-0 flex min-h-[46px] flex-col items-center justify-center gap-1.5 rounded-[8px] border border-dashed px-2.5 py-2 text-center ${
                          isDark
                            ? 'border-white/18 bg-[#2e2e38]/95'
                            : 'border-black/15 bg-[#eeeef4]/95'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#7463ff]">
                          <EyeOff size={12} />
                          <span>点击揭开答案</span>
                        </span>
                        <div
                          className="flex items-center gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {effRecallConfig.aiHintEnabled && (
                            <button
                              type="button"
                              onClick={() =>
                                triggerHint({ excerpt: ex, children: allDescendants, kind: 'card' })
                              }
                              className={`inline-flex h-[22px] items-center gap-1 rounded-[6px] px-2 text-[10.5px] font-medium ${
                                isDark
                                  ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                                  : 'bg-amber-500/15 text-amber-700 hover:bg-amber-500/25'
                              }`}
                            >
                              <Lightbulb size={10.5} />
                              <span>提示</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => triggerFeynman({ excerpt: ex, children: allDescendants })}
                            className="inline-flex h-[22px] items-center gap-1 rounded-[6px] bg-[#7463ff]/15 px-2 text-[10.5px] font-medium text-[#7463ff] hover:bg-[#7463ff]/25"
                          >
                            <PenTool size={10.5} />
                            <span>默写</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Revealed in Recall Mode -> Instant FSRS Memory Curve Rating Bar */}
                  {isCardRevealedInRecall && (
                    <div
                      className={`mt-2 flex flex-wrap items-center justify-between gap-1 rounded-[8px] border px-2 py-1 text-[10.5px] ${
                        isDark
                          ? 'border-white/[0.08] bg-white/[0.04]'
                          : 'border-black/[0.07] bg-black/[0.03]'
                      }`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center gap-1">
                        {onRateExcerptFsrs &&
                          ([
                            { r: 1 as ReviewRating, label: '重来', cls: 'text-rose-500 hover:bg-rose-500/15' },
                            { r: 2 as ReviewRating, label: '模糊', cls: 'text-amber-500 hover:bg-amber-500/15' },
                            { r: 3 as ReviewRating, label: '记住', cls: 'text-emerald-500 hover:bg-emerald-500/15' },
                            { r: 4 as ReviewRating, label: '秒懂', cls: 'text-sky-500 hover:bg-sky-500/15' },
                          ]).map((b) => (
                            <button
                              key={b.r}
                              type="button"
                              onClick={() => {
                                setRatedCardMap((prev) => ({ ...prev, [ex.id]: b.r }));
                                void onRateExcerptFsrs(ex, b.r, allDescendants);
                              }}
                              className={`rounded-[5px] px-1.5 py-0.5 font-medium ${b.cls} ${
                                ratedCardMap[ex.id] === b.r ? 'ring-1 ring-current' : ''
                              }`}
                            >
                              {b.label}
                            </button>
                          ))}
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => triggerFeynman({ excerpt: ex, children: allDescendants })}
                          className="rounded-[5px] px-1.5 py-0.5 font-medium text-[#7463ff] hover:bg-[#7463ff]/15"
                        >
                          费曼
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRevealCard(ex.id)}
                          className="rounded-[5px] px-1.5 py-0.5 opacity-65 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
                        >
                          盖回
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* Inline Quick-Card Title Prompt */}
              {isPromptingCard && (
                <div
                  className={`mt-2 rounded-[9px] border p-2 ${
                    isDark ? 'border-[#7463ff]/45 bg-[#1b1b20]' : 'border-[#6d5dfc]/35 bg-[#f6f5ff]'
                  }`}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="mb-1 text-[11px] font-medium text-[#7463ff]">
                    输入考察标题（复习时只显示标题，隐藏正文）
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      autoFocus
                      value={cardTitleDraft}
                      onChange={(e) => setCardTitleDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void commitTitleAndMakeCard(ex);
                        if (e.key === 'Escape') setCardPromptId(null);
                      }}
                      placeholder="例如：海德格尔对新康德派的核心批判"
                      className={`h-[28px] min-w-0 flex-1 rounded-[7px] border px-2 text-[12px] outline-none ${
                        isDark
                          ? 'border-white/15 bg-[#25252b] text-white'
                          : 'border-black/12 bg-white text-[#1c1c1e]'
                      }`}
                    />
                    <button
                      type="button"
                      disabled={!cardTitleDraft.trim()}
                      onClick={() => void commitTitleAndMakeCard(ex)}
                      className="updf-ai-btn h-[28px] shrink-0 rounded-[7px] px-2.5 text-[11.5px] font-medium disabled:opacity-40"
                    >
                      制卡
                    </button>
                    <button
                      type="button"
                      onClick={() => setCardPromptId(null)}
                      className="flex h-6 w-6 items-center justify-center rounded opacity-60 hover:opacity-100"
                    >
                      <X size={12} />
                    </button>
                  </div>
                </div>
              )}

              {/* Card Footer */}
              <div
                className="mt-2 flex flex-wrap items-center justify-between gap-1.5"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center gap-1.5">
                  {!isHeadingCard && (
                    <button
                      type="button"
                      onClick={() => onJumpToAnchor(ex.anchor, ex.id)}
                      className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10.5px] tabular-nums ${
                        isDark
                          ? 'bg-white/[0.06] text-[#a1a1a6] hover:text-white'
                          : 'bg-black/[0.05] text-[#636366] hover:text-black'
                      }`}
                    >
                      <BookOpen size={10} />
                      <span className="max-w-[140px] truncate">
                        {scope === 'set' && docs.length > 1 ? `${ex.anchor.docTitle} · ` : ''}
                        P.{ex.anchor.page || 1}
                      </span>
                    </button>
                  )}
                  {kids.length > 0 && (
                    <span className={`text-[10.5px] tabular-nums ${mutedText}`}>
                      {kids.length} 项内容
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  {/* Pin as active parent so next highlights nest under this card automatically */}
                  {onSetActiveParent && (
                    <button
                      type="button"
                      data-tip={isActiveParent ? '取消挂载' : '设为挂载父节点'}
                      data-tip-pos="top"
                      onClick={() => onSetActiveParent(isActiveParent ? null : ex.id)}
                      className={`flex h-[22px] w-[22px] items-center justify-center rounded-[6px] transition-colors ${
                        isActiveParent
                          ? 'bg-[#7463ff]/25 text-[#b9b0ff]'
                          : isDark
                            ? 'bg-white/[0.06] text-[#a1a1a6] hover:bg-white/[0.13] hover:text-white'
                            : 'bg-black/[0.05] text-[#636366] hover:bg-black/[0.1]'
                      }`}
                    >
                      <Pin size={11} />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => startTitleEdit(ex)}
                    className={`inline-flex h-[22px] items-center gap-0.5 rounded-[6px] px-1.5 text-[10.5px] font-medium transition-colors ${
                      isDark
                        ? 'bg-white/[0.06] text-[#c7c7cc] hover:bg-white/[0.13] hover:text-white'
                        : 'bg-black/[0.05] text-[#48484a] hover:bg-black/[0.1]'
                    }`}
                  >
                    <Plus size={10.5} />
                    <span>{cardTitle ? '改标题' : '加标题'}</span>
                  </button>

                  {ex.text?.trim() && (
                    <button
                      type="button"
                      onClick={() => void togglePromoteTextToTitle(ex)}
                      className={`inline-flex h-[22px] items-center gap-0.5 rounded-[6px] px-1.5 text-[10.5px] font-medium transition-colors ${
                        ex.isTitleOnly
                          ? isDark
                            ? 'bg-[#7463ff]/25 text-[#c4bcff]'
                            : 'bg-[#6d5dfc]/15 text-[#5b4ce8]'
                          : isDark
                            ? 'bg-white/[0.06] text-[#c7c7cc] hover:bg-white/[0.13] hover:text-white'
                            : 'bg-black/[0.05] text-[#48484a] hover:bg-black/[0.1]'
                      }`}
                    >
                      <Heading size={10.5} />
                      <span>{ex.isTitleOnly ? '转正文' : '转标题'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleTriggerQuickCard(ex)}
                    className={`inline-flex h-[22px] items-center gap-0.5 rounded-[6px] px-1.5 text-[10.5px] font-medium transition-all ${
                      justMadeCard
                        ? 'bg-emerald-500/20 text-emerald-400'
                        : 'updf-ai-btn'
                    }`}
                  >
                    {justMadeCard ? <Check size={10.5} /> : <Layers size={10.5} />}
                    <span>{justMadeCard ? '已制卡' : '变闪卡'}</span>
                  </button>

                  {depth > 0 && (
                    <button
                      type="button"
                      data-tip="移到顶层"
                      data-tip-pos="top"
                      onClick={() => void onUpdateExcerpt(ex.id, { parentId: null })}
                      className={`flex h-[22px] w-[22px] items-center justify-center rounded-[6px] opacity-65 hover:opacity-100 ${
                        isDark ? 'hover:bg-white/10' : 'hover:bg-black/10'
                      }`}
                    >
                      <ArrowUpLeft size={12} />
                    </button>
                  )}

                  <button
                    type="button"
                    aria-label="删除节点"
                    onClick={() => void onDeleteExcerpt(ex.id)}
                    className="flex h-[22px] w-[22px] items-center justify-center rounded-[6px] opacity-0 transition-opacity hover:bg-rose-500/15 hover:text-rose-500 group-hover:opacity-75 hover:!opacity-100"
                  >
                    <Trash2 size={11.5} />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Vertical nested branches in compact side-panel mode */}
          {!useHorizontalBoard && kids.length > 0 && (
            <div className={`ml-4 mt-2 space-y-2 border-l-2 pl-4 ${branchLineCol}`}>
              {isBranchHidden
                ? renderHiddenBranchPlaceholder(false)
                : kids.map((child) => renderNodeCard(child, depth + 1))}
            </div>
          )}
        </div>

        {/* Horizontal branching layout in split-screen wide OR full-screen Mindmap mode! */}
        {useHorizontalBoard && kids.length > 0 && (
          <div className="flex items-start pl-6">
            {isBranchHidden ? (
              <div className="relative">
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute -left-6 top-6 w-6 border-t-2 ${branchLineCol}`}
                />
                {renderHiddenBranchPlaceholder(true)}
              </div>
            ) : (
              <div className={`relative space-y-3 border-l-2 pl-5 ${branchLineCol}`}>
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute -left-6 top-6 w-6 border-t-2 ${branchLineCol}`}
                />
                {kids.map((child) => (
                  <div key={child.id} className="relative">
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute -left-5 top-6 w-5 border-t-2 ${branchLineCol}`}
                    />
                    {renderNodeCard(child, depth + 1)}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const rootTitle = scope === 'set' ? studySetName : effectiveDocTitle;
  const rootBadge = scope === 'set' ? '学习集脑图' : '单文档脑图';

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Top Action Bar: Strict 2-Level Scope (学习集 vs 单文档) + StudySet Switcher + Split-Screen Toggle + Markdown */}
      <div className={`flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2 ${borderCol}`}>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {/* 2-Level Scope Segmented Switch */}
          <div
            className={`inline-flex h-[26px] shrink-0 items-center rounded-[7px] p-0.5 text-[11px] font-medium ${
              isDark ? 'bg-white/[0.06]' : 'bg-black/[0.05]'
            }`}
          >
            <button
              type="button"
              onClick={() => setScope('set')}
              className={`h-[22px] rounded-[5px] px-2 transition-colors ${
                scope === 'set'
                  ? 'updf-ai-btn'
                  : mutedText
              }`}
            >
              学习集
            </button>
            <button
              type="button"
              disabled={!effectiveDocId}
              onClick={() => setScope('doc')}
              className={`h-[22px] rounded-[5px] px-2 transition-colors disabled:opacity-40 ${
                scope === 'doc'
                  ? 'updf-ai-btn'
                  : mutedText
              }`}
            >
              单文档
            </button>
          </div>

          {/* StudySet selector when in 'set' mode (or Document selector when in 'doc' mode on full page) */}
          {scope === 'set' ? (
            studySets.length > 1 && onSelectStudySet ? (
              <select
                value={activeStudySetId ?? ''}
                onChange={(e) => e.target.value && onSelectStudySet(e.target.value)}
                className={`h-[26px] max-w-[160px] truncate rounded-[7px] border px-2 text-[11px] font-medium outline-none ${
                  isDark
                    ? 'border-white/10 bg-[#25252b] text-white'
                    : 'border-black/10 bg-white text-[#1c1c1e]'
                }`}
              >
                {studySets.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className={`inline-flex max-w-[140px] items-center gap-1 truncate text-[11px] font-medium ${mutedText}`}>
                <FolderOpen size={11.5} className="shrink-0" />
                <span className="truncate">{studySetName}</span>
              </span>
            )
          ) : isFull && docs.length > 1 ? (
            <select
              value={effectiveDocId ?? ''}
              onChange={(e) => setSelectedDocIdInFull(e.target.value)}
              className={`h-[26px] max-w-[180px] truncate rounded-[7px] border px-2 text-[11px] font-medium outline-none ${
                isDark
                  ? 'border-white/10 bg-[#25252b] text-white'
                  : 'border-black/10 bg-white text-[#1c1c1e]'
              }`}
            >
              {docs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title || d.filename}
                </option>
              ))}
            </select>
          ) : (
            <span className={`max-w-[140px] truncate text-[11px] ${mutedText}`}>
              {effectiveDocTitle}
            </span>
          )}

          <span className={`text-[10.5px] tabular-nums ${mutedText}`}>
            {visibleExcerpts.length} 卡
          </span>
        </div>

        <div className="relative flex flex-wrap items-center gap-1">
          {/* Multi-angle Recall Self-Test Controls (always available in full-page Mindmap; synced in Reader!) */}
          <button
            type="button"
            disabled={visibleExcerpts.length === 0}
            onClick={handleToggleRecall}
            className={`inline-flex h-[26px] items-center gap-1 rounded-[7px] px-2 text-[11px] font-medium transition-colors disabled:opacity-35 ${
              effRecallMode
                ? 'updf-ai-btn'
                : isDark
                  ? 'bg-white/[0.07] text-[#e5e5ea] hover:bg-white/[0.13]'
                  : 'bg-black/[0.06] text-[#1c1c1e] hover:bg-black/[0.1]'
            }`}
          >
            {effRecallMode ? <EyeOff size={11.5} /> : <Eye size={11.5} />}
            <span>{effRecallMode ? '自测中' : '回忆自测'}</span>
          </button>

          {effRecallMode && (
            <>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setRecallSettingsOpen((v) => !v)}
                  className={`inline-flex h-[26px] items-center gap-1 rounded-[7px] px-2 text-[11px] font-medium transition-colors ${
                    recallSettingsOpen
                      ? 'updf-ai-btn'
                      : isDark
                        ? 'bg-white/[0.08] text-[#e5e5ea] hover:bg-white/[0.15]'
                        : 'bg-black/[0.06] text-[#1c1c1e] hover:bg-black/[0.11]'
                  }`}
                >
                  <SlidersHorizontal size={11} />
                  <span>自测设置</span>
                </button>
                <RecallSettingsPopover
                  open={recallSettingsOpen}
                  config={effRecallConfig}
                  isDark={isDark}
                  onChange={handlePatchRecallConfig}
                  onResetAllCovers={handleResetAllCovers}
                  onClose={() => setRecallSettingsOpen(false)}
                  alignClass="right-0 top-[calc(100%+6px)]"
                />
              </div>
              <button
                type="button"
                onClick={handleResetAllCovers}
                data-tip="全部盖回"
                className={`inline-flex h-[26px] items-center gap-1 rounded-[7px] px-2 text-[11px] font-medium ${
                  isDark
                    ? 'bg-white/[0.07] text-[#e5e5ea] hover:bg-white/[0.13]'
                    : 'bg-black/[0.06] text-[#1c1c1e] hover:bg-black/[0.1]'
                }`}
              >
                <RotateCcw size={11} />
              </button>
            </>
          )}

          <button
            type="button"
            disabled={visibleExcerpts.length === 0}
            onClick={() => {
              const pool = visibleExcerpts.filter(
                (e) =>
                  !effRecallConfig.colorFilter ||
                  e.color.toLowerCase() === effRecallConfig.colorFilter.toLowerCase()
              );
              const list = pool.length > 0 ? pool : visibleExcerpts;
              if (list.length === 0) return;
              const picked = list[Math.floor(Math.random() * list.length)];
              triggerFeynman({
                excerpt: picked,
                children: getChildrenRecursive(picked.id, childrenMap),
              });
            }}
            className={`inline-flex h-[26px] items-center gap-1 rounded-[7px] px-2 text-[11px] font-medium transition-colors disabled:opacity-35 ${
              isDark
                ? 'bg-[#7463ff]/18 text-[#c9c1ff] hover:bg-[#7463ff]/28'
                : 'bg-[#6d5dfc]/12 text-[#5b4ce8] hover:bg-[#6d5dfc]/20'
            }`}
          >
            <PenTool size={11} />
            <span>费曼抽考</span>
          </button>

          {onSendToMarkdownNote && (
            <button
              type="button"
              disabled={visibleExcerpts.length === 0}
              onClick={() => {
                const md = exportMindmapExcerptsToMarkdown(rootTitle, visibleExcerpts);
                onSendToMarkdownNote({ scope, markdown: md });
              }}
              className={`inline-flex h-[26px] items-center gap-1 rounded-[7px] px-2 text-[11px] font-medium transition-colors disabled:opacity-35 ${
                isDark
                  ? 'bg-white/[0.07] text-[#e5e5ea] hover:bg-white/[0.13]'
                  : 'bg-black/[0.06] text-[#1c1c1e] hover:bg-black/[0.1]'
              }`}
            >
              <FilePenLine size={11.5} />
              <span>转 Markdown</span>
            </button>
          )}
          <button
            type="button"
            disabled={visibleExcerpts.length === 0}
            onClick={() => void handleExportMd(false)}
            className={`inline-flex h-[26px] items-center gap-1 rounded-[7px] px-2 text-[11px] font-medium transition-colors disabled:opacity-35 ${
              isDark
                ? 'bg-white/[0.07] text-[#e5e5ea] hover:bg-white/[0.13]'
                : 'bg-black/[0.06] text-[#1c1c1e] hover:bg-black/[0.1]'
            }`}
          >
            {mdCopied ? <Check size={11.5} className="text-emerald-400" /> : <Copy size={11.5} />}
            <span>{mdCopied ? '已复制' : '复制 MD'}</span>
          </button>
          <button
            type="button"
            disabled={visibleExcerpts.length === 0}
            onClick={() => void handleExportMd(true)}
            className="updf-ai-btn inline-flex h-[26px] items-center gap-1 rounded-[7px] px-2 text-[11px] font-medium disabled:opacity-35"
          >
            <Download size={11.5} />
            <span>导出 .md</span>
          </button>
          {!isFull && onToggleWide && (
            <button
              type="button"
              data-tip={expandedWide ? '收窄侧栏' : '分屏横向脑图'}
              onClick={onToggleWide}
              className={`inline-flex h-[26px] items-center gap-1 rounded-[7px] px-2 text-[11px] font-medium transition-colors ${
                expandedWide
                  ? 'updf-ai-btn'
                  : isDark
                    ? 'bg-white/[0.07] text-[#e5e5ea] hover:bg-white/[0.13]'
                    : 'bg-black/[0.06] text-[#1c1c1e] hover:bg-black/[0.1]'
              }`}
            >
              {expandedWide ? <Minimize2 size={11.5} /> : <Columns2 size={11.5} />}
              <span>{expandedWide ? '收窄' : '分屏'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Active Auto-Attach Parent Banner */}
      {activeParentCard && onSetActiveParent && (
        <div
          className={`flex shrink-0 items-center justify-between gap-2 border-b px-3.5 py-1.5 text-[11.5px] ${
            isDark
              ? 'border-[#7463ff]/25 bg-[#7463ff]/12 text-[#d2ccff]'
              : 'border-[#6d5dfc]/20 bg-[#6d5dfc]/8 text-[#4c3ed6]'
          }`}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Pin size={11.5} className="shrink-0" />
            <span className="truncate">
              新标注将自动挂在「{activeParentCard.title || activeParentCard.text}」下
            </span>
          </span>
          <button
            type="button"
            onClick={() => onSetActiveParent(null)}
            className="shrink-0 rounded px-1.5 py-0.5 text-[10.5px] hover:bg-black/10 dark:hover:bg-white/10"
          >
            恢复顶层
          </button>
        </div>
      )}

      {/* Dot-Grid Visual Mindmap Canvas */}
      <div className="min-h-0 flex-1 overflow-auto p-4 sm:p-5" style={dotGridStyle}>
        {useHorizontalBoard ? (
          /* HORIZONTAL VISUAL MINDMAP BOARD (works right beside PDF in split-screen!) */
          <div className="inline-flex min-w-full items-start gap-7 pb-12">
            {/* Root Node */}
            <div
              onDragOver={(e) => {
                if (!draggingId) return;
                e.preventDefault();
                if (dropTargetId !== 'ROOT') setDropTargetId('ROOT');
              }}
              onDragLeave={() => {
                if (dropTargetId === 'ROOT') setDropTargetId(null);
              }}
              onDrop={(e) => void handleCardDrop('ROOT', e)}
              className={`sticky top-4 w-[210px] shrink-0 rounded-[14px] border p-3.5 transition-all ${
                dropTargetId === 'ROOT'
                  ? 'border-[#7463ff] bg-[#7463ff]/15'
                  : isDark
                    ? 'border-white/[0.12] bg-[#26262e] shadow-lg'
                    : 'border-black/[0.08] bg-white shadow-md'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <span className="updf-ai-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px]">
                  <Network size={15} />
                </span>
                <div className="min-w-0">
                  <div className="text-[10px] font-medium text-[#7463ff]">{rootBadge}</div>
                  <div className="line-clamp-2 text-[13.5px] font-semibold leading-snug">
                    {rootTitle || '研学脑图'}
                  </div>
                </div>
              </div>
              <div className={`mt-2 text-[11px] tabular-nums ${mutedText}`}>
                {rootNodes.length} 主分支 · {visibleExcerpts.length} 卡片
              </div>
              <div className={`mt-2 text-[11px] leading-relaxed ${mutedText}`}>
                边读 PDF 边实时生图；拖拽卡片叠放建层级，点「变闪卡」考标题藏内容。
              </div>
            </div>

            {/* Horizontal Root Branches */}
            {rootNodes.length === 0 ? (
              <div
                className={`flex max-w-md flex-col items-center justify-center rounded-[16px] border border-dashed px-8 py-14 text-center ${
                  isDark ? 'border-white/[0.12] bg-[#1e1e23]/80 text-[#8e8e93]' : 'border-black/[0.12] bg-white/80 text-[#6e6e73]'
                }`}
              >
                <Sparkles size={24} className="mb-2 opacity-55" />
                <div className="text-[13.5px] font-medium">暂无脑图卡片</div>
                <div className="mt-1 text-[12px] leading-relaxed opacity-85">
                  在左侧 PDF 划选文字并点「标题」或「正文」标色，脑图卡片会立刻在这里横向展开。
                </div>
              </div>
            ) : (
              <div className={`relative space-y-5 border-l-2 pl-6 ${branchLineCol}`}>
                {rootNodes.map((node) => (
                  <div key={node.id} className="relative">
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute -left-6 top-6 w-6 border-t-2 ${branchLineCol}`}
                    />
                    {renderNodeCard(node, 0)}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          /* COMPACT SIDE-BY-SIDE MINDMAP CANVAS INSIDE READER */
          <div>
            <div
              onDragOver={(e) => {
                if (!draggingId) return;
                e.preventDefault();
                if (dropTargetId !== 'ROOT') setDropTargetId('ROOT');
              }}
              onDragLeave={() => {
                if (dropTargetId === 'ROOT') setDropTargetId(null);
              }}
              onDrop={(e) => void handleCardDrop('ROOT', e)}
              className={`mb-3 flex items-center gap-2.5 rounded-[12px] border px-3 py-2.5 transition-all ${
                dropTargetId === 'ROOT'
                  ? 'border-[#7463ff] bg-[#7463ff]/15'
                  : isDark
                    ? 'border-white/[0.1] bg-[#282830]'
                    : 'border-black/[0.08] bg-white shadow-xs'
              }`}
            >
              <span className="updf-ai-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px]">
                <Network size={14} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-medium text-[#7463ff]">{rootBadge}</span>
                  <span className="truncate text-[13px] font-semibold">{rootTitle}</span>
                </div>
                <div className={`text-[10.5px] ${mutedText}`}>
                  点右上角「分屏」可边看 PDF 边展宽横向脑图
                </div>
              </div>
            </div>

            {rootNodes.length === 0 ? (
              <div
                className={`rounded-[14px] border border-dashed px-4 py-10 text-center ${
                  isDark ? 'border-white/[0.1] bg-[#1e1e23]/70 text-[#8e8e93]' : 'border-black/[0.1] bg-white/75 text-[#6e6e73]'
                }`}
              >
                <Sparkles size={22} className="mx-auto mb-2 opacity-50" />
                <div className="text-[12.5px] font-medium">选中 PDF 文字并标色，脑图卡片自动长在这里</div>
                <div className="mt-2 flex items-center justify-center gap-1.5">
                  {ZOTERO_COLORS.map((c) => (
                    <span
                      key={c.hex}
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: c.hex }}
                    />
                  ))}
                </div>
                <div className="mt-2 text-[11px] leading-relaxed opacity-80">
                  选字时点「标题」或「正文」再点色点即可入图；拖拽卡片可自由调整父子层级。
                </div>
              </div>
            ) : (
              <div className={`ml-3.5 space-y-2.5 border-l-2 pl-4 ${branchLineCol}`}>
                {rootNodes.map((node) => renderNodeCard(node, 0))}
              </div>
            )}
          </div>
        )}
      </div>
      {/* Standalone Mindmap AI Hint Popover & Feynman Modal */}
      {!controlledOpenHint && (
        <RecallHintPopover
          target={localHintTarget}
          isDark={isDark}
          onClose={() => setLocalHintTarget(null)}
          onRevealTarget={
            localHintTarget
              ? () => {
                  if (localHintTarget.kind === 'branch') {
                    handleRevealBranch(localHintTarget.excerpt.id);
                  } else {
                    handleRevealCard(localHintTarget.excerpt.id);
                  }
                }
              : undefined
          }
          onLaunchFeynman={
            localHintTarget
              ? () =>
                  setLocalFeynmanTarget({
                    excerpt: localHintTarget.excerpt,
                    children: localHintTarget.children,
                  })
              : undefined
          }
        />
      )}

      {!controlledOpenFeynman && (
        <FeynmanTestModal
          target={localFeynmanTarget}
          isDark={isDark}
          onClose={() => setLocalFeynmanTarget(null)}
          onNextRandom={() => {
            const pool = visibleExcerpts.filter(
              (e) =>
                e.id !== localFeynmanTarget?.excerpt.id &&
                (!effRecallConfig.colorFilter ||
                  e.color.toLowerCase() === effRecallConfig.colorFilter.toLowerCase())
            );
            const list = pool.length > 0 ? pool : visibleExcerpts;
            if (list.length === 0) return;
            const picked = list[Math.floor(Math.random() * list.length)];
            setLocalFeynmanTarget({
              excerpt: picked,
              children: getChildrenRecursive(picked.id, childrenMap),
            });
          }}
          onRateFsrs={onRateExcerptFsrs}
        />
      )}
    </div>
  );
}
