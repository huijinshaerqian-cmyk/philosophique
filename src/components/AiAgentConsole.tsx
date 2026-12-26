import { useEffect, useRef, useState } from 'react';
import {
  BookMarked,
  CheckCircle2,
  Cpu,
  FolderKanban,
  Languages,
  Layers,
  Loader2,
  Network,
  Play,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Timer,
  Trash2,
  Volume2,
  XCircle,
} from 'lucide-react';
import type {
  AiAgentActionResult,
  AiAgentPermissions,
  LookupHistoryEntry,
  UiTheme,
} from '../../shared/types';
import { api } from '../api/client';
import { speakSingleText } from '../utils/speechTts';

interface AgentMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  actions?: AiAgentActionResult[];
  model?: string;
}

const PERM_STORAGE_KEY = 'studyreader.aiAgentPermissions.v1';

function loadPermissions(): AiAgentPermissions {
  try {
    const raw = window.localStorage.getItem(PERM_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AiAgentPermissions>;
      return {
        library: parsed.library !== false,
        lookup: parsed.lookup !== false,
        flashcards: parsed.flashcards !== false,
        notesAndMindmap: parsed.notesAndMindmap !== false,
        pomodoro: parsed.pomodoro !== false,
        autoExecute: parsed.autoExecute !== false,
      };
    }
  } catch {
    // ignore
  }
  return {
    library: true,
    lookup: true,
    flashcards: true,
    notesAndMindmap: true,
    pomodoro: true,
    autoExecute: true,
  };
}

const QUICK_COMMANDS: Array<{ label: string; prompt: string; icon: typeof FolderKanban }> = [
  {
    label: '自动整理书架',
    prompt:
      '请查看我全部学习集里的所有文档：1) 按学科或主题自动归类到合适的学习集（必要时新建学习集并移动文档）；2) 顺手把带 z-library、1lib、下划线等杂乱字符的书名清理成规范书名。直接执行并汇报结果。',
    icon: FolderKanban,
  },
  {
    label: '清理杂乱书名',
    prompt:
      '请扫描我全部文档，把所有包含 (z-library.sk)、(Z-Library)、多余下划线或乱码后缀的书名批量清理成干净规范的书名（保留作者和译者），直接执行。',
    icon: BookMarked,
  },
  {
    label: '生词本一键制卡',
    prompt:
      '请查看我最近查词生词本里所有「未制卡」的词条，全部制作成高质量 FSRS 生词闪卡（正面写外语词和音标，背面写精准释义与简短学术例句），直接加入当前学习集。',
    icon: Languages,
  },
  {
    label: '摘录批量制闪卡',
    prompt:
      '请根据当前学习集最近的摘录和批注，提炼核心概念与论证关系，直接生成 6-8 张高质量 FSRS 问答或挖空闪卡加入当前学习集。',
    icon: Layers,
  },
  {
    label: '复习计划 + 番茄钟',
    prompt:
      '请结合我当前学习集的阅读进度、未复习闪卡和生词本，为我制定一份简明的接下来 25 分钟专注学习方案，并立刻帮我开启一个 25 分钟的专注番茄钟。',
    icon: Timer,
  },
];

export interface AiAgentConsoleProps {
  studySetId: string;
  activeDocId?: string | null;
  theme: UiTheme;
  initialPromptSignal?: { prompt: string; nonce: number } | null;
  onClearPromptSignal?: () => void;
  onWorkspaceMutated: () => Promise<void> | void;
  onStartPomodoro?: (minutes: number, label: string) => void;
  onOpenAiSettings: () => void;
}

