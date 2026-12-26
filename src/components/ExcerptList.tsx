import { useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Edit3,
  Image as ImageIcon,
  Plus,
  ScanText,
  Search,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import type {
  BacklinkAnchor,
  Excerpt,
  StudySet,
  UiTheme,
  ZoteroColorPreset,
} from '../../shared/types';
import { ZOTERO_COLORS } from '../../shared/types';

export interface ExcerptListProps {
  studySet: StudySet;
  theme: UiTheme;
  excerpts: Excerpt[];
  selectedExcerptId: string | null;
  checkedExcerptIds: string[];
  onToggleCheck: (id: string) => void;
  onCheckAll: (ids: string[]) => void;
  onJumpToAnchor: (anchor: BacklinkAnchor, excerptId?: string) => void;
  onUpdateExcerpt: (excerptId: string, patch: Partial<Excerpt>) => Promise<void>;
  onDeleteExcerpt: (excerptId: string) => Promise<void>;
  onOcrExcerpt: (excerptId: string) => Promise<void>;
  onMakeCardFromExcerpt: (excerpt: Excerpt) => void;
}

interface ThemeTokens {
  shell: string;
  panel: string;
  panelHover: string;
  card: string;
  cardHover: string;
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  input: string;
  inputFocus: string;
  chip: string;
  chipHover: string;
  chipActive: string;
  primary: string;
  primaryHover: string;
  primaryText: string;
  ghostHover: string;
  divider: string;
  readerBg: string;
  overlay: string;
  dangerText: string;
  dangerHover: string;
  badge: string;
  badgeText: string;
  selectedCard: string;
  selectedRing: string;
}

function buildTokens(theme: UiTheme): ThemeTokens {
  if (theme === 'dark') {
    return {
      shell: 'bg-transparent',
      panel: 'bg-[#1c1c1f]',
      panelHover: 'hover:bg-white/[0.06]',
      card: 'updf-tile-dark text-[#f2f2f7]',
      cardHover: 'hover:border-white/15',
      border: 'border-white/[0.08]',
      borderStrong: 'border-white/[0.14]',
      text: 'text-[#f2f2f7]',
      textSecondary: 'text-[#c7c7cc]',
      textMuted: 'text-[#8e8e93]',
      input: 'bg-[#242428] border-white/[0.1] text-[#f2f2f7] placeholder:text-[#6e6e73]',
      inputFocus: 'focus:border-[#3b82f6]',
      chip: 'bg-white/[0.07] border-white/[0.09] text-[#d1d1d6]',
      chipHover: 'hover:bg-white/[0.12]',
      chipActive: 'bg-[#3b82f6]/20 border-[#3b82f6]/50 text-[#93c5fd]',
      primary: 'bg-[#3b82f6] text-white hover:bg-[#2563eb]',
      primaryHover: 'hover:bg-[#2563eb]',
      primaryText: 'text-white',
      ghostHover: 'hover:bg-white/[0.08]',
      divider: 'border-white/[0.07]',
      readerBg: 'bg-transparent',
      overlay: 'bg-black/65 backdrop-blur-sm',
      dangerText: 'text-rose-400',
      dangerHover: 'hover:bg-rose-500/15',
      badge: 'bg-white/[0.07] border-white/[0.08] text-[#c7c7cc]',
      badgeText: 'text-[#c7c7cc]',
      selectedCard: 'ring-1 ring-[#3b82f6] bg-[#2a2c36]',
      selectedRing: 'ring-[#3b82f6]',
    };
  }
  return {
    shell: 'bg-transparent',
    panel: 'bg-transparent',
    panelHover: 'hover:bg-black/[0.04]',
    card: 'updf-tile-light text-[#1c1c1e]',
    cardHover: 'hover:shadow-[0_4px_14px_rgba(0,0,0,0.07)]',
    border: 'border-black/[0.06]',
    borderStrong: 'border-black/[0.12]',
    text: 'text-[#1c1c1e]',
    textSecondary: 'text-[#48484a]',
    textMuted: 'text-[#8e8e93]',
    input: 'bg-white border-black/[0.08] text-[#1c1c1e] placeholder:text-[#98989d]',
    inputFocus: 'focus:border-[#3b82f6]',
    chip: 'bg-white border-black/[0.06] text-[#48484a]',
    chipHover: 'hover:bg-white/80',
    chipActive: 'bg-[#1c1c1e] border-[#1c1c1e] text-white',
    primary: 'bg-[#1c1c1e] text-white hover:bg-[#333336]',
    primaryHover: 'hover:bg-[#333336]',
    primaryText: 'text-white',
    ghostHover: 'hover:bg-black/[0.05]',
    divider: 'border-black/[0.05]',
    readerBg: 'bg-transparent',
    overlay: 'bg-black/45 backdrop-blur-sm',
    dangerText: 'text-rose-600',
    dangerHover: 'hover:bg-rose-50',
    badge: 'bg-black/[0.04] border-transparent text-[#636366]',
    badgeText: 'text-[#636366]',
    selectedCard: 'ring-1 ring-[#3b82f6] bg-white',
    selectedRing: 'ring-[#3b82f6]',
  };
}

function normalizeColor(hex: string | undefined | null): string {
  if (!hex) return 'transparent';
  const v = hex.trim().toLowerCase();
  if (!v) return 'transparent';
  if (v.startsWith('#')) return v;
  return v;
}

function presetForColor(hex: string): ZoteroColorPreset | undefined {
  const n = normalizeColor(hex);
  return ZOTERO_COLORS.find((c) => c.hex.toLowerCase() === n);
}

function formatDate(ts: number): string {
  if (!ts) return '';
  try {
    const d = new Date(ts);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  } catch {
    return '';
  }
}

function BookBadge({
  label,
  page,
  theme,
  onClick,
  title,
}: {
  label: string;
  page: number;
  theme: UiTheme;
  onClick: () => void;
  title?: string;
}) {
  const t = buildTokens(theme);
  return (
    <button
      type="button"
      onClick={onClick}
      title={title || `回链到《${label}》第 ${page} 页`}
      className={`group inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-none transition-colors ${t.badge} ${t.panelHover}`}
    >
      <BookOpen className="h-3 w-3 shrink-0 opacity-70" />
      <span className="max-w-[11rem] truncate">{label}</span>
      <span className="shrink-0 tabular-nums opacity-80">P.{page}</span>
    </button>
  );
}

function Lightbox({
  src,
  alt,
  theme,
  onClose,
}: {
  src: string;
  alt: string;
  theme: UiTheme;
  onClose: () => void;
}) {
  const t = buildTokens(theme);
  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-6 ${t.overlay} backdrop-blur-sm`}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="relative max-h-full max-w-full overflow-hidden rounded-xl shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <img
          src={src}
          alt={alt}
          className="max-h-[85vh] max-w-[90vw] object-contain bg-white"
          draggable={false}
        />
        <button
          type="button"
          onClick={onClose}
          className="absolute right-2 top-2 rounded-full bg-slate-900/70 p-1.5 text-white hover:bg-slate-900"
          aria-label="关闭大图"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function ExcerptCard({
  excerpt,
  theme,
  selected,
  checked,
  ocrLoading,
  saving,
  deleting,
  onToggleCheck,
  onJumpToAnchor,
  onUpdateExcerpt,
  onDeleteExcerpt,
  onOcrExcerpt,
  onMakeCardFromExcerpt,
  onZoom,
}: {
  excerpt: Excerpt;
  theme: UiTheme;
  selected: boolean;
  checked: boolean;
  ocrLoading: boolean;
  saving: boolean;
  deleting: boolean;
  onToggleCheck: () => void;
  onJumpToAnchor: (anchor: BacklinkAnchor, excerptId?: string) => void;
  onUpdateExcerpt: (excerptId: string, patch: Partial<Excerpt>) => Promise<void>;
  onDeleteExcerpt: (excerptId: string) => Promise<void>;
  onOcrExcerpt: (excerptId: string) => Promise<void>;
  onMakeCardFromExcerpt: (excerpt: Excerpt) => void;
  onZoom: (src: string) => void;
}) {
  const t = buildTokens(theme);
  const [editing, setEditing] = useState(false);
  const [textDraft, setTextDraft] = useState(excerpt.text);
  const [commentDraft, setCommentDraft] = useState(excerpt.comment ?? '');
  const [tagDraft, setTagDraft] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isCrop = excerpt.kind === 'crop';
  const hasCrop = Boolean(excerpt.cropUrl);
  const preset = presetForColor(excerpt.color);
  const accent = normalizeColor(excerpt.color);
  const anchor = excerpt.anchor;

  useEffect(() => {
    setTextDraft(excerpt.text);
    setCommentDraft(excerpt.comment ?? '');
    setErrorMsg(null);
  }, [excerpt.id, excerpt.text, excerpt.comment]);

  useEffect(() => {
    if (!editing) {
      setTextDraft(excerpt.text);
      setCommentDraft(excerpt.comment ?? '');
    }
  }, [excerpt.text, excerpt.comment, editing]);

  const dirty = textDraft !== excerpt.text || commentDraft !== (excerpt.comment ?? '');

  const handleSave = async () => {
    if (saving) return;
    setErrorMsg(null);
    try {
      await onUpdateExcerpt(excerpt.id, {
        text: textDraft,
        comment: commentDraft.trim() ? commentDraft : undefined,
      });
      setEditing(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存失败');
    }
  };

  const handleCancel = () => {
    setTextDraft(excerpt.text);
    setCommentDraft(excerpt.comment ?? '');
    setEditing(false);
    setErrorMsg(null);
  };

  const handleAddTag = () => {
    const clean = tagDraft.trim().replace(/^#/, '');
    if (!clean) return;
    if (excerpt.tags.includes(clean)) {
      setTagDraft('');
      return;
    }
    void onUpdateExcerpt(excerpt.id, { tags: [...excerpt.tags, clean] }).catch(() => undefined);
    setTagDraft('');
  };

  const handleRemoveTag = (tag: string) => {
    void onUpdateExcerpt(excerpt.id, { tags: excerpt.tags.filter((x) => x !== tag) }).catch(
      () => undefined
    );
  };

  const handleDelete = async () => {
    if (deleting) return;
    setErrorMsg(null);
    try {
      await onDeleteExcerpt(excerpt.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '删除失败');
    }
  };

  const handleOcr = async () => {
    if (ocrLoading) return;
    setErrorMsg(null);
    try {
      await onOcrExcerpt(excerpt.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI OCR 失败');
    }
  };

  const actionBtn = `inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${t.textSecondary} ${t.ghostHover} disabled:cursor-not-allowed disabled:opacity-50`;

  return (
    <article
      data-excerpt-id={excerpt.id}
      style={{ borderLeftColor: accent }}
      className={`group relative overflow-hidden rounded-lg border border-l-[5px] transition-all duration-150 ${t.card} ${
        selected ? `${t.selectedCard} ${t.selectedRing}` : ''
      } ${t.cardHover}`}
    >
      <div className="flex items-start gap-2 px-3 pb-2 pt-2.5">
        <button
          type="button"
          role="checkbox"
          aria-checked={checked}
          aria-label={checked ? '取消勾选该摘录' : '勾选该摘录'}
          onClick={onToggleCheck}
          className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border transition-colors ${
            checked
              ? theme === 'dark'
                ? 'border-amber-300 bg-amber-300 text-slate-950'
                : 'border-slate-800 bg-slate-800 text-white'
              : theme === 'dark'
                ? 'border-slate-500 bg-slate-900'
                : 'border-[#cfc8b8] bg-white'
          }`}
        >
          {checked && <Check className="h-3 w-3" strokeWidth={3} />}
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <BookBadge
              label={anchor.docTitle || '未命名文档'}
              page={anchor.page}
              theme={theme}
              onClick={() => onJumpToAnchor(anchor, excerpt.id)}
            />
            {isCrop && (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium leading-none ${t.badge}`}
                title="扫描切片"
              >
                <ScanText className="h-3 w-3" />
                切片
              </span>
            )}
            {preset && (
              <span
                className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none"
                style={{
                  backgroundColor: theme === 'dark' ? 'rgba(255,255,255,0.06)' : '#f7f5f0',
                  color: theme === 'dark' ? '#cbd5e1' : '#57534e',
                }}
                title={`${preset.name} · ${preset.meaning}`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: accent }}
                />
                {preset.meaning}
              </span>
            )}
            <span className={`ml-auto shrink-0 text-[10px] tabular-nums ${t.textMuted}`}>
              {formatDate(excerpt.createdAt)}
            </span>
          </div>
        </div>
      </div>

      {hasCrop && (
        <div className="px-3 pb-2">
          <button
            type="button"
            onClick={() => onZoom(excerpt.cropUrl as string)}
            className={`block w-full overflow-hidden rounded-md border ${t.border} ${t.readerBg} transition-transform hover:brightness-[0.98]`}
            title="点击放大查看扫描切片"
          >
            <img
              src={excerpt.cropUrl}
              alt={`扫描切片 P.${anchor.page}`}
              loading="lazy"
              draggable={false}
              className="max-h-48 w-full object-contain"
            />
          </button>
        </div>
      )}

      {!hasCrop && isCrop && (
        <div className="px-3 pb-2">
          <button
            type="button"
            onClick={handleOcr}
            disabled={ocrLoading}
            className={`flex w-full items-center justify-center gap-2 rounded-md border border-dashed px-3 py-3 text-xs ${t.border} ${t.textMuted} ${t.ghostHover}`}
          >
            {ocrLoading ? (
              <>
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
                正在识别扫描切片…
              </>
            ) : (
              <>
                <ImageIcon className="h-4 w-4" />
                切片图像尚未生成，点击 AI OCR 尝试识别文字
              </>
            )}
          </button>
        </div>
      )}

      <div className="px-3 pb-2">
        {editing ? (
          <div className="space-y-2">
            <textarea
              value={textDraft}
              onChange={(e) => setTextDraft(e.target.value)}
              rows={3}
              autoFocus
              placeholder="摘录正文…"
              className={`w-full resize-y rounded-md border px-2.5 py-2 text-[13px] leading-relaxed outline-none ${t.input} ${t.inputFocus}`}
            />
            <textarea
              value={commentDraft}
              onChange={(e) => setCommentDraft(e.target.value)}
              rows={2}
              placeholder="写下你的思考批注…"
              className={`w-full resize-y rounded-md border px-2.5 py-2 text-xs leading-relaxed outline-none ${t.input} ${t.inputFocus}`}
            />
            <div className="flex items-center justify-end gap-1.5">
              {dirty && <span className={`mr-auto text-[10px] ${t.textMuted}`}>未保存</span>}
              <button
                type="button"
                onClick={handleCancel}
                disabled={saving}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${t.textSecondary} ${t.ghostHover} disabled:opacity-50`}
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={saving || !dirty}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${t.primary} disabled:cursor-not-allowed disabled:opacity-50`}
              >
                {saving && (
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
                )}
                保存
              </button>
            </div>
          </div>
        ) : (
          <>
            <p
              className={`whitespace-pre-wrap break-words text-[13px] leading-relaxed ${
                excerpt.text ? t.text : t.textMuted
              }`}
            >
              {excerpt.text || (isCrop ? '（尚无文字，可点击「AI OCR」识别）' : '（无正文）')}
            </p>
            {excerpt.comment && (
              <div
                style={{
                  backgroundColor: theme === 'dark' ? 'rgba(251,191,36,0.08)' : '#fbf7ec',
                  borderColor: theme === 'dark' ? 'rgba(251,191,36,0.22)' : '#efe4c6',
                }}
                className="mt-2 rounded-md border px-2.5 py-1.5 text-xs leading-relaxed"
              >
                <span
                  className="mr-1 font-semibold"
                  style={{ color: theme === 'dark' ? '#fcd34d' : '#a16207' }}
                >
                  批注
                </span>
                <span className={`whitespace-pre-wrap ${t.textSecondary}`}>{excerpt.comment}</span>
              </div>
            )}
          </>
        )}
      </div>

      {excerpt.tags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 px-3 pb-2">
          {excerpt.tags.map((tag) => (
            <span
              key={tag}
              className={`inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[10px] ${t.badge}`}
            >
              #{tag}
              <button
                type="button"
                onClick={() => handleRemoveTag(tag)}
                className="rounded-full p-0.5 opacity-60 hover:opacity-100"
                aria-label={`移除标签 ${tag}`}
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          ))}
        </div>
      )}

      {errorMsg && (
        <div className="mx-3 mb-2 flex items-start gap-1.5 rounded-md bg-rose-500/10 px-2 py-1 text-[11px] text-rose-600 dark:text-rose-300">
          <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
          <span className="break-words">{errorMsg}</span>
        </div>
      )}

      <div className={`flex flex-wrap items-center gap-0.5 border-t px-2 py-1.5 ${t.divider}`}>
        <button
          type="button"
          onClick={() => onJumpToAnchor(anchor, excerpt.id)}
          className={actionBtn}
          title="在左侧阅读区跳转到原书该页"
        >
          <BookOpen className="h-3 w-3" />
          回链原页
        </button>
        {isCrop && (
          <button
            type="button"
            onClick={handleOcr}
            disabled={ocrLoading}
            className={actionBtn}
            title="用 AI 视觉模型识别切片中的文字"
          >
            {ocrLoading ? (
              <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
            ) : (
              <ScanText className="h-3 w-3" />
            )}
            {ocrLoading ? '识别中…' : 'AI OCR'}
          </button>
        )}
        <button
          type="button"
          onClick={() => onMakeCardFromExcerpt(excerpt)}
          className={actionBtn}
          title="用这条摘录生成复习闪卡"
        >
          <Wand2 className="h-3 w-3" />
          制卡
        </button>
        {!editing && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className={actionBtn}
            title="编辑摘录正文与批注"
          >
            <Edit3 className="h-3 w-3" />
            编辑
          </button>
        )}
        <span className="ml-auto" />
        <button
          type="button"
          onClick={handleDelete}
          disabled={deleting}
          className={`${actionBtn} ${t.dangerText} ${t.dangerHover}`}
          title="删除摘录"
        >
          {deleting ? (
            <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
          ) : (
            <Trash2 className="h-3 w-3" />
          )}
          删除
        </button>
      </div>

      {!editing && (
        <div className={`flex items-center gap-1 border-t px-3 py-1 ${t.divider}`}>
          <input
            value={tagDraft}
            onChange={(e) => setTagDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddTag();
              }
            }}
            placeholder="添加标签…"
            className={`min-w-0 flex-1 rounded px-1 py-0.5 text-[11px] outline-none ${t.input} ${t.inputFocus}`}
          />
          <button
            type="button"
            onClick={handleAddTag}
            className={`rounded p-1 ${t.textMuted} ${t.ghostHover}`}
            aria-label="添加标签"
          >
            <Plus className="h-3 w-3" />
          </button>
        </div>
      )}
    </article>
  );
}

export default function ExcerptList({
  studySet,
  theme,
  excerpts,
  selectedExcerptId,
  checkedExcerptIds,
  onToggleCheck,
  onCheckAll,
  onJumpToAnchor,
  onUpdateExcerpt,
  onDeleteExcerpt,
  onOcrExcerpt,
  onMakeCardFromExcerpt,
}: ExcerptListProps) {
  const t = buildTokens(theme);
  const [query, setQuery] = useState('');
  const [docFilter, setDocFilter] = useState<string>('all');
  const [colorFilter, setColorFilter] = useState<string | null>(null);
  const [zoomSrc, setZoomSrc] = useState<string | null>(null);
  const [ocrLoadingIds, setOcrLoadingIds] = useState<string[]>([]);
  const [savingIds, setSavingIds] = useState<string[]>([]);
  const [deletingIds, setDeletingIds] = useState<string[]>([]);
  const [collapsed, setCollapsed] = useState(false);

  const cardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const checkedSet = useMemo(() => new Set(checkedExcerptIds), [checkedExcerptIds]);

  useEffect(() => {
    if (!selectedExcerptId) return;
    const el = cardRefs.current.get(selectedExcerptId);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [selectedExcerptId]);

  const docs = useMemo(() => studySet.docs, [studySet.docs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return excerpts.filter((ex) => {
      if (docFilter !== 'all' && ex.anchor.docId !== docFilter) return false;
      if (colorFilter && normalizeColor(ex.color) !== colorFilter) return false;
      if (q) {
        const haystack = [
          ex.text,
          ex.comment ?? '',
          ex.anchor.docTitle,
          ex.tags.join(' '),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [excerpts, docFilter, colorFilter, query]);

  const filteredIds = useMemo(() => filtered.map((e) => e.id), [filtered]);
  const checkedInView = useMemo(
    () => filteredIds.filter((id) => checkedSet.has(id)),
    [filteredIds, checkedSet]
  );
  const allInViewChecked = filteredIds.length > 0 && checkedInView.length === filteredIds.length;
  const hasChecked = checkedExcerptIds.length > 0;
  const hasActiveFilter = Boolean(query.trim()) || docFilter !== 'all' || Boolean(colorFilter);

  const runWithBusy = async (
    setter: Dispatch<SetStateAction<string[]>>,
    id: string,
    fn: () => Promise<void>
  ) => {
    setter((prev) => (prev.includes(id) ? prev : [...prev, id]));
    try {
      await fn();
    } finally {
      setter((prev) => prev.filter((x) => x !== id));
    }
  };

  const handleOcr = (id: string) => runWithBusy(setOcrLoadingIds, id, () => onOcrExcerpt(id));
  const handleUpdate = (id: string, patch: Partial<Excerpt>) =>
    runWithBusy(setSavingIds, id, () => onUpdateExcerpt(id, patch));
  const handleDelete = (id: string) => runWithBusy(setDeletingIds, id, () => onDeleteExcerpt(id));

  // Keep the ref map in sync via a callback per id
  const registerRef = (id: string) => (el: HTMLElement | null) => {
    if (el) cardRefs.current.set(id, el);
    else cardRefs.current.delete(id);
  };

  return (
    <section className={`flex h-full min-h-0 flex-col ${t.shell} ${t.text}`}>
      {/* Header */}
      <header className={`shrink-0 border-b px-3 py-2.5 ${t.divider} ${t.panel}`}>
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <h2 className="truncate text-sm font-semibold">摘录与批注</h2>
              <span className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${t.badge}`}>
                {excerpts.length}
              </span>
            </div>
            <p className={`truncate text-[11px] ${t.textMuted}`}>
              {studySet.name}
              {studySet.docs.length > 0 ? ` · ${studySet.docs.length} 份文献` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className={`rounded-md p-1.5 ${t.textSecondary} ${t.ghostHover}`}
            aria-label={collapsed ? '展开筛选与列表' : '收起筛选与列表'}
            title={collapsed ? '展开' : '收起'}
          >
            {collapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
          </button>
        </div>

        {!collapsed && (
          <>
            {/* Search / filters */}
            <div className="relative mt-2">
              <Search className={`pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 ${t.textMuted}`} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索摘录正文、批注、书名或标签…"
                className={`w-full rounded-lg border py-1.5 pl-8 pr-7 text-xs outline-none ${t.input} ${t.inputFocus}`}
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className={`absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 ${t.textMuted} ${t.ghostHover}`}
                  aria-label="清空搜索"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            {/* Document filter */}
            <div className="mt-2 flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setDocFilter('all')}
                className={`rounded-full border px-2 py-1 text-[11px] font-medium transition-colors ${
                  docFilter === 'all' ? t.chipActive : `${t.chip} ${t.chipHover}`
                }`}
              >
                全部文献
              </button>
              {docs.map((doc) => {
                const active = docFilter === doc.id;
                return (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => setDocFilter(active ? 'all' : doc.id)}
                    title={doc.title}
                    className={`max-w-[10rem] truncate rounded-full border px-2 py-1 text-[11px] font-medium transition-colors ${
                      active ? t.chipActive : `${t.chip} ${t.chipHover}`
                    }`}
                  >
                    {doc.title || doc.filename}
                  </button>
                );
              })}
            </div>

            {/* Zotero 5-color semantic filter */}
            <div className="mt-2 flex items-center gap-1.5">
              {ZOTERO_COLORS.map((preset) => {
                const active = colorFilter === preset.hex.toLowerCase();
                return (
                  <button
                    key={preset.hex}
                    type="button"
                    onClick={() => setColorFilter(active ? null : preset.hex.toLowerCase())}
                    title={`${preset.name} · ${preset.meaning}（点击按此颜色筛选）`}
                    aria-pressed={active}
                    className={`relative flex h-5 w-5 items-center justify-center rounded-full transition-all ${
                      active ? 'scale-110 ring-2 ring-offset-2' : 'opacity-80 hover:opacity-100'
                    } ${theme === 'dark' ? 'ring-offset-slate-900 ring-amber-200' : 'ring-offset-[#f7f5f0] ring-slate-700'}`}
                    style={{
                      backgroundColor: preset.hex,
                      boxShadow: active ? '0 0 0 2px rgba(0,0,0,0.06)' : undefined,
                    }}
                  >
                    {active && <Check className="h-3 w-3 text-slate-900" strokeWidth={3} />}
                  </button>
                );
              })}
              {colorFilter && (
                <span className={`text-[10px] ${t.textMuted}`}>
                  {ZOTERO_COLORS.find((c) => c.hex.toLowerCase() === colorFilter)?.meaning}
                </span>
              )}
              <span className={`ml-auto text-[10px] tabular-nums ${t.textMuted}`}>
                显示 {filtered.length} / {excerpts.length}
              </span>
            </div>

            {/* Selection bar */}
            <div
              className={`mt-2 flex flex-wrap items-center gap-1.5 rounded-lg border px-2 py-1.5 text-[11px] ${
                theme === 'dark'
                  ? 'border-slate-700 bg-slate-900/60'
                  : 'border-[#e7e2d8] bg-[#faf8f3]'
              }`}
            >
              <span className={`font-medium tabular-nums ${hasChecked ? t.text : t.textMuted}`}>
                已选 {checkedExcerptIds.length} 条
              </span>
              {hasChecked && (
                <span className={t.textMuted}>· 可一键交给 AI 大纲 / 测验 / 制卡</span>
              )}
              <span className="ml-auto" />
              <button
                type="button"
                onClick={() => onCheckAll(allInViewChecked ? [] : filteredIds)}
                disabled={filteredIds.length === 0}
                className={`rounded-md border px-2 py-0.5 font-medium transition-colors disabled:opacity-40 ${t.chip} ${t.chipHover}`}
              >
                {allInViewChecked ? '取消全选' : '全选'}
              </button>
              <button
                type="button"
                onClick={() => onCheckAll([])}
                disabled={!hasChecked}
                className={`rounded-md border px-2 py-0.5 font-medium transition-colors disabled:opacity-40 ${t.chip} ${t.chipHover}`}
              >
                清空
              </button>
            </div>

            {hasActiveFilter && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setDocFilter('all');
                  setColorFilter(null);
                }}
                className={`mt-1.5 inline-flex items-center gap-1 text-[11px] ${t.textMuted} hover:underline`}
              >
                <X className="h-3 w-3" />
                重置筛选条件
              </button>
            )}
          </>
        )}
      </header>

      {/* List */}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2.5 py-2.5">
        {filtered.length === 0 ? (
          <div
            className={`flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-6 py-12 text-center ${t.border}`}
          >
            <div
              className={`flex h-11 w-11 items-center justify-center rounded-full ${
                theme === 'dark' ? 'bg-slate-800 text-slate-400' : 'bg-white text-slate-400'
              }`}
            >
              <ScanText className="h-5 w-5" />
            </div>
            <p className={`text-xs font-medium ${t.textSecondary}`}>
              {excerpts.length === 0 ? '还没有摘录' : '没有符合条件的摘录'}
            </p>
            <p className={`max-w-[16rem] text-[11px] leading-relaxed ${t.textMuted}`}>
              {excerpts.length === 0
                ? '在左侧 PDF 中用框选或文本高亮捕获重点，摘录会自动出现在这里，并可一键制卡或交给 AI 生成大纲与测验。'
                : '试试清空搜索关键词，或切换文献 / 语义色筛选。'}
            </p>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setDocFilter('all');
                  setColorFilter(null);
                }}
                className={`mt-1 rounded-lg px-3 py-1.5 text-xs font-medium ${t.primary}`}
              >
                重置筛选
              </button>
            )}
          </div>
        ) : (
          filtered.map((ex) => (
            <div key={ex.id} ref={registerRef(ex.id)}>
              <ExcerptCard
                excerpt={ex}
                theme={theme}
                selected={selectedExcerptId === ex.id}
                checked={checkedSet.has(ex.id)}
                ocrLoading={ocrLoadingIds.includes(ex.id)}
                saving={savingIds.includes(ex.id)}
                deleting={deletingIds.includes(ex.id)}
                onToggleCheck={() => onToggleCheck(ex.id)}
                onJumpToAnchor={onJumpToAnchor}
                onUpdateExcerpt={handleUpdate}
                onDeleteExcerpt={handleDelete}
                onOcrExcerpt={handleOcr}
                onMakeCardFromExcerpt={onMakeCardFromExcerpt}
                onZoom={(src) => setZoomSrc(src)}
              />
            </div>
          ))
        )}
      </div>

      {zoomSrc && (
        <Lightbox src={zoomSrc} alt="扫描切片大图" theme={theme} onClose={() => setZoomSrc(null)} />
      )}
    </section>
  );
}
