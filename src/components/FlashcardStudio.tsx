import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Edit3,
  FileUp,
  Image as ImageIcon,
  Layers,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BacklinkAnchor,
  Excerpt,
  Flashcard,
  FlashcardType,
  OcclusionBox,
  UiTheme,
} from '../../shared/types';
import { createInitialSm2, parseClozeText } from '../utils/sm2';
import { parseImportedFlashcards, type ParsedImportCard } from '../utils/flashcardImport';

export interface FlashcardStudioProps {
  studySetId: string;
  theme: UiTheme;
  flashcards: Flashcard[];
  draftFromExcerpt: Excerpt | null;
  onClearDraft: () => void;
  onCreateCard: (payload: Omit<Flashcard, 'id' | 'studySetId' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  onBatchImportCards?: (cards: ParsedImportCard[]) => Promise<number>;
  onUpdateCard: (cardId: string, patch: Partial<Flashcard>) => Promise<void>;
  onDeleteCard: (cardId: string) => Promise<void>;
  onJumpToAnchor: (anchor: BacklinkAnchor, excerptId?: string) => void;
  onStartReview: () => void;
}

/* ---------------------------------- theme --------------------------------- */

interface ThemeTokens {
  shell: string;
  header: string;
  card: string;
  cardHover: string;
  border: string;
  divider: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  input: string;
  inputFocus: string;
  chip: string;
  chipHover: string;
  chipActive: string;
  primary: string;
  primaryDisabled: string;
  primaryText: string;
  ghostHover: string;
  badge: string;
  dangerText: string;
  dangerHover: string;
  toast: string;
  toastText: string;
  toastError: string;
  toastErrorText: string;
}

function buildTokens(theme: UiTheme): ThemeTokens {
  if (theme === 'dark') {
    return {
      shell: 'bg-transparent',
      header: 'bg-transparent',
      card: 'updf-tile-dark text-[#f2f2f7]',
      cardHover: 'hover:border-white/15',
      border: 'border-white/[0.08]',
      divider: 'border-white/[0.07]',
      text: 'text-[#f2f2f7]',
      textSecondary: 'text-[#c7c7cc]',
      textMuted: 'text-[#8e8e93]',
      input: 'bg-[#242428] border-white/[0.1] text-[#f2f2f7] placeholder:text-[#6e6e73]',
      inputFocus: 'focus:border-[#3b82f6]',
      chip: 'bg-white/[0.07] border-white/[0.09] text-[#d1d1d6]',
      chipHover: 'hover:bg-white/[0.12]',
      chipActive: 'bg-[#3b82f6]/20 border-[#3b82f6]/50 text-[#93c5fd]',
      primary: 'bg-[#3b82f6] text-white hover:bg-[#2563eb]',
      primaryDisabled: 'disabled:cursor-not-allowed disabled:opacity-45',
      primaryText: 'text-white',
      ghostHover: 'hover:bg-white/[0.08]',
      badge: 'bg-white/[0.07] border-white/[0.08] text-[#c7c7cc]',
      dangerText: 'text-rose-400',
      dangerHover: 'hover:bg-rose-500/15',
      toast: 'updf-glass-pill-dark',
      toastText: 'text-[#f2f2f7]',
      toastError: 'bg-[#2d1c1c] border-[#5c2b2b]',
      toastErrorText: 'text-[#fca5a5]',
    };
  }
  return {
    shell: 'bg-transparent',
    header: 'bg-transparent',
    card: 'updf-tile-light text-[#1c1c1e]',
    cardHover: 'hover:shadow-[0_4px_14px_rgba(0,0,0,0.07)]',
    border: 'border-black/[0.06]',
    divider: 'border-black/[0.05]',
    text: 'text-[#1c1c1e]',
    textSecondary: 'text-[#48484a]',
    textMuted: 'text-[#8e8e93]',
    input: 'bg-white border-black/[0.08] text-[#1c1c1e] placeholder:text-[#98989d]',
    inputFocus: 'focus:border-[#3b82f6]',
    chip: 'bg-white border-black/[0.06] text-[#48484a]',
    chipHover: 'hover:bg-white/80',
    chipActive: 'bg-[#1c1c1e] border-[#1c1c1e] text-white',
    primary: 'bg-[#1c1c1e] text-white hover:bg-[#333336]',
    primaryDisabled: 'disabled:cursor-not-allowed disabled:opacity-45',
    primaryText: 'text-white',
    ghostHover: 'hover:bg-black/[0.05]',
    badge: 'bg-black/[0.04] border-transparent text-[#636366]',
    dangerText: 'text-rose-600',
    dangerHover: 'hover:bg-rose-50',
    toast: 'updf-glass-pill-light',
    toastText: 'text-[#1c1c1e]',
    toastError: 'bg-[#fff5f5] border-[#e5c2c2]',
    toastErrorText: 'text-[#9b2c2c]',
  };
}

const TYPE_META: Record<FlashcardType, { label: string; cls: string; dot: string }> = {
  qa: {
    label: '问答',
    cls: 'bg-black/[0.04] text-[#424245] border-black/10',
    dot: 'bg-[#2ea8e5]',
  },
  cloze: {
    label: '填空',
    cls: 'bg-black/[0.04] text-[#424245] border-black/10',
    dot: 'bg-[#5fb236]',
  },
  occlusion: {
    label: '遮挡',
    cls: 'bg-black/[0.04] text-[#424245] border-black/10',
    dot: 'bg-[#d97706]',
  },
};

/* -------------------------------- utilities ------------------------------- */

const DAY_MS = 24 * 60 * 60 * 1000;

function isDue(card: Flashcard, now: number): boolean {
  return card.sm2.dueAt <= now;
}

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function sanitizeBox(x: number, y: number, w: number, h: number): { x: number; y: number; w: number; h: number } {
  let nx = clamp01(x);
  let ny = clamp01(y);
  let nw = clamp01(w);
  let nh = clamp01(h);
  if (nx + nw > 1) nw = Math.max(0, 1 - nx);
  if (ny + nh > 1) nh = Math.max(0, 1 - ny);
  nx = Math.max(0, Math.min(nx, 1 - nw));
  ny = Math.max(0, Math.min(ny, 1 - nh));
  return { x: nx, y: ny, w: nw, h: nh };
}

function formatDueLabel(dueAt: number, now: number): { text: string; due: boolean } {
  if (dueAt <= now) return { text: '今日到期', due: true };
  const days = Math.round((dueAt - now) / DAY_MS);
  if (days <= 1) return { text: '明天', due: false };
  if (days < 30) return { text: `${days} 天后`, due: false };
  if (days < 365) return { text: `${(days / 30).toFixed(1)} 个月后`, due: false };
  return { text: `${(days / 365).toFixed(1)} 年后`, due: false };
}

/** Find the {{...}} cloze token enclosing a caret index (for replacing a selected cloze). */
function findClozeTokenAt(text: string, pos: number): { start: number; end: number } | null {
  const re = /\{\{.*?\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (pos >= start && pos < end) return { start, end };
  }
  return null;
}

/**
 * Wrap the selected span as a cloze deletion. If the selection already sits inside an existing
 * `{{...}}` token, that existing token is replaced instead of being wildly nested.
 */
function wrapSelectionAsCloze(
  text: string,
  start: number,
  end: number,
  hint?: string
): { next: string; caret: number } | null {
  const s = Math.max(0, Math.min(start, text.length));
  const e = Math.max(0, Math.min(end, text.length));
  if (e <= s) return null;
  const token = findClozeTokenAt(text, s);
  const wrapStart = token ? token.start : s;
  const wrapEnd = token ? Math.min(text.length, Math.max(token.end, e)) : e;
  let inner: string;
  let existingHint: string | undefined;
  if (token) {
    // Recover the inner answer and any `hint` already declared inside the existing token
    const raw = text.slice(wrapStart, wrapEnd);
    const match = raw.match(/^\{\{(?:c\d+::)?([^}:]*?)(?:::([^}]+?))?\}\}$/);
    inner = match ? match[1] : raw.replace(/^\{\{|c\d+::|\}\}$/g, '');
    existingHint = match ? match[2] : undefined;
  } else {
    inner = text.slice(s, e);
  }
  const useHint = hint ?? existingHint;
  const replacement = useHint ? `{{c1::${inner}::${useHint}}}` : `{{c1::${inner}}}`;
  const next = text.slice(0, wrapStart) + replacement + text.slice(wrapEnd);
  return { next, caret: wrapStart + replacement.length };
}