export default function AiAgentConsole({
  studySetId,
  activeDocId = null,
  theme,
  initialPromptSignal,
  onClearPromptSignal,
  onWorkspaceMutated,
  onStartPomodoro,
  onOpenAiSettings,
}: AiAgentConsoleProps) {
  const isDark = theme === 'dark';
  const [permissions, setPermissions] = useState<AiAgentPermissions>(loadPermissions);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [lookups, setLookups] = useState<LookupHistoryEntry[]>([]);
  const [showLookups, setShowLookups] = useState(false);
  const [localStatus, setLocalStatus] = useState<{
    running: boolean;
    available: boolean;
    modelAlias: string;
  } | null>(null);
  const [startingLocal, setStartingLocal] = useState(false);

  const listRef = useRef<HTMLDivElement | null>(null);
  const handledPromptRef = useRef<number>(0);

  const refreshLookups = () => {
    api
      .listLookupHistory()
      .then((list) => setLookups(list || []))
      .catch(() => {});
  };

  useEffect(() => {
    refreshLookups();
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

  useEffect(() => {
    try {
      window.localStorage.setItem(PERM_STORAGE_KEY, JSON.stringify(permissions));
    } catch {
      // ignore
    }
  }, [permissions]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy]);

  const togglePerm = (key: keyof AiAgentPermissions) => {
    setPermissions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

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

  const runPrompt = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || busy) return;
    const userMsg: AgentMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text,
    };
    const history = messages.slice(-8).map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, userMsg]);
    if (overrideText === undefined) setInput('');
    setBusy(true);

    try {
      const res = await api.runAgent({
        message: text,
        activeSetId: studySetId || undefined,
        activeDocId: activeDocId || undefined,
        history,
        permissions,
      });

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: res.reply,
          actions: res.actions,
          model: res.model,
        },
      ]);

      if (res.mutated) {
        await onWorkspaceMutated();
        refreshLookups();
      }
      if (res.startPomodoro && onStartPomodoro) {
        onStartPomodoro(res.startPomodoro.minutes, res.startPomodoro.label);
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          content: `执行失败：${err instanceof Error ? err.message : String(err)}\n\n如果尚未配置模型，可点击上方「启动本机 Qwen3.5」或在设置中填写 API Key。`,
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!initialPromptSignal || initialPromptSignal.nonce === handledPromptRef.current) return;
    handledPromptRef.current = initialPromptSignal.nonce;
    void runPrompt(initialPromptSignal.prompt);
    onClearPromptSignal?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPromptSignal]);

  const uncardedLookupsCount = lookups.filter((l) => !l.cardCreated).length;
  const mutedText = isDark ? 'text-[#8e8e93]' : 'text-[#6e6e73]';
  const cardCls = isDark ? 'updf-tile-dark text-[#f2f2f7]' : 'updf-tile-light text-[#1c1c1e]';
  const borderCol = isDark ? 'border-white/[0.07]' : 'border-black/[0.06]';

  const permBadges: Array<{ key: keyof AiAgentPermissions; label: string; icon: typeof FolderKanban }> = [
    { key: 'library', label: '书架整理', icon: FolderKanban },
    { key: 'lookup', label: '查词生词', icon: Languages },
    { key: 'flashcards', label: '闪卡制作', icon: Layers },
    { key: 'notesAndMindmap', label: '脑图笔记', icon: Network },
    { key: 'pomodoro', label: '番茄钟', icon: Timer },
  ];

  return (
    <div className="flex flex-col gap-4">
      {/* Top Permissions & Local Engine Bar */}
      <div className={`rounded-[16px] p-4 ${cardCls}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck size={16} className="text-[#7463ff]" />
            <span className="text-[13.5px] font-semibold">AI 工作区全自动权限</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                isDark ? 'bg-emerald-500/15 text-emerald-300' : 'bg-emerald-500/12 text-emerald-700'
              }`}
            >
              自动执行中
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {localStatus?.running ? (
              <span
                className={`inline-flex h-[28px] items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium ${
                  isDark ? 'bg-white/[0.07] text-[#d1d1d6]' : 'bg-black/[0.05] text-[#3a3a3c]'
                }`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                Qwen3.5 本地就绪
              </span>
            ) : localStatus?.available ? (
              <button
                type="button"
                disabled={startingLocal}
                onClick={() => void handleStartLocalQwen()}
                className="updf-ai-btn inline-flex h-[28px] items-center gap-1.5 rounded-full px-3 text-[11px] font-medium"
              >
                {startingLocal ? <Loader2 size={11} className="animate-spin" /> : <Play size={10} fill="currentColor" />}
                <span>{startingLocal ? '启动千问中…' : '启动本机 Qwen3.5'}</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => setShowLookups((v) => !v)}
              className={`inline-flex h-[28px] items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors ${
                showLookups
                  ? 'updf-ai-btn'
                  : isDark
                    ? 'bg-white/[0.07] text-[#d1d1d6] hover:bg-white/[0.12]'
                    : 'bg-black/[0.05] text-[#3a3a3c] hover:bg-black/[0.09]'
              }`}
            >
              <Languages size={12} />
              <span>生词本 ({lookups.length})</span>
              {uncardedLookupsCount > 0 && (
                <span className="ml-0.5 rounded-full bg-amber-500/20 px-1.5 text-[10px] text-amber-500">
                  {uncardedLookupsCount} 待制卡
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onOpenAiSettings}
              className={`flex h-[28px] w-[28px] items-center justify-center rounded-full transition-colors ${
                isDark ? 'bg-white/[0.07] text-[#a1a1a6] hover:text-white' : 'bg-black/[0.05] text-[#555] hover:text-black'
              }`}
              data-tip="模型配置"
            >
              <Settings2 size={13.5} />
            </button>
          </div>
        </div>

        {/* Permission Toggle Pills */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {permBadges.map((p) => {
            const Icon = p.icon;
            const on = permissions[p.key];
            return (
              <button
                key={p.key}
                type="button"
                onClick={() => togglePerm(p.key)}
                className={`inline-flex h-[27px] items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-medium transition-all ${
                  on
                    ? isDark
                      ? 'border-[#7463ff]/45 bg-[#7463ff]/16 text-[#d2ccff]'
                      : 'border-[#6d5dfc]/35 bg-[#6d5dfc]/10 text-[#5b4ce8]'
                    : isDark
                      ? 'border-white/[0.08] bg-white/[0.03] text-[#7c7c85]'
                      : 'border-black/[0.08] bg-black/[0.02] text-[#8e8e93]'
                }`}
              >
                <Icon size={12} />
                <span>{p.label}</span>
              </button>
            );
          })}
        </div>

        {/* Optional Collapsible Vocabulary Lookup History Drawer */}
        {showLookups && (
          <div className={`mt-3 border-t pt-3 ${borderCol}`}>
            <div className="mb-2 flex items-center justify-between">
              <span className={`text-[11.5px] font-medium ${mutedText}`}>
                最近圈词查词记录（AI 可直接读取并批量制作闪卡）
              </span>
              {uncardedLookupsCount > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runPrompt(QUICK_COMMANDS[2].prompt)}
                  className="updf-ai-btn inline-flex h-[24px] items-center gap-1 rounded-full px-2.5 text-[11px] font-medium"
                >
                  <Sparkles size={11} />
                  <span>一键全转闪卡 ({uncardedLookupsCount})</span>
                </button>
              )}
            </div>
            {lookups.length === 0 ? (
              <div className={`py-4 text-center text-[12px] ${mutedText}`}>
                还没有查词记录 · 在看书时划选外语单词即可自动沉淀到这里
              </div>
            ) : (
              <div className="grid max-h-[210px] grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                {lookups.slice(0, 24).map((item) => (
                  <div
                    key={item.id}
                    className={`flex items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 text-[12px] ${
                      isDark ? 'bg-white/[0.04]' : 'bg-black/[0.03]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-semibold">{item.sourceText}</span>
                        {item.phonetic && (
                          <span className={`truncate font-mono text-[10.5px] ${mutedText}`}>
                            {item.phonetic}
                          </span>
                        )}
                        {item.cardCreated && (
                          <span className="shrink-0 rounded bg-emerald-500/15 px-1 text-[9.5px] text-emerald-500">
                            已制卡
                          </span>
                        )}
                      </div>
                      <div className={`truncate text-[11px] ${mutedText}`}>{item.translation}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => speakSingleText(item.sourceText, { lang: item.detectedLang })}
                        className="rounded p-1 opacity-65 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
                      >
                        <Volume2 size={12.5} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void api.deleteLookupHistory(item.id).then(refreshLookups);
                        }}
                        className="rounded p-1 opacity-55 hover:bg-rose-500/15 hover:text-rose-500 hover:opacity-100"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Quick One-Click Agent Actions */}
      <div className="flex flex-wrap gap-2">
        {QUICK_COMMANDS.map((cmd) => {
          const Icon = cmd.icon;
          return (
            <button
              key={cmd.label}
              type="button"
              disabled={busy}
              onClick={() => void runPrompt(cmd.prompt)}
              className={`inline-flex h-[34px] items-center gap-1.5 rounded-full px-3.5 text-[12px] font-medium transition-all disabled:opacity-45 ${
                isDark
                  ? 'bg-[#242429] text-[#e5e5ea] hover:bg-[#2e2e36]'
                  : 'bg-white text-[#2c2c2e] shadow-[0_2px_8px_rgba(0,0,0,0.04)] hover:bg-white/80'
              }`}
            >
              <Icon size={13.5} className="text-[#7463ff]" />
              <span>{cmd.label}</span>
            </button>
          );
        })}
      </div>

      {/* Conversation & Live Execution Receipt Stream */}
      <div className={`flex flex-col overflow-hidden rounded-[16px] ${cardCls}`}>
        <div
          ref={listRef}
          className="min-h-[260px] max-h-[440px] space-y-3.5 overflow-y-auto px-4 py-4"
        >
          {messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-[14px] bg-[#7463ff]/12 text-[#7463ff]">
                <Sparkles size={20} />
              </div>
              <div className="text-[14px] font-semibold">直接吩咐，我会直接动手处理</div>
              <div className={`mt-1 max-w-md text-[12px] leading-relaxed ${mutedText}`}>
                例如：「把书架里的现象学 PDF 归到一个新学习集并去掉 z-library 后缀」「查一下 Dasein、Vorhandenheit 并做成闪卡」「帮我开一个 45 分钟番茄钟精读当前文档」
              </div>
            </div>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[88%] rounded-[14px] px-3.5 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap ${
                    m.role === 'user'
                      ? 'updf-ai-btn text-white'
                      : isDark
                        ? 'bg-white/[0.06] text-[#ececf0]'
                        : 'bg-black/[0.045] text-[#1c1c1e]'
                  }`}
                >
                  {m.content}
                </div>

                {/* Transparent Executed Action Receipts */}
                {m.actions && m.actions.length > 0 && (
                  <div className="mt-2 flex max-w-[92%] flex-wrap gap-1.5">
                    {m.actions.map((act, idx) => (
                      <div
                        key={`${m.id}-act-${idx}`}
                        className={`inline-flex items-center gap-1.5 rounded-[9px] border px-2.5 py-1 text-[11.5px] ${
                          act.ok
                            ? isDark
                              ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                              : 'border-emerald-600/20 bg-emerald-50 text-emerald-700'
                            : isDark
                              ? 'border-rose-500/25 bg-rose-500/10 text-rose-300'
                              : 'border-rose-500/20 bg-rose-50 text-rose-700'
                        }`}
                      >
                        {act.ok ? <CheckCircle2 size={12.5} /> : <XCircle size={12.5} />}
                        <span className="font-medium">{act.summary}</span>
                        {act.detail && <span className="opacity-75">· {act.detail}</span>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}

          {busy && (
            <div className={`flex items-center gap-2 text-[12.5px] ${mutedText}`}>
              <Loader2 size={14} className="animate-spin text-[#7463ff]" />
              <span>AI 管家正在读取书架并执行操作…</span>
            </div>
          )}
        </div>

        {/* Input Box */}
        <div className={`border-t p-3 ${borderCol}`}>
          <div
            className={`flex items-end gap-2 rounded-[12px] px-3 py-2 ${
              isDark ? 'updf-ai-input-dark' : 'updf-ai-input-light'
            }`}
          >
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void runPrompt();
                }
              }}
              placeholder="告诉 AI 要怎么整理书架、查词、制卡、写笔记或启动番茄钟…（Enter 发送）"
              className={`min-w-0 flex-1 resize-none bg-transparent text-[13px] leading-relaxed outline-none ${
                isDark
                  ? 'text-[#f2f2f7] placeholder:text-[#6e6e73]'
                  : 'text-[#1c1c1e] placeholder:text-[#98989d]'
              }`}
            />
            <button
              type="button"
              disabled={busy || !input.trim()}
              onClick={() => void runPrompt()}
              className="updf-ai-btn flex h-9 w-11 shrink-0 items-center justify-center rounded-[10px] disabled:opacity-40"
              aria-label="发送指令"
            >
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
            </button>
          </div>
          <div className={`mt-1.5 flex items-center justify-between px-1 text-[10.5px] ${mutedText}`}>
            <span className="inline-flex items-center gap-1">
              <Cpu size={11} />
              支持全自动整理学习集、移动文档、清理书名、生词制卡与番茄钟联动
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
