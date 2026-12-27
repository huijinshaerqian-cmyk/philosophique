import { useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  FileText,
  FileUp,
  Layers,
  NotebookPen,
  Plus,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { UiTheme } from '../../shared/types';
import { parseImportedFlashcards } from '../utils/flashcardImport';
import {
  type ReadingMethodBindings,
  type ReadingMethodProfile,
} from '../utils/readingMethods';

export type MethodDrawerTab = 'methods' | 'notebooklm';

export interface ReadingMethodDrawerProps {
  open: boolean;
  initialTab: MethodDrawerTab;
  theme: UiTheme;
  studySetId: string;
  studySetName: string;
  activeDocId: string | null;
  activeDocTitle: string;
  currentPage: number;
  methods: ReadingMethodProfile[];
  bindings: ReadingMethodBindings;
  resolvedMethodId: string | null;
  resolvedSource: 'doc' | 'set' | 'global' | 'none';
  onClose: () => void;
  onChangeMethods: (next: ReadingMethodProfile[]) => void;
  onChangeBindings: (next: ReadingMethodBindings) => void;
  onImportNotebookLmToNotes: (text: string) => Promise<void>;
  onImportNotebookLmToCards: (text: string) => Promise<number>;
  onSendNotebookLmToChat: (text: string) => void;
}

export default function ReadingMethodDrawer({
  open,
  initialTab,
  theme,
  studySetName,
  studySetId,
  activeDocId,
  activeDocTitle,
  currentPage,
  methods,
  bindings,
  resolvedMethodId,
  resolvedSource,
  onClose,
  onChangeMethods,
  onChangeBindings,
  onImportNotebookLmToNotes,
  onImportNotebookLmToCards,
  onSendNotebookLmToChat,
}: ReadingMethodDrawerProps) {
  const isDark = theme === 'dark';
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [tab, setTab] = useState<MethodDrawerTab>(initialTab);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [lmPaste, setLmPaste] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const lastOpenRef = useRef(false);
  if (open && !lastOpenRef.current) {
    setTab(initialTab);
    setStatusMsg(null);
  }
  lastOpenRef.current = open;

  const parsedPreview = useMemo(
    () => (lmPaste.trim() ? parseImportedFlashcards(lmPaste, 'NotebookLM') : []),
    [lmPaste]
  );

  if (!open) return null;

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const raw = await file.text();
      const baseName = file.name.replace(/\.(md|markdown|txt)$/i, '').trim() || '导入的阅读方法';
      const now = Date.now();
      const profile: ReadingMethodProfile = {
        id: `method_${now}_${Math.random().toString(36).slice(2, 6)}`,
        name: baseName,
        content: raw.trim(),
        createdAt: now,
        updatedAt: now,
      };
      onChangeMethods([profile, ...methods]);
      if (activeDocId) {
        onChangeBindings({
          ...bindings,
          byDocId: { ...bindings.byDocId, [activeDocId]: profile.id },
        });
      } else {
        onChangeBindings({ ...bindings, globalId: profile.id });
      }
      setEditingId(null);
      setStatusMsg(`已导入「${baseName}」并设为当前伴读方法`);
    } catch (err) {
      setStatusMsg(`读取文件失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const beginEdit = (m: ReadingMethodProfile) => {
    setEditingId(m.id);
    setDraftName(m.name);
    setDraftContent(m.content);
  };

  const beginNew = () => {
    const now = Date.now();
    const fresh: ReadingMethodProfile = {
      id: `method_${now}_${Math.random().toString(36).slice(2, 6)}`,
      name: '新建阅读方法',
      content: `# 阅读方法名称\n\n## 阅读方式\n- \n\n## 出题规范与难点\n- 当前难度：\n- 出题类型：`,
      createdAt: now,
      updatedAt: now,
    };
    onChangeMethods([fresh, ...methods]);
    setEditingId(fresh.id);
    setDraftName(fresh.name);
    setDraftContent(fresh.content);
  };

  const saveEdit = () => {
    if (!editingId) return;
    const cleanName = draftName.trim() || '未命名方法';
    onChangeMethods(
      methods.map((m) =>
        m.id === editingId
          ? { ...m, name: cleanName, content: draftContent, updatedAt: Date.now() }
          : m
      )
    );
    setEditingId(null);
    setStatusMsg(`已保存「${cleanName}」`);
  };

  const deleteMethod = (id: string) => {
    onChangeMethods(methods.filter((m) => m.id !== id));
    const nextByDoc = { ...bindings.byDocId };
    const nextBySet = { ...bindings.bySetId };
    for (const k of Object.keys(nextByDoc)) {
      if (nextByDoc[k] === id) delete nextByDoc[k];
    }
    for (const k of Object.keys(nextBySet)) {
      if (nextBySet[k] === id) delete nextBySet[k];
    }
    onChangeBindings({
      globalId: bindings.globalId === id ? null : bindings.globalId,
      bySetId: nextBySet,
      byDocId: nextByDoc,
    });
    if (editingId === id) setEditingId(null);
  };

  const bindMethod = (scope: 'doc' | 'set' | 'global' | 'off', methodId: string | null) => {
    if (scope === 'doc' && activeDocId) {
      onChangeBindings({
        ...bindings,
        byDocId: { ...bindings.byDocId, [activeDocId]: methodId },
      });
      setStatusMsg(methodId ? '已绑定到本书专属伴读' : '已在本书停用伴读方法');
    } else if (scope === 'set') {
      onChangeBindings({
        ...bindings,
        bySetId: { ...bindings.bySetId, [studySetId]: methodId },
      });
      setStatusMsg(methodId ? `已绑定到学习集「${studySetName}」` : '已在此学习集停用伴读方法');
    } else if (scope === 'global') {
      onChangeBindings({ ...bindings, globalId: methodId });
      setStatusMsg(methodId ? '已设为全局默认伴读方法' : '已停用全局默认伴读方法');
    } else if (scope === 'off') {
      if (activeDocId) {
        onChangeBindings({
          ...bindings,
          byDocId: { ...bindings.byDocId, [activeDocId]: null },
        });
      } else {
        onChangeBindings({ ...bindings, globalId: null });
      }
      setStatusMsg('已暂时关闭当前伴读指令');
    }
  };

  const handlePasteFromClipboard = async () => {
    try {
      const txt = await navigator.clipboard.readText();
      if (txt) {
        setLmPaste(txt);
        setStatusMsg('已从剪贴板读取内容');
      } else {
        setStatusMsg('剪贴板为空');
      }
    } catch {
      setStatusMsg('无法自动读取剪贴板，请直接长按输入框粘贴');
    }
  };

  const surfaceCls = isDark
    ? 'border-white/[0.1] bg-[#1e1e23] text-[#f2f2f7]'
    : 'border-black/[0.08] bg-white text-[#1c1c22]';
  const mutedCls = isDark ? 'text-[#9898a2]' : 'text-[#6e6e77]';
  const inputCls = isDark
    ? 'border-white/[0.1] bg-[#26262c] text-[#f2f2f7] placeholder:text-[#6e6e78]'
    : 'border-black/[0.08] bg-[#f7f7fb] text-[#1c1c22] placeholder:text-[#9696a2]';

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[3px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`flex max-h-[86vh] w-full max-w-[600px] flex-col overflow-hidden rounded-[18px] border shadow-2xl ${surfaceCls}`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".md,.markdown,.txt,text/markdown,text/plain"
          className="hidden"
          onChange={(e) => void handleImportFile(e)}
        />

        <div
          className={`flex items-center justify-between border-b px-4 py-3 ${
            isDark ? 'border-white/[0.08]' : 'border-black/[0.06]'
          }`}
        >
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTab('methods')}
              className={`inline-flex h-[30px] items-center gap-1.5 rounded-full px-3 text-[12px] font-medium transition-colors ${
                tab === 'methods'
                  ? 'bg-[#6d5dfc] text-white'
                  : isDark
                    ? 'text-[#b4b4be] hover:bg-white/[0.07]'
                    : 'text-[#55555f] hover:bg-black/[0.05]'
              }`}
            >
              <BookOpen size={13} />
              <span>伴读方法库</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('notebooklm')}
              className={`inline-flex h-[30px] items-center gap-1.5 rounded-full px-3 text-[12px] font-medium transition-colors ${
                tab === 'notebooklm'
                  ? 'bg-[#5FB236] text-white'
                  : isDark
                    ? 'text-[#b4b4be] hover:bg-white/[0.07]'
                    : 'text-[#55555f] hover:bg-black/[0.05]'
              }`}
            >
              <Sparkles size={13} />
              <span>粘回 NotebookLM 内容</span>
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className={`flex h-7 w-7 items-center justify-center rounded-full ${
              isDark ? 'hover:bg-white/[0.09]' : 'hover:bg-black/[0.06]'
            }`}
          >
            <X size={15} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {statusMsg && (
            <div
              className={`mb-3 rounded-[10px] px-3 py-2 text-[12px] ${
                isDark ? 'bg-[#6d5dfc]/16 text-[#c6beff]' : 'bg-[#f2efff] text-[#5344df]'
              }`}
            >
              {statusMsg}
            </div>
          )}

          {tab === 'methods' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className={`text-[11.5px] ${mutedCls}`}>
                  导入 Markdown 阅读方法后，AI 将全程按该方法与你的页码进度伴读、出题
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-[30px] items-center gap-1.5 rounded-[9px] bg-[#6d5dfc] px-3 text-[12px] font-medium text-white hover:bg-[#5f4ef5]"
                  >
                    <FileUp size={13} />
                    <span>导入 .md</span>
                  </button>
                  <button
                    type="button"
                    onClick={beginNew}
                    className={`inline-flex h-[30px] items-center gap-1 rounded-[9px] border px-2.5 text-[12px] ${
                      isDark ? 'border-white/[0.12] hover:bg-white/[0.07]' : 'border-black/[0.1] hover:bg-black/[0.04]'
                    }`}
                  >
                    <Plus size={13} />
                    <span>新建</span>
                  </button>
                  {resolvedMethodId && (
                    <button
                      type="button"
                      onClick={() => bindMethod('off', null)}
                      className={`inline-flex h-[30px] items-center rounded-[9px] px-2.5 text-[11.5px] ${mutedCls} hover:underline`}
                    >
                      暂停伴读
                    </button>
                  )}
                </div>
              </div>

              {editingId ? (
                <div
                  className={`space-y-2.5 rounded-[14px] border p-3 ${
                    isDark ? 'border-white/[0.1] bg-white/[0.03]' : 'border-black/[0.07] bg-[#fafafe]'
                  }`}
                >
                  <input
                    type="text"
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    placeholder="方法名称（如：黑格尔辩证精读法）"
                    className={`h-[34px] w-full rounded-[9px] border px-3 text-[13px] font-medium outline-none ${inputCls}`}
                  />
                  <textarea
                    value={draftContent}
                    onChange={(e) => setDraftContent(e.target.value)}
                    rows={10}
                    placeholder="输入 Markdown 格式的阅读方式、出题风格、难点等级与检验规则…"
                    className={`w-full rounded-[9px] border p-3 font-mono text-[12px] leading-relaxed outline-none ${inputCls}`}
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className={`h-[30px] rounded-[8px] px-3 text-[12px] ${mutedCls}`}
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={saveEdit}
                      className="inline-flex h-[30px] items-center gap-1 rounded-[8px] bg-[#6d5dfc] px-3 text-[12px] font-medium text-white hover:bg-[#5f4ef5]"
                    >
                      <Check size={13} />
                      <span>保存方法</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  {methods.map((m) => {
                    const isActive = m.id === resolvedMethodId;
                    const badgeLabel = isActive
                      ? resolvedSource === 'doc'
                        ? '本书伴读中'
                        : resolvedSource === 'set'
                          ? '本学习集伴读中'
                          : '全局默认伴读'
                      : null;
                    return (
                      <div
                        key={m.id}
                        className={`rounded-[13px] border p-3 transition-colors ${
                          isActive
                            ? isDark
                              ? 'border-[#6d5dfc]/45 bg-[#6d5dfc]/[0.09]'
                              : 'border-[#6d5dfc]/35 bg-[#f4f2ff]'
                            : isDark
                              ? 'border-white/[0.08] bg-white/[0.03]'
                              : 'border-black/[0.06] bg-[#fafafe]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <FileText size={13} className="shrink-0 opacity-70" />
                              <span className="truncate text-[13px] font-semibold">{m.name}</span>
                              {badgeLabel && (
                                <span
                                  className={`rounded-full px-1.5 py-[1px] text-[10px] font-medium ${
                                    isDark
                                      ? 'bg-[#6d5dfc]/25 text-[#c7bfff]'
                                      : 'bg-[#6d5dfc]/14 text-[#5344df]'
                                  }`}
                                >
                                  {badgeLabel}
                                </span>
                              )}
                            </div>
                            <div className={`mt-1 line-clamp-2 text-[11.5px] leading-relaxed ${mutedCls}`}>
                              {m.content.replace(/[#*`>]/g, '').trim()}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => beginEdit(m)}
                              className={`rounded-[7px] px-2 py-1 text-[11px] ${
                                isDark ? 'hover:bg-white/[0.09]' : 'hover:bg-black/[0.06]'
                              }`}
                            >
                              编辑
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteMethod(m.id)}
                              aria-label="删除方法"
                              className={`rounded-[7px] p-1 ${mutedCls} hover:text-rose-500`}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                          {activeDocId && (
                            <button
                              type="button"
                              onClick={() => bindMethod('doc', m.id)}
                              className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                                isDark
                                  ? 'border-white/[0.12] hover:border-[#6d5dfc]/60 hover:text-[#c7bfff]'
                                  : 'border-black/[0.1] hover:border-[#6d5dfc]/50 hover:text-[#5344df]'
                              }`}
                            >
                              仅本书使用
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => bindMethod('set', m.id)}
                            className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                              isDark
                                ? 'border-white/[0.12] hover:border-[#6d5dfc]/60 hover:text-[#c7bfff]'
                                : 'border-black/[0.1] hover:border-[#6d5dfc]/50 hover:text-[#5344df]'
                            }`}
                          >
                            绑定本学习集
                          </button>
                          <button
                            type="button"
                            onClick={() => bindMethod('global', m.id)}
                            className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                              isDark
                                ? 'border-white/[0.12] hover:border-[#6d5dfc]/60 hover:text-[#c7bfff]'
                                : 'border-black/[0.1] hover:border-[#6d5dfc]/50 hover:text-[#5344df]'
                            }`}
                          >
                            设为全局默认
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {methods.length === 0 && (
                    <div className={`py-8 text-center text-[12px] ${mutedCls}`}>
                      暂无方法文件，点击右上角「导入 .md」或「新建」开始。
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {tab === 'notebooklm' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className={`text-[12px] ${mutedCls}`}>
                  把 NotebookLM 生成的题目、解答、测验总结直接粘贴进来（绑定《{activeDocTitle || studySetName}》第 {currentPage || 1} 页）：
                </div>
                <button
                  type="button"
                  onClick={() => void handlePasteFromClipboard()}
                  className={`inline-flex h-[28px] shrink-0 items-center gap-1 rounded-[8px] border px-2.5 text-[11.5px] font-medium ${
                    isDark ? 'border-white/[0.12] hover:bg-white/[0.08]' : 'border-black/[0.1] hover:bg-black/[0.05]'
                  }`}
                >
                  <Copy size={12} />
                  <span>读取剪贴板</span>
                </button>
              </div>

              <textarea
                value={lmPaste}
                onChange={(e) => setLmPaste(e.target.value)}
                rows={9}
                placeholder={'粘贴 NotebookLM 的回答、题单或解析…\n例如：\nQ: 齐泽克如何区分“症状”与“幻象”？\nA: 症状是象征界中的裂缝……'}
                className={`w-full rounded-[12px] border p-3 text-[12.5px] leading-relaxed outline-none ${inputCls}`}
              />

              {parsedPreview.length > 0 && (
                <div className={`text-[11.5px] ${isDark ? 'text-emerald-300' : 'text-emerald-700'}`}>
                  已自动识别到 <strong>{parsedPreview.length}</strong> 条可导入为 FSRS 复习闪卡的 Q&A 卡片
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!lmPaste.trim() || busyAction !== null}
                  onClick={async () => {
                    setBusyAction('notes');
                    try {
                      await onImportNotebookLmToNotes(lmPaste.trim());
                      setStatusMsg(`已存入《${activeDocTitle || studySetName}》第 ${currentPage || 1} 页 Markdown 笔记`);
                    } catch (err) {
                      setStatusMsg(`写入笔记失败：${err instanceof Error ? err.message : String(err)}`);
                    } finally {
                      setBusyAction(null);
                    }
                  }}
                  className="inline-flex h-[34px] items-center gap-1.5 rounded-[10px] bg-[#6d5dfc] px-3.5 text-[12px] font-medium text-white hover:bg-[#5f4ef5] disabled:opacity-45"
                >
                  <NotebookPen size={13} />
                  <span>{busyAction === 'notes' ? '保存中…' : '存入本页笔记'}</span>
                </button>

                <button
                  type="button"
                  disabled={parsedPreview.length === 0 || busyAction !== null}
                  onClick={async () => {
                    setBusyAction('cards');
                    try {
                      const count = await onImportNotebookLmToCards(lmPaste.trim());
                      setStatusMsg(`已导入 ${count} 张 FSRS 复习闪卡（标签：NotebookLM）`);
                    } catch (err) {
                      setStatusMsg(`导入闪卡失败：${err instanceof Error ? err.message : String(err)}`);
                    } finally {
                      setBusyAction(null);
                    }
                  }}
                  className="inline-flex h-[34px] items-center gap-1.5 rounded-[10px] bg-[#5FB236] px-3.5 text-[12px] font-medium text-white hover:bg-[#519c2c] disabled:opacity-45"
                >
                  <Layers size={13} />
                  <span>{busyAction === 'cards' ? '导入中…' : `转为闪卡 (${parsedPreview.length})`}</span>
                </button>

                <button
                  type="button"
                  disabled={!lmPaste.trim()}
                  onClick={() => {
                    onSendNotebookLmToChat(lmPaste.trim());
                    onClose();
                  }}
                  className={`inline-flex h-[34px] items-center gap-1.5 rounded-[10px] border px-3.5 text-[12px] font-medium disabled:opacity-45 ${
                    isDark ? 'border-white/[0.14] hover:bg-white/[0.08]' : 'border-black/[0.1] hover:bg-black/[0.05]'
                  }`}
                >
                  <Send size={13} />
                  <span>发给 AI 批改/追问</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