/* --------------------------- Occlusion board ------------------------------ */

function OcclusionBoard({
  imageUrl,
  occlusions,
  theme,
  editable,
  onChange,
  revealedKeys,
  onRevealToggle,
}: {
  imageUrl?: string;
  occlusions: OcclusionBox[];
  theme: UiTheme;
  editable: boolean;
  onChange?: (next: OcclusionBox[]) => void;
  revealedKeys?: ReadonlySet<string>;
  onRevealToggle?: (boxId: string) => void;
}) {
  const boardRef = useRef<HTMLDivElement | null>(null);
  const [draft, setDraft] = useState<{ startX: number; startY: number; x: number; y: number; w: number; h: number } | null>(null);
  const drawingRef = useRef(false);
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null);

  const dark = theme === 'dark';
  const amberStroke = dark ? '#fbbf24' : '#d97706';
  const amberFill = dark ? 'rgba(251, 191, 36, 0.24)' : 'rgba(245, 158, 11, 0.22)';

  const getPoint = (e: ReactPointerEvent<HTMLElement>) => {
    const rect = boardRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    return {
      x: clamp01((e.clientX - rect.left) / rect.width),
      y: clamp01((e.clientY - rect.top) / rect.height),
    };
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!editable) return;
    if (e.button !== 0 && e.pointerType !== 'pen') return;
    const p = getPoint(e);
    if (!p) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    setSelectedBoxId(null);
    setDraft({ startX: p.x, startY: p.y, x: p.x, y: p.y, w: 0, h: 0 });
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!editable || !drawingRef.current || !draft) return;
    const p = getPoint(e);
    if (!p) return;
    const x = Math.min(draft.startX, p.x);
    const y = Math.min(draft.startY, p.y);
    const w = Math.abs(p.x - draft.startX);
    const h = Math.abs(p.y - draft.startY);
    setDraft({ ...draft, x, y, w, h });
  };

  const finishDrawing = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const d = draft;
    setDraft(null);
    if (!d || !onChange) return;
    if (d.w < 0.012 || d.h < 0.012) return;
    const box = sanitizeBox(d.x, d.y, d.w, d.h);
    if (box.w < 0.012 || box.h < 0.012) return;
    onChange([...occlusions, { id: uid('occ'), x: box.x, y: box.y, w: box.w, h: box.h }]);
  };

  const handleRemoveBox = (boxId: string) => {
    if (!onChange) return;
    onChange(occlusions.filter((b) => b.id !== boxId));
    setSelectedBoxId((cur) => (cur === boxId ? null : cur));
  };

  const handleClear = () => {
    if (!onChange) return;
    onChange([]);
    setSelectedBoxId(null);
  };

  const handleBoardClick = (_e: ReactMouseEvent<HTMLDivElement>) => {
    if (editable) setSelectedBoxId(null);
  };

  return (
    <div>
      <div
        ref={boardRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrawing}
        onPointerCancel={finishDrawing}
        onClick={handleBoardClick}
        className={`relative w-full overflow-hidden rounded-lg border ${
          editable ? 'cursor-crosshair select-none' : ''
        } ${dark ? 'border-slate-600 bg-slate-950' : 'border-[#e0dacd] bg-[#fbfaf7]'}`}
        style={{ touchAction: editable ? 'none' : 'auto' }}
      >
        {imageUrl ? (
          <img
            src={imageUrl}
            alt="卡片配图"
            draggable={false}
            className="block w-full select-none"
            style={{ pointerEvents: 'none' }}
          />
        ) : (
          <div className="flex h-40 items-center justify-center gap-2 px-4 text-center text-xs text-slate-400">
            <ImageIcon className="h-4 w-4 shrink-0" />
            尚未设置图片，请在下方粘贴图片地址或从摘录切片生成
          </div>
        )}

        {/* Committed occlusion boxes */}
        {occlusions.map((box, index) => {
          const isSelected = selectedBoxId === box.id;
          const isRevealed = revealedKeys?.has(box.id) ?? false;
          return (
            <div
              key={box.id}
              onClick={(e) => {
                e.stopPropagation();
                if (editable) {
                  setSelectedBoxId((cur) => (cur === box.id ? null : box.id));
                } else {
                  onRevealToggle?.(box.id);
                }
              }}
              title={editable ? '点击选中后可删除' : isRevealed ? '点击重新遮挡' : '点击偷看'}
              style={{
                left: `${box.x * 100}%`,
                top: `${box.y * 100}%`,
                width: `${box.w * 100}%`,
                height: `${box.h * 100}%`,
                backgroundColor: isRevealed ? 'transparent' : amberFill,
                borderColor: amberStroke,
                boxShadow: isSelected ? `0 0 0 2px ${amberStroke}` : undefined,
                borderStyle: isRevealed ? 'dashed' : 'solid',
                cursor: editable ? 'pointer' : 'help',
              }}
              className="group absolute z-10 rounded-sm border-2 backdrop-blur-[1px] transition-colors"
            >
              <span
                style={{ backgroundColor: amberStroke, color: dark ? '#0f172a' : '#ffffff' }}
                className="pointer-events-none absolute -left-1.5 -top-1.5 flex h-4 min-w-[1rem] items-center justify-center rounded-full px-1 text-[9px] font-bold leading-none"
              >
                {index + 1}
              </span>
              {editable && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleRemoveBox(box.id);
                  }}
                  style={{ backgroundColor: amberStroke, color: dark ? '#0f172a' : '#ffffff' }}
                  className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full opacity-90 hover:opacity-100"
                  aria-label={`删除遮挡框 ${index + 1}`}
                  title="删除此遮挡框"
                >
                  <X className="h-2.5 w-2.5" strokeWidth={3} />
                </button>
              )}
            </div>
          );
        })}

        {/* Live drawing rectangle */}
        {draft && (
          <div
            style={{
              left: `${draft.x * 100}%`,
              top: `${draft.y * 100}%`,
              width: `${draft.w * 100}%`,
              height: `${draft.h * 100}%`,
              borderColor: amberStroke,
              backgroundColor: amberFill,
            }}
            className="pointer-events-none absolute z-20 rounded-sm border-2 border-dashed"
          />
        )}
      </div>

      {editable && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <span className={`text-[11px] ${dark ? 'text-slate-400' : 'text-slate-500'}`}>
            {occlusions.length > 0
              ? `已绘制 ${occlusions.length} 个遮挡框 · 拖拽可继续添加`
              : '在图片上按住拖拽，画出需要遮挡的区域'}
          </span>
          {occlusions.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              className={`ml-auto inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] ${
                dark
                  ? 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                  : 'border-[#e0dacd] bg-white text-slate-600 hover:bg-[#f5f2ea]'
              }`}
            >
              <RotateCcw className="h-3 w-3" />
              清空重画
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/* ----------------------------- Cloze preview ------------------------------ */

function ClozePreview({ text, theme, showAnswer }: { text: string; theme: UiTheme; showAnswer: boolean }) {
  const dark = theme === 'dark';
  const segments = parseClozeText(text);
  const hasCloze = segments.some((s) => s.isCloze);
  if (!text.trim()) {
    return (
      <p className={`text-xs italic ${dark ? 'text-slate-500' : 'text-slate-400'}`}>
        在上方输入文字后，选中需要挖空的部分再点击「设为挖空」。
      </p>
    );
  }
  return (
    <p className="text-[13px] leading-relaxed">
      {segments.map((seg, i) =>
        seg.isCloze ? (
          <span
            key={i}
            className={`mx-0.5 inline-flex items-baseline rounded px-1 font-semibold ${
              showAnswer
                ? dark
                  ? 'bg-emerald-400/20 text-emerald-200'
                  : 'bg-emerald-100 text-emerald-800'
                : dark
                  ? 'bg-slate-600 text-transparent select-none'
                  : 'bg-slate-300 text-transparent select-none'
            }`}
            title={seg.hint ? `提示：${seg.hint}` : undefined}
          >
            {showAnswer ? seg.text : seg.hint || '挖空'}
            {!showAnswer && seg.hint && (
              <span className={`ml-1 text-[10px] font-normal ${dark ? 'text-slate-300' : 'text-slate-500'}`}>
                ({seg.hint})
              </span>
            )}
          </span>
        ) : (
          <span key={i}>{seg.text}</span>
        )
      )}
      {!hasCloze && (
        <span className={`ml-2 text-[10px] ${dark ? 'text-amber-300' : 'text-amber-600'}`}>
          （尚无挖空，选中文字后点击「设为挖空」）
        </span>
      )}
    </p>
  );
}

/* ------------------------------- Main panel -------------------------------- */

type DueMode = 'all' | 'due' | 'future';

export default function FlashcardStudio({
  studySetId,
  theme,
  flashcards,
  draftFromExcerpt,
  onClearDraft,
  onCreateCard,
  onBatchImportCards,
  onUpdateCard,
  onDeleteCard,
  onJumpToAnchor,
  onStartReview,
}: FlashcardStudioProps) {
  const t = buildTokens(theme);
  const dark = theme === 'dark';
  const now = Date.now();

  const [editorOpen, setEditorOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importRaw, setImportRaw] = useState('');
  const [importTag, setImportTag] = useState('NotebookLM');
  const [importing, setImporting] = useState(false);
  const importFileRef = useRef<HTMLInputElement | null>(null);

  const parsedImportCards = useMemo(
    () => parseImportedFlashcards(importRaw, importTag.trim() || 'NotebookLM'),
    [importRaw, importTag]
  );

  const handleImportFileChange = async (file?: File) => {
    if (!file) return;
    try {
      const text = await file.text();
      setImportRaw(text);
    } catch {
      // ignore
    }
  };

  const handleConfirmImport = async () => {
    if (!onBatchImportCards || parsedImportCards.length === 0 || importing) return;
    setImporting(true);
    try {
      const count = await onBatchImportCards(parsedImportCards);
      if (count > 0) {
        setImportRaw('');
        setImportOpen(false);
      }
    } finally {
      setImporting(false);
    }
  };
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingSource, setEditingSource] = useState<{ anchors: BacklinkAnchor[]; excerptId?: string } | null>(null);

  const [type, setType] = useState<FlashcardType>('qa');
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [occlusions, setOcclusions] = useState<OcclusionBox[]>([]);
  const [tagsInput, setTagsInput] = useState('');
  const [clozeHint, setClozeHint] = useState('');
  const [previewReveal, setPreviewReveal] = useState(false);

  const [saving, setSaving] = useState(false);
  const [deletingIds, setDeletingIds] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; isError?: boolean } | null>(null);

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | FlashcardType>('all');
  const [dueMode, setDueMode] = useState<DueMode>('all');

  const frontRef = useRef<HTMLTextAreaElement | null>(null);
  const backRef = useRef<HTMLTextAreaElement | null>(null);
  const clozeRef = useRef<HTMLTextAreaElement | null>(null);
  const lastDraftExcerptId = useRef<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(id);
  }, [toast]);

  const dueCount = useMemo(() => flashcards.filter((c) => isDue(c, now)).length, [flashcards, now]);

  useEffect(() => {
    if (!draftFromExcerpt) {
      lastDraftExcerptId.current = null;
      return;
    }
    if (lastDraftExcerptId.current === draftFromExcerpt.id) return;
    lastDraftExcerptId.current = draftFromExcerpt.id;
    setEditingId(null);
    setEditingSource({ anchors: [draftFromExcerpt.anchor], excerptId: draftFromExcerpt.id });
    setType(draftFromExcerpt.cropUrl ? 'occlusion' : 'qa');
    // Crop excerpts suggest an occlusion card; prefill the prompt from the excerpt text and keep
    // the user's own commentary as the answer/explanation.
    setFront(draftFromExcerpt.text || '');
    setBack(draftFromExcerpt.comment || '');
    setImageUrl(draftFromExcerpt.cropUrl || '');
    setOcclusions([]);
    setTagsInput(draftFromExcerpt.tags.join(', '));
    setClozeHint('');
    setPreviewReveal(false);
    setErrorMsg(null);
    setEditorOpen(true);
  }, [draftFromExcerpt]);

  const resetEditor = () => {
    setEditingId(null);
    setEditingSource(null);
    setType('qa');
    setFront('');
    setBack('');
    setImageUrl('');
    setOcclusions([]);
    setTagsInput('');
    setClozeHint('');
    setPreviewReveal(false);
    setErrorMsg(null);
    setEditorOpen(false);
  };

  const closeEditor = () => {
    if (saving) return;
    resetEditor();
    if (draftFromExcerpt) {
      lastDraftExcerptId.current = null;
      onClearDraft();
    }
  };

  const openNewEditor = () => {
    setEditingId(null);
    setEditingSource(null);
    setType('qa');
    setFront('');
    setBack('');
    setImageUrl('');
    setOcclusions([]);
    setTagsInput('');
    setClozeHint('');
    setPreviewReveal(false);
    setErrorMsg(null);
    setEditorOpen(true);
  };

  const openEditCard = (card: Flashcard) => {
    setEditingId(card.id);
    setEditingSource({ anchors: card.anchors, excerptId: card.excerptId });
    setType(card.type);
    setFront(card.front);
    setBack(card.back);
    setImageUrl(card.imageUrl ?? '');
    setOcclusions(card.occlusions ? card.occlusions.map((b) => ({ ...b })) : []);
    setTagsInput(card.tags.join(', '));
    setClozeHint('');
    setPreviewReveal(false);
    setErrorMsg(null);
    setEditorOpen(true);
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => frontRef.current?.focus());
    }
  };

  const handleSave = async () => {
    if (saving) return;
    setErrorMsg(null);
    const trimmedFront = front.trim();
    const trimmedBack = back.trim();
    if (!trimmedFront && type !== 'occlusion') {
      setErrorMsg(type === 'qa' ? '请填写卡片正面的问题' : '请填写挖空文本');
      return;
    }
    if (type === 'cloze' && !parseClozeText(trimmedFront).some((s) => s.isCloze)) {
      setErrorMsg('挖空卡至少需要一处挖空：选中文字后点击「设为挖空」。');
      return;
    }
    if (type === 'occlusion') {
      if (!imageUrl.trim()) {
        setErrorMsg('图片遮挡卡需要一张图片。');
        return;
      }
      if (occlusions.length === 0) {
        setErrorMsg('请先在图片上画出至少一个遮挡框。');
        return;
      }
    }
    const tags = tagsInput
      .split(/[,，\n]/)
      .map((s) => s.trim().replace(/^#/, ''))
      .filter(Boolean);

    setSaving(true);
    try {
      if (editingId) {
        const patch: Partial<Flashcard> = {
          type,
          front: trimmedFront,
          back: trimmedBack,
          imageUrl: imageUrl.trim() || undefined,
          occlusions: type === 'occlusion' ? occlusions : [],
          tags,
        };
        await onUpdateCard(editingId, patch);
        setToast({ msg: '卡片已更新' });
        resetEditor();
      } else {
        const payload: Omit<Flashcard, 'id' | 'studySetId' | 'createdAt' | 'updatedAt'> = {
          type,
          front: trimmedFront,
          back: trimmedBack,
          imageUrl: imageUrl.trim() || undefined,
          occlusions: type === 'occlusion' ? occlusions : undefined,
          excerptId: editingSource?.excerptId,
          anchors: editingSource?.anchors ?? [],
          tags,
          sm2: createInitialSm2(),
        };
        await onCreateCard(payload);
        setToast({ msg: '已创建新卡片' });
        resetEditor();
        if (draftFromExcerpt) {
          lastDraftExcerptId.current = null;
          onClearDraft();
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (cardId: string) => {
    if (deletingIds.includes(cardId)) return;
    setDeletingIds((prev) => [...prev, cardId]);
    try {
      await onDeleteCard(cardId);
      if (editingId === cardId) resetEditor();
      setToast({ msg: '卡片已删除' });
    } catch (err) {
      setToast({ msg: err instanceof Error ? err.message : '删除失败', isError: true });
    } finally {
      setDeletingIds((prev) => prev.filter((id) => id !== cardId));
    }
  };

  const applyClozeToSelection = () => {
    const el = clozeRef.current;
    if (!el) {
      setErrorMsg('请先切换到「挖空填空卡」并在文本框中选中文字。');
      return;
    }
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    const res = wrapSelectionAsCloze(front, start, end, clozeHint.trim() || undefined);
    if (!res) {
      setErrorMsg('请先在文本框中选中一段需要挖空的文字。');
      return;
    }
    setFront(res.next);
    setErrorMsg(null);
    window.requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(res.caret, res.caret);
    });
  };

  const filteredCards = useMemo(() => {
    const q = search.trim().toLowerCase();
    return flashcards.filter((card) => {
      if (typeFilter !== 'all' && card.type !== typeFilter) return false;
      if (dueMode === 'due' && !isDue(card, now)) return false;
      if (dueMode === 'future' && isDue(card, now)) return false;
      if (q) {
        const hay = [card.front, card.back, card.tags.join(' '), card.anchors.map((a) => a.docTitle).join(' ')]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [flashcards, typeFilter, dueMode, search, now]);

  const [revealedOcclusionIds, setRevealedOcclusionIds] = useState<string[]>([]);
  useEffect(() => {
    setRevealedOcclusionIds([]);
  }, [editingId, editorOpen]);
  const revealedOcclusionSet = useMemo(() => new Set(revealedOcclusionIds), [revealedOcclusionIds]);

  const toggleRevealBox = useCallback((boxId: string) => {
    setRevealedOcclusionIds((prev) => (prev.includes(boxId) ? prev.filter((x) => x !== boxId) : [...prev, boxId]));
  }, []);

  const inputCls = `w-full rounded-lg border px-2.5 py-2 text-xs outline-none ${t.input} ${t.inputFocus}`;
  const labelCls = `mb-1 block text-[11px] font-semibold ${t.textSecondary}`;

  return (
    <section className={`relative flex h-full min-h-0 flex-col ${t.shell} ${t.text}`}>
      {/* Header */}
      <header className={`shrink-0 border-b px-3 py-2.5 ${t.divider} ${t.header}`}>
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <Layers className="h-4 w-4 opacity-70" />
              <h2 className="truncate text-sm font-semibold">闪卡工坊</h2>
            </div>
            <p className={`mt-0.5 text-[11px] ${t.textMuted}`}>
              共{' '}
              <span className={`font-semibold tabular-nums ${t.text}`}>{flashcards.length}</span> 张 · 今日到期{' '}
              <span
                className={`font-semibold tabular-nums ${
                  dueCount > 0 ? (dark ? 'text-amber-300' : 'text-amber-600') : t.text
                }`}
              >
                {dueCount}
              </span>{' '}
              张
            </p>
          </div>
          {onBatchImportCards && (
            <button
              type="button"
              onClick={() => setImportOpen((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                importOpen ? 'updf-ai-btn border-transparent' : `${t.chip} ${t.chipHover}`
              }`}
            >
              <FileUp className="h-3.5 w-3.5" />
              导入 NotebookLM
            </button>
          )}
          <button
            type="button"
            onClick={editorOpen && !editingId ? closeEditor : openNewEditor}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${t.chip} ${t.chipHover}`}
          >
            {editorOpen && !editingId ? (
              <>
                <X className="h-3.5 w-3.5" />
                收起
              </>
            ) : (
              <>
                <Plus className="h-3.5 w-3.5" />
                新建
              </>
            )}
          </button>
          <button
            type="button"
            onClick={onStartReview}
            disabled={flashcards.length === 0}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${t.primary} ${t.primaryDisabled}`}
            title="进入 FSRS-7 记忆算法驱动的复习模式"
          >
            <Play className="h-3.5 w-3.5" />
            开始 FSRS 复习
          </button>
        </div>
      </header>

      {/* NotebookLM / CSV / JSON / Markdown Seamless Batch Importer */}
      {importOpen && onBatchImportCards && (
        <div
          className={`shrink-0 border-b px-3.5 py-3 ${t.divider} ${
            dark ? 'bg-[#1f1f25]' : 'bg-[#f6f6fa]'
          }`}
        >
          <input
            ref={importFileRef}
            type="file"
            accept=".csv,.tsv,.json,.md,.txt,text/csv,application/json,text/plain"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              void handleImportFileChange(f);
            }}
          />
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[12.5px] font-semibold">
                导入 NotebookLM 闪卡（支持 CSV / JSON / Markdown / Q&A 粘贴）
              </div>
              <div className={`text-[11px] ${t.textMuted}`}>
                在 NotebookLM 导出 CSV/JSON 文件拖进来，或直接复制问答粘贴到下方，自动识别并加入 FSRS 复习队列
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => importFileRef.current?.click()}
                className={`inline-flex items-center gap-1 rounded-[8px] border px-2.5 py-1 text-[11.5px] font-medium ${t.chip} ${t.chipHover}`}
              >
                <FileUp size={12.5} />
                选择导出文件
              </button>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className={`rounded-md p-1 ${t.textMuted} ${t.ghostHover}`}
              >
                <X size={14} />
              </button>
            </div>
          </div>

          <textarea
            value={importRaw}
            onChange={(e) => setImportRaw(e.target.value)}
            onDragOver={(e) => {
              e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) void handleImportFileChange(f);
            }}
            rows={4}
            placeholder={'直接把 NotebookLM 导出的 .csv / .json 拖到这里，或粘贴：\nQ: 什么是先验还原？\nA: 悬置自然态度，回溯意识构成……'}
            className={`${inputCls} resize-y font-mono text-[11.5px] leading-relaxed`}
          />

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className={`text-[11px] ${t.textMuted}`}>来源标签：</span>
              <input
                type="text"
                value={importTag}
                onChange={(e) => setImportTag(e.target.value)}
                className={`h-[26px] w-[120px] rounded-[7px] border px-2 text-[11.5px] outline-none ${t.input}`}
              />
              {parsedImportCards.length > 0 && (
                <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-emerald-500">
                  <Check size={12.5} />
                  已识别 {parsedImportCards.length} 张闪卡
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={parsedImportCards.length === 0 || importing}
              onClick={() => void handleConfirmImport()}
              className="updf-ai-btn inline-flex h-[30px] items-center gap-1.5 rounded-[8px] px-3.5 text-[12px] font-medium disabled:opacity-40"
            >
              {importing ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
              <span>
                {importing
                  ? '导入中…'
                  : `一键导入 ${parsedImportCards.length || ''} 张到 FSRS`}
              </span>
            </button>
          </div>

          {parsedImportCards.length > 0 && (
            <div className="mt-2.5 max-h-[140px] space-y-1 overflow-y-auto pr-1">
              {parsedImportCards.slice(0, 8).map((c, idx) => (
                <div
                  key={idx}
                  className={`flex items-start gap-2 rounded-[8px] border px-2.5 py-1.5 text-[11px] ${t.card}`}
                >
                  <span className={`shrink-0 tabular-nums ${t.textMuted}`}>{idx + 1}.</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{c.front}</div>
                    <div className={`truncate ${t.textMuted}`}>{c.back}</div>
                  </div>
                </div>
              ))}
              {parsedImportCards.length > 8 && (
                <div className={`text-center text-[10.5px] ${t.textMuted}`}>
                  还有 {parsedImportCards.length - 8} 张待导入…
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Editor */}
      {editorOpen && (
        <div
          className={`shrink-0 border-b px-3 py-3 ${t.divider} ${
            dark ? 'bg-slate-800/70' : 'bg-[#fbfaf7]'
          }`}
        >
          <div className="mb-2 flex items-center gap-2">
            <h3 className="text-xs font-semibold">
              {editingId ? '编辑闪卡' : draftFromExcerpt ? '从摘录新建闪卡' : '新建闪卡'}
            </h3>
            {draftFromExcerpt && !editingId && (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] ${
                  dark ? 'border-slate-600 bg-slate-900 text-slate-300' : 'border-[#e0dacd] bg-white text-slate-500'
                }`}
              >
                <Sparkles className="h-3 w-3" />
                来源：{draftFromExcerpt.anchor.docTitle} P.{draftFromExcerpt.anchor.page}
              </span>
            )}
            <button
              type="button"
              onClick={closeEditor}
              disabled={saving}
              className={`ml-auto rounded-md p-1 ${t.textSecondary} ${t.ghostHover} disabled:opacity-50`}
              aria-label="关闭编辑器"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Card type selector */}
          <div className="mb-2 grid grid-cols-3 gap-1.5">
            {(
              [
                { id: 'qa' as FlashcardType, label: '问答卡', desc: '正问背答' },
                { id: 'cloze' as FlashcardType, label: '挖空填空卡', desc: '{{c1::…}}' },
                { id: 'occlusion' as FlashcardType, label: '图片遮挡卡', desc: '画框遮挡' },
              ]
            ).map((opt) => {
              const active = type === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setType(opt.id);
                    setErrorMsg(null);
                  }}
                  className={`rounded-lg border px-2 py-1.5 text-left transition-colors ${
                    active ? t.chipActive : `${t.chip} ${t.chipHover}`
                  }`}
                >
                  <div className="text-[11px] font-semibold">{opt.label}</div>
                  <div className={`text-[10px] ${active ? 'opacity-70' : t.textMuted}`}>{opt.desc}</div>
                </button>
              );
            })}
          </div>

          <div className="space-y-2.5">
            {type === 'qa' && (
              <>
                <div>
                  <label className={labelCls} htmlFor="fc-front">
                    正面 · 问题
                  </label>
                  <textarea
                    id="fc-front"
                    ref={frontRef}
                    value={front}
                    onChange={(e) => setFront(e.target.value)}
                    rows={2}
                    placeholder="例如：FSRS 中「稳定性（Stability）」的定义是什么？"
                    className={`${inputCls} resize-y`}
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor="fc-back">
                    背面 · 答案
                  </label>
                  <textarea
                    id="fc-back"
                    value={back}
                    onChange={(e) => setBack(e.target.value)}
                    rows={2}
                    placeholder="写下对应答案与要点…"
                    className={`${inputCls} resize-y`}
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor="fc-img">
                    切片配图（可选）
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="fc-img"
                      value={imageUrl}
                      onChange={(e) => setImageUrl(e.target.value)}
                      placeholder="/api/studysets/…/crops/xxx.png"
                      className={inputCls}
                    />
                    {draftFromExcerpt?.cropUrl && imageUrl !== draftFromExcerpt.cropUrl && (
                      <button
                        type="button"
                        onClick={() => setImageUrl(draftFromExcerpt.cropUrl ?? '')}
                        className={`shrink-0 rounded-lg border px-2 py-1.5 text-[11px] ${t.chip} ${t.chipHover}`}
                      >
                        用摘录切片
                      </button>
                    )}
                  </div>
                  {imageUrl.trim() && (
                    <img
                      src={imageUrl}
                      alt="配图预览"
                      className={`mt-1.5 max-h-32 w-full rounded-lg border object-contain ${t.border} ${dark ? 'bg-slate-950' : 'bg-white'}`}
                    />
                  )}
                </div>
              </>
            )}

            {type === 'cloze' && (
              <>
                <div>
                  <div className="mb-1 flex flex-wrap items-center gap-1.5">
                    <label className={`text-[11px] font-semibold ${t.textSecondary}`} htmlFor="fc-cloze">
                      挖空文本
                    </label>
                    <span className={`text-[10px] ${t.textMuted}`}>
                      支持 {'{{c1::答案}}'} 或 {'{{c1::答案::提示}}'}
                    </span>
                  </div>
                  <textarea
                    id="fc-cloze"
                    ref={clozeRef}
                    value={front}
                    onChange={(e) => setFront(e.target.value)}
                    rows={3}
                    placeholder="例如：FSRS 的目标记忆留存率默认为 {{c1::0.9}}。"
                    className={`${inputCls} resize-y`}
                  />
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={applyClozeToSelection}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium ${
                        dark
                          ? 'border-amber-400/50 bg-amber-400/10 text-amber-200 hover:bg-amber-400/20'
                          : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                      }`}
                    >
                      <Sparkles className="h-3 w-3" />
                      将选中文字设为挖空 {'{{c1::...}}'}
                    </button>
                    <input
                      value={clozeHint}
                      onChange={(e) => setClozeHint(e.target.value)}
                      placeholder="挖空提示（可选）"
                      className={`w-36 rounded-md border px-2 py-1 text-[11px] outline-none ${t.input} ${t.inputFocus}`}
                    />
                  </div>
                </div>
                <div>
                  <div className="mb-1 flex items-center gap-1.5">
                    <span className={`text-[11px] font-semibold ${t.textSecondary}`}>实时预览</span>
                    <button
                      type="button"
                      onClick={() => setPreviewReveal((v) => !v)}
                      className={`ml-auto rounded-md border px-1.5 py-0.5 text-[10px] ${t.chip} ${t.chipHover}`}
                    >
                      {previewReveal ? '遮挡答案' : '显示答案'}
                    </button>
                  </div>
                  <div
                    className={`rounded-lg border px-2.5 py-2 ${
                      dark ? 'border-slate-700 bg-slate-900' : 'border-[#e7e2d8] bg-white'
                    }`}
                  >
                    <ClozePreview text={front} theme={theme} showAnswer={previewReveal} />
                  </div>
                </div>
                <div>
                  <label className={labelCls} htmlFor="fc-cloze-back">
                    补充说明（可选）
                  </label>
                  <textarea
                    id="fc-cloze-back"
                    value={back}
                    onChange={(e) => setBack(e.target.value)}
                    rows={2}
                    placeholder="翻面后显示的补充解释…"
                    className={`${inputCls} resize-y`}
                  />
                </div>
              </>
            )}

            {type === 'occlusion' && (
              <>
                <div>
                  <label className={labelCls} htmlFor="fc-occ-prompt">
                    遮挡卡提示语（可选）
                  </label>
                  <input
                    id="fc-occ-prompt"
                    value={front}
                    onChange={(e) => setFront(e.target.value)}
                    placeholder="例如：遮住以下关键术语并回忆其含义"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor="fc-occ-img">
                    图片地址 / 切片
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="fc-occ-img"
                      value={imageUrl}
                      onChange={(e) => setImageUrl(e.target.value)}
                      placeholder="/api/studysets/…/crops/xxx.png"
                      className={inputCls}
                    />
                    {draftFromExcerpt?.cropUrl && imageUrl !== draftFromExcerpt.cropUrl && (
                      <button
                        type="button"
                        onClick={() => setImageUrl(draftFromExcerpt.cropUrl ?? '')}
                        className={`shrink-0 rounded-lg border px-2 py-1.5 text-[11px] ${t.chip} ${t.chipHover}`}
                      >
                        用摘录切片
                      </button>
                    )}
                  </div>
                </div>
                <OcclusionBoard
                  imageUrl={imageUrl.trim() || undefined}
                  occlusions={occlusions}
                  theme={theme}
                  editable
                  onChange={setOcclusions}
                />
                <div>
                  <label className={labelCls} htmlFor="fc-occ-back">
                    答案说明（可选）
                  </label>
                  <textarea
                    id="fc-occ-back"
                    value={back}
                    onChange={(e) => setBack(e.target.value)}
                    rows={2}
                    placeholder="揭示被遮挡内容后的解释…"
                    className={`${inputCls} resize-y`}
                  />
                </div>
              </>
            )}

            <div>
              <label className={labelCls} htmlFor="fc-tags">
                标签（逗号分隔）
              </label>
              <input
                id="fc-tags"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="例如：FSRS, 记忆, 第3章"
                className={inputCls}
              />
            </div>

            {editingSource && editingSource.anchors.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <span className={`text-[10px] ${t.textMuted}`}>回链：</span>
                {editingSource.anchors.map((a, i) => (
                  <span key={`${a.docId}-${a.page}-${i}`} className={`rounded-full border px-1.5 py-0.5 text-[10px] ${t.badge}`}>
                    {a.docTitle} P.{a.page}
                  </span>
                ))}
              </div>
            )}

            {errorMsg && (
              <div
                className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                  dark ? 'border-rose-500/40 bg-rose-500/10 text-rose-200' : 'border-rose-200 bg-rose-50 text-rose-700'
                }`}
              >
                {errorMsg}
              </div>
            )}

            <div className="flex items-center justify-end gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={closeEditor}
                disabled={saving}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium ${t.textSecondary} ${t.ghostHover} disabled:opacity-50`}
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${t.primary} ${t.primaryDisabled}`}
              >
                {saving && (
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
                )}
                {editingId ? '保存修改' : '保存卡片'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className={`shrink-0 border-b px-3 py-2 ${t.divider}`}>
        <div className="relative">
          <Search className={`pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 ${t.textMuted}`} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索卡片内容或标签…"
            className={`w-full rounded-lg border py-1.5 pl-8 pr-2 text-xs outline-none ${t.input} ${t.inputFocus}`}
          />
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'all' as const, label: '全部类型' },
              { id: 'qa' as const, label: '问答' },
              { id: 'cloze' as const, label: '填空' },
              { id: 'occlusion' as const, label: '遮挡' },
            ]
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setTypeFilter(opt.id)}
              className={`rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                typeFilter === opt.id ? t.chipActive : `${t.chip} ${t.chipHover}`
              }`}
            >
              {opt.label}
            </button>
          ))}
          <span className="mx-1 h-3 w-px bg-current opacity-20" />
          <button
            type="button"
            onClick={() => setDueMode('all')}
            className={`rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${
              dueMode === 'all' ? t.chipActive : `${t.chip} ${t.chipHover}`
            }`}
          >
            全部
          </button>
          <button
            type="button"
            onClick={() => setDueMode('due')}
            className={`rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${
              dueMode === 'due' ? t.chipActive : `${t.chip} ${t.chipHover}`
            }`}
          >
            到期
          </button>
          <button
            type="button"
            onClick={() => setDueMode('future')}
            className={`rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${
              dueMode === 'future' ? t.chipActive : `${t.chip} ${t.chipHover}`
            }`}
          >
            未到期
          </button>
          <span className={`ml-auto text-[10px] tabular-nums ${t.textMuted}`}>
            {filteredCards.length} / {flashcards.length}
          </span>
        </div>
      </div>

      {/* Card list */}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2.5 py-2.5">
        {filteredCards.length === 0 ? (
          <div className={`flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-6 py-12 text-center ${t.border}`}>
            <div
              className={`flex h-11 w-11 items-center justify-center rounded-full ${
                dark ? 'bg-slate-800 text-slate-400' : 'bg-white text-slate-400'
              }`}
            >
              <Layers className="h-5 w-5" />
            </div>
            <p className={`text-xs font-medium ${t.textSecondary}`}>
              {flashcards.length === 0 ? '还没有闪卡' : '没有符合条件的闪卡'}
            </p>
            <p className={`max-w-[16rem] text-[11px] leading-relaxed ${t.textMuted}`}>
              {flashcards.length === 0
                ? '点击「新建」制作问答卡 / 挖空卡 / 图片遮挡卡，或在左侧摘录列表点击「制卡」，也可在 AI 面板中批量生成。'
                : '试着调整类型、到期状态或搜索关键词。'}
            </p>
          </div>
        ) : (
          filteredCards.map((card) => {
            const meta = TYPE_META[card.type];
            const due = formatDueLabel(card.sm2.dueAt, now);
            const deleting = deletingIds.includes(card.id);
            return (
              <article key={card.id} className={`rounded-lg border p-2.5 transition-all ${t.card} ${t.cardHover}`}>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${meta.cls}`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                    {meta.label}
                  </span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none ${
                      due.due
                        ? dark
                          ? 'bg-amber-400/15 text-amber-300'
                          : 'bg-amber-100 text-amber-800'
                        : t.textMuted
                    }`}
                    title={`下次复习：${new Date(card.sm2.dueAt).toLocaleString()}`}
                  >
                    {due.due ? '● 今日到期' : due.text}
                  </span>
                  {card.tags.slice(0, 2).map((tag) => (
                    <span key={tag} className={`rounded-full border px-1.5 py-0.5 text-[10px] ${t.badge}`}>
                      #{tag}
                    </span>
                  ))}
                  <span className="ml-auto" />
                  <button
                    type="button"
                    onClick={() => openEditCard(card)}
                    className={`rounded-md p-1 ${t.textSecondary} ${t.ghostHover}`}
                    aria-label="编辑卡片"
                    title="编辑"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(card.id)}
                    disabled={deleting}
                    className={`rounded-md p-1 ${t.dangerText} ${t.dangerHover} disabled:opacity-50`}
                    aria-label="删除卡片"
                    title="删除"
                  >
                    {deleting ? (
                      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>

                {card.type === 'cloze' ? (
                  <div className="mt-2">
                    <ClozePreview text={card.front} theme={theme} showAnswer={false} />
                  </div>
                ) : (
                  <p className="mt-2 whitespace-pre-wrap break-words text-[13px] font-medium leading-relaxed">
                    {card.front}
                  </p>
                )}

                {card.type === 'occlusion' && card.imageUrl && (
                  <div className="mt-2">
                    <OcclusionBoard
                      imageUrl={card.imageUrl}
                      occlusions={card.occlusions ?? []}
                      theme={theme}
                      editable={false}
                      revealedKeys={revealedOcclusionSet}
                      onRevealToggle={toggleRevealBox}
                    />
                  </div>
                )}

                {card.type === 'qa' && card.imageUrl && (
                  <img
                    src={card.imageUrl}
                    alt="卡片配图"
                    loading="lazy"
                    className={`mt-2 max-h-28 w-full rounded-lg border object-contain ${t.border} ${dark ? 'bg-slate-950' : 'bg-white'}`}
                  />
                )}

                {card.back.trim() && (
                  <p className={`mt-1.5 whitespace-pre-wrap break-words text-xs leading-relaxed ${t.textSecondary}`}>
                    {card.back}
                  </p>
                )}

                {card.anchors.length > 0 && (
                  <div className={`mt-2 flex flex-wrap items-center gap-1 border-t pt-2 ${t.divider}`}>
                    {card.anchors.map((anchor, i) => (
                      <button
                        key={`${anchor.docId}-${anchor.page}-${i}`}
                        type="button"
                        onClick={() => onJumpToAnchor(anchor, card.excerptId)}
                        title={`回链到《${anchor.docTitle}》第 ${anchor.page} 页`}
                        className={`inline-flex max-w-full items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium transition-colors ${t.badge} ${t.ghostHover}`}
                      >
                        <BookOpen className="h-2.5 w-2.5 shrink-0 opacity-70" />
                        <span className="max-w-[10rem] truncate">{anchor.docTitle}</span>
                        <span className="tabular-nums opacity-80">P.{anchor.page}</span>
                      </button>
                    ))}
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>

      {/* Toast */}
      {toast && (
        <div
          className={`pointer-events-none absolute bottom-4 left-1/2 z-40 -translate-x-1/2 rounded-lg border px-3 py-2 text-xs shadow-lg ${
            toast.isError ? `${t.toastError} ${t.toastErrorText}` : `${t.toast} ${t.toastText}`
          }`}
        >
          {toast.msg}
        </div>
      )}
      {/* Study set identity for debugging / future payload extensions */}
      <span className="sr-only" data-study-set={studySetId} />
    </section>
  );
}
