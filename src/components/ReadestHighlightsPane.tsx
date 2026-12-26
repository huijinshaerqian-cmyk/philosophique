import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Edit3,
  Heading,
  Highlighter,
  Layers,
  Loader2,
  ScanText,
  Trash2,
  Underline,
  X,
} from 'lucide-react';
import {
  ZOTERO_COLORS,
  findColorPreset,
  type BacklinkAnchor,
  type Excerpt,
  type StudySet,
  type UiTheme,
} from '../../shared/types';

export interface ReadestHighlightsPaneProps {
  studySet: StudySet;
  activeDocId: string | null;
  theme: UiTheme;
  excerpts: Excerpt[];
  selectedExcerptId: string | null;
  onJumpToAnchor: (anchor: BacklinkAnchor, excerptId?: string) => void;
  onUpdateExcerpt: (excerptId: string, patch: Partial<Excerpt>) => Promise<void>;
  onDeleteExcerpt: (excerptId: string) => Promise<void>;
  onOcrExcerpt: (excerptId: string) => Promise<void>;
  onMakeCardFromExcerpt: (excerpt: Excerpt) => void;
  onQuickTitleCard?: (excerpt: Excerpt) => Promise<void>;
  annotationStyle?: 'highlight' | 'underline';
  onChangeAnnotationStyle?: (style: 'highlight' | 'underline') => void;
}

/** Soft pastel marker fills mapped from our 5 editorial scholarly colors */
function softMarkerBg(hex: string | undefined, isDark: boolean): string {
  const preset = findColorPreset(hex);
  const key = preset.hex.toLowerCase();
  if (isDark) {
    if (key === '#de6464') return 'rgba(222, 100, 100, 0.22)';
    if (key === '#52a675') return 'rgba(82, 166, 117, 0.22)';
    if (key === '#4a90d9') return 'rgba(74, 144, 217, 0.22)';
    if (key === '#967adc') return 'rgba(150, 122, 220, 0.22)';
    return 'rgba(230, 184, 76, 0.22)';
  }
  if (key === '#de6464') return 'rgba(222, 100, 100, 0.18)';
  if (key === '#52a675') return 'rgba(82, 166, 117, 0.18)';
  if (key === '#4a90d9') return 'rgba(74, 144, 217, 0.18)';
  if (key === '#967adc') return 'rgba(150, 122, 220, 0.18)';
  return 'rgba(230, 184, 76, 0.22)';
}

export default function ReadestHighlightsPane({
  studySet,
  activeDocId,
  theme,
  excerpts,
  selectedExcerptId,
  onJumpToAnchor,
  onUpdateExcerpt,
  onDeleteExcerpt,
  onOcrExcerpt,
  onMakeCardFromExcerpt,
  onQuickTitleCard,
  annotationStyle = 'highlight',
  onChangeAnnotationStyle,
}: ReadestHighlightsPaneProps) {
  const isDark = theme === 'dark';
  const [scopeAll, setScopeAll] = useState(false);
  const [colorFilter, setColorFilter] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editText, setEditText] = useState('');
  const [editComment, setEditComment] = useState('');
  const [editColor, setEditColor] = useState('#ffd400');
  const [ocrBusyId, setOcrBusyId] = useState<string | null>(null);

  const visible = useMemo(() => {
    return excerpts
      .filter((e) => scopeAll || !activeDocId || e.anchor.docId === activeDocId)
      .filter(
        (e) =>
          !colorFilter ||
          findColorPreset(e.color).hex.toLowerCase() === findColorPreset(colorFilter).hex.toLowerCase()
      )
      .sort((a, b) => a.anchor.page - b.anchor.page || a.createdAt - b.createdAt);
  }, [excerpts, scopeAll, activeDocId, colorFilter]);

  const noteCount = useMemo(
    () => visible.filter((e) => e.comment && e.comment.trim().length > 0).length,
    [visible]
  );

  // Scroll selected excerpt into view smoothly when clicked on PDF
  useEffect(() => {
    if (!selectedExcerptId) return;
    const el = document.getElementById(`readest-ex-${selectedExcerptId}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [selectedExcerptId]);

  const startEdit = (ex: Excerpt) => {
    setEditingId(ex.id);
    setEditTitle(ex.title || '');
    setEditText(ex.text || '');
    setEditComment(ex.comment || '');
    setEditColor(ex.color || '#ffd400');
  };

  const saveEdit = async (exId: string) => {
    await onUpdateExcerpt(exId, {
      title: editTitle.trim() || (null as unknown as string),
      text: editText.trim(),
      comment: editComment.trim(),
      color: editColor,
    });
    setEditingId(null);
  };

  const runOcr = async (exId: string) => {
    setOcrBusyId(exId);
    try {
      await onOcrExcerpt(exId);
    } finally {
      setOcrBusyId(null);
    }
  };

  const muted = isDark ? 'text-[#8e8e93]' : 'text-[#8e8e93]';
  const cardBg = isDark
    ? 'bg-white/[0.07] border border-white/[0.08] hover:bg-white/[0.11]'
    : 'bg-white/88 border border-black/[0.04] hover:bg-white shadow-[0_2px_8px_rgba(0,0,0,0.04)]';

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Subtle count + default annotation style switch (高亮 vs 粗彩色下划线) */}
      <div className="flex shrink-0 items-center justify-between gap-1.5 px-3 py-2">
        <span className={`text-[11px] tabular-nums ${muted}`}>
          {visible.length} 摘录{noteCount > 0 ? ` · ${noteCount} 笔记` : ''}
        </span>
        <div className="flex items-center gap-1.5">
          {onChangeAnnotationStyle && (
            <div
              className={`inline-flex items-center rounded-[7px] p-0.5 text-[10.5px] ${
                isDark ? 'bg-white/[0.06]' : 'bg-black/[0.05]'
              }`}
            >
              <button
                type="button"
                onClick={() => onChangeAnnotationStyle('highlight')}
                className={`inline-flex items-center gap-0.5 rounded-[5px] px-1.5 py-0.5 font-medium transition-colors ${
                  annotationStyle === 'highlight'
                    ? isDark
                      ? 'bg-white/[0.16] text-white'
                      : 'bg-white text-[#1c1c1e] shadow-xs'
                    : muted
                }`}
              >
                <Highlighter size={10.5} />
                <span>涂色</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeAnnotationStyle('underline')}
                className={`inline-flex items-center gap-0.5 rounded-[5px] px-1.5 py-0.5 font-medium transition-colors ${
                  annotationStyle === 'underline'
                    ? 'updf-ai-btn'
                    : muted
                }`}
              >
                <Underline size={10.5} />
                <span>下划线</span>
              </button>
            </div>
          )}
          {studySet.docs.length > 1 && (
            <button
              type="button"
              onClick={() => setScopeAll((v) => !v)}
              className={`rounded-[5px] px-1.5 py-0.5 text-[10px] transition-colors ${
                scopeAll
                  ? isDark
                    ? 'bg-white/[0.12] text-[#f5f5f7]'
                    : 'bg-black/[0.08] text-[#1d1d1f]'
                  : `${muted} hover:bg-black/[0.05] dark:hover:bg-white/[0.07]`
              }`}
            >
              {scopeAll ? '全学习集' : '仅本书'}
            </button>
          )}
        </div>
      </div>

      {/* Semantic color filter bar + active role caption */}
      <div className="shrink-0 px-3 pb-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setColorFilter(null)}
            className={`rounded-full px-2 py-0.5 text-[10.5px] transition-colors ${
              colorFilter === null
                ? isDark
                  ? 'bg-white/[0.12] font-medium text-[#f5f5f7]'
                  : 'bg-black/[0.08] font-medium text-[#1d1d1f]'
                : muted
            }`}
          >
            全部
          </button>
          {ZOTERO_COLORS.map((c) => {
            const active = colorFilter === c.hex;
            return (
              <button
                key={c.hex}
                type="button"
                data-tip={c.meaning}
                aria-label={c.meaning}
                onClick={() => setColorFilter((cur) => (cur === c.hex ? null : c.hex))}
                className={`flex h-5 w-5 items-center justify-center rounded-full ${
                  active ? (isDark ? 'ring-1 ring-white/80' : 'ring-1 ring-black/60') : ''
                }`}
              >
                <span
                  className="h-3 w-3 rounded-full border border-black/15"
                  style={{ backgroundColor: c.hex }}
                />
              </button>
            );
          })}
          {colorFilter && (
            <span className={`ml-auto truncate text-[10.5px] ${muted}`}>
              {findColorPreset(colorFilter).meaning} · {findColorPreset(colorFilter).detail}
            </span>
          )}
        </div>
      </div>

      {/* Readest Soft Pastel Excerpt Cards */}
      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3 pb-3">
        {visible.length === 0 ? (
          <div className={`py-10 text-center text-[12px] leading-relaxed ${muted}`}>
            暂无摘录
            <div className="mt-1 text-[11px] opacity-80">划词或使用底部「框选」即可摘录</div>
          </div>
        ) : (
          visible.map((ex) => {
            const isSelected = ex.id === selectedExcerptId;
            const isEditing = editingId === ex.id;
            const markerBg = softMarkerBg(ex.color, isDark);

            return (
              <div
                key={ex.id}
                id={`readest-ex-${ex.id}`}
                onClick={() => !isEditing && onJumpToAnchor(ex.anchor, ex.id)}
                className={`group cursor-pointer rounded-[10px] p-2.5 transition-all ${cardBg} ${
                  isSelected
                    ? isDark
                      ? 'bg-white/[0.13]'
                      : 'bg-white shadow-[0_3px_12px_rgba(0,0,0,0.08)]'
                    : ''
                }`}
              >
                {isEditing ? (
                  <div className="space-y-2" onClick={(e) => e.stopPropagation()}>
                    {/* Full Semantic Color Legend inside Annotation Details */}
                    <div
                      className={`rounded-[8px] p-2 ${
                        isDark ? 'bg-white/[0.04]' : 'bg-black/[0.03]'
                      }`}
                    >
                      <div className="mb-1.5 flex items-center gap-1.5 text-[11px]">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: findColorPreset(editColor).hex }}
                        />
                        <span className="font-semibold">{findColorPreset(editColor).meaning}</span>
                        <span className={muted}>· {findColorPreset(editColor).detail}</span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {ZOTERO_COLORS.map((c) => {
                          const selected =
                            findColorPreset(editColor).hex.toLowerCase() === c.hex.toLowerCase();
                          return (
                            <button
                              key={c.hex}
                              type="button"
                              onClick={() => setEditColor(c.hex)}
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] transition-colors ${
                                selected
                                  ? isDark
                                    ? 'bg-white/[0.16] font-medium text-white'
                                    : 'bg-white font-medium text-[#1c1c1e] shadow-xs'
                                  : isDark
                                    ? 'text-[#98989d] hover:bg-white/[0.07]'
                                    : 'text-[#636366] hover:bg-black/[0.05]'
                              }`}
                            >
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ backgroundColor: c.hex }}
                              />
                              <span>{c.meaning}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      placeholder="脑图/闪卡标题（可选）…"
                      className={`h-[28px] w-full rounded-[6px] border px-2 text-[12px] font-medium outline-none ${
                        isDark
                          ? 'border-[#3e3e42] bg-[#1e1e20] text-[#f2f2f7]'
                          : 'border-[#d2d2d7] bg-white text-[#1d1d1f]'
                      }`}
                    />
                    <textarea
                      value={editComment}
                      onChange={(e) => setEditComment(e.target.value)}
                      rows={2}
                      placeholder="写下你的思考批注…"
                      className={`w-full resize-none rounded-[6px] border px-2 py-1.5 text-[12px] outline-none ${
                        isDark
                          ? 'border-[#3e3e42] bg-[#1e1e20] text-[#e5e5e7]'
                          : 'border-[#d2d2d7] bg-white text-[#1d1d1f]'
                      }`}
                    />
                    <textarea
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      rows={3}
                      placeholder="摘录原文 / OCR 文本…"
                      className={`w-full resize-none rounded-[6px] border px-2 py-1.5 text-[12px] outline-none ${
                        isDark
                          ? 'border-[#3e3e42] bg-[#1e1e20] text-[#e5e5e7]'
                          : 'border-[#d2d2d7] bg-white text-[#1d1d1f]'
                      }`}
                    />
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className={`rounded-[5px] px-2 py-1 text-[11px] ${muted} hover:bg-black/5`}
                      >
                        <X size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveEdit(ex.id)}
                        className="updf-ai-btn inline-flex items-center gap-1 rounded-[6px] px-2.5 py-1 text-[11px] font-medium"
                      >
                        <Check size={11} /> 保存
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Title Header if present */}
                    {(ex.title || ex.isTitleOnly) && (
                      <div className="mb-1.5 flex items-start justify-between gap-1.5">
                        <div className="text-[12.5px] font-semibold leading-snug">
                          {ex.title || ex.text}
                        </div>
                        {ex.isTitleOnly && (
                          <span
                            className={`shrink-0 rounded-[4px] px-1.5 py-0.5 text-[9.5px] font-medium ${
                              isDark
                                ? 'bg-[#7463ff]/22 text-[#c4bcff]'
                                : 'bg-[#6d5dfc]/12 text-[#5b4ce8]'
                            }`}
                          >
                            标题
                          </span>
                        )}
                      </div>
                    )}

                    {/* User note above quote */}
                    {ex.comment && (
                      <div className="mb-2 text-[12px] font-medium leading-relaxed opacity-90">
                        {ex.comment}
                      </div>
                    )}

                    {/* Cropped scanned image if present */}
                    {ex.cropUrl && (
                      <div className="mb-1.5 overflow-hidden rounded-[6px] border border-black/10 bg-white">
                        <img
                          src={ex.cropUrl}
                          alt="扫描框选摘录"
                          loading="lazy"
                          className="max-h-36 w-full object-contain"
                        />
                      </div>
                    )}

                    {/* Highlighted or Underlined excerpt text */}
                    {!ex.isTitleOnly && ex.text && (
                      <div
                        className={ex.comment ? 'border-l-2 border-black/20 pl-2 dark:border-white/20' : ''}
                      >
                        <span
                          className="box-decoration-clone rounded-[3px] px-1 py-0.5 text-[12px] leading-[1.65]"
                          style={
                            ex.style === 'underline'
                              ? {
                                  borderBottom: `1.8px solid color-mix(in srgb, ${ex.color || '#ffd400'} 55%, transparent)`,
                                  paddingBottom: 1,
                                }
                              : { backgroundColor: markerBg }
                          }
                        >
                          {ex.text}
                        </span>
                      </div>
                    )}

                    {/* Quiet footer: semantic color role + page number + hover-only action icons */}
                    <div className="mt-2 flex items-center justify-between gap-1">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className="inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            backgroundColor: softMarkerBg(ex.color, isDark),
                          }}
                        >
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: findColorPreset(ex.color).hex }}
                          />
                          <span>{findColorPreset(ex.color).meaning}</span>
                        </span>
                        <span className={`truncate text-[10px] tabular-nums ${muted}`}>
                          {scopeAll ? `${ex.anchor.docTitle} · ` : ''}P.{ex.anchor.page}
                        </span>
                      </div>
                      <div
                        className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {ex.cropUrl && (
                          <button
                            type="button"
                            aria-label="OCR 识别"
                            disabled={ocrBusyId === ex.id}
                            onClick={() => void runOcr(ex.id)}
                            className={`rounded p-1 ${muted} hover:bg-black/10 hover:text-current dark:hover:bg-white/10`}
                          >
                            {ocrBusyId === ex.id ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : (
                              <ScanText size={12} />
                            )}
                          </button>
                        )}
                        {ex.text?.trim() && (
                          <button
                            type="button"
                            aria-label="切换高亮或粗下划线"
                            onClick={() =>
                              void onUpdateExcerpt(ex.id, {
                                style: ex.style === 'underline' ? 'highlight' : 'underline',
                              })
                            }
                            className={`rounded p-1 ${
                              ex.style === 'underline' ? 'text-[#7463ff]' : muted
                            } hover:bg-black/10 hover:text-current dark:hover:bg-white/10`}
                          >
                            <Underline size={12} />
                          </button>
                        )}
                        {ex.text?.trim() && (
                          <button
                            type="button"
                            aria-label="正文设为标题"
                            onClick={() =>
                              void onUpdateExcerpt(ex.id, {
                                isTitleOnly: !ex.isTitleOnly,
                                title: !ex.isTitleOnly ? ex.text : (null as unknown as string),
                              })
                            }
                            className={`rounded p-1 ${
                              ex.isTitleOnly ? 'text-[#7463ff]' : muted
                            } hover:bg-black/10 hover:text-current dark:hover:bg-white/10`}
                          >
                            <Heading size={12} />
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label="编辑笔记"
                          onClick={() => startEdit(ex)}
                          className={`rounded p-1 ${muted} hover:bg-black/10 hover:text-current dark:hover:bg-white/10`}
                        >
                          <Edit3 size={12} />
                        </button>
                        <button
                          type="button"
                          aria-label="生成闪卡"
                          onClick={() =>
                            onQuickTitleCard && (ex.title || ex.isTitleOnly)
                              ? void onQuickTitleCard(ex)
                              : onMakeCardFromExcerpt(ex)
                          }
                          className={`rounded p-1 ${muted} hover:bg-black/10 hover:text-current dark:hover:bg-white/10`}
                        >
                          <Layers size={12} />
                        </button>
                        <button
                          type="button"
                          aria-label="删除摘录"
                          onClick={() => void onDeleteExcerpt(ex.id)}
                          className={`rounded p-1 ${muted} hover:bg-red-500/15 hover:text-red-600`}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
