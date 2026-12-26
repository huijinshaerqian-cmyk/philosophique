import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ClipboardPaste,
  ExternalLink,
  Globe,
  RotateCw,
  Sparkles,
} from 'lucide-react';
import type { BacklinkAnchor, Excerpt, UiTheme } from '../../shared/types';
import { htmlToMarkdown } from '../utils/markdownExport';
import {
  isNativeAndroidRuntime,
  nativeEmbeddedBrowser,
} from '../platform/nativeEmbeddedBrowser';

interface PresetSite {
  id: 'gemini' | 'notebooklm' | 'custom';
  label: string;
  url: string;
  accent: string;
}

const PRESET_SITES: PresetSite[] = [
  {
    id: 'gemini',
    label: 'Gemini',
    url: 'https://gemini.google.com/app',
    accent: 'from-[#4285f4] to-[#8b5cf6]',
  },
  {
    id: 'notebooklm',
    label: 'NotebookLM',
    url: 'https://notebooklm.google.com/',
    accent: 'from-[#10b981] to-[#3b82f6]',
  },
];

const FRAME_BLOCKED_HOSTS = [
  'gemini.google.com',
  'notebooklm.google.com',
  'accounts.google.com',
  'google.com',
  'chatgpt.com',
  'chat.openai.com',
  'claude.ai',
];

function isElectronRuntime(): boolean {
  if (typeof window !== 'undefined' && (window as unknown as { __STUDYREADER_ELECTRON__?: boolean }).__STUDYREADER_ELECTRON__) {
    return true;
  }
  if (typeof navigator === 'undefined') return false;
  return /electron/i.test(navigator.userAgent);
}

function isHostFrameBlocked(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    return FRAME_BLOCKED_HOSTS.some(
      (h) => u.hostname === h || u.hostname.endsWith(`.${h}`)
    );
  } catch {
    return false;
  }
}

function normalizeUrl(raw: string): string {
  const s = raw.trim();
  if (!s) return 'https://gemini.google.com/app';
  if (/^https?:\/\//i.test(s)) return s;
  return `https://${s}`;
}

export interface EmbeddedBrowserPaneProps {
  theme: UiTheme;
  activeDocId: string | null;
  activeDocTitle: string;
  currentPage: number;
  excerpts: Excerpt[];
  onCreateExcerpt?: (payload: {
    anchor: BacklinkAnchor;
    kind: 'crop' | 'text';
    text: string;
    color: string;
    tags?: string[];
  }) => Promise<void>;
}

export default function EmbeddedBrowserPane({
  theme,
  activeDocId,
  activeDocTitle,
  currentPage,
  excerpts,
  onCreateExcerpt,
}: EmbeddedBrowserPaneProps) {
  const isDark = theme === 'dark';
  const isElectron = useMemo(() => isElectronRuntime(), []);
  const isAndroidNative = useMemo(() => isNativeAndroidRuntime(), []);

  const [activeSite, setActiveSite] = useState<'gemini' | 'notebooklm' | 'custom'>('gemini');
  const [url, setUrl] = useState('https://gemini.google.com/app');
  const [urlInput, setUrlInput] = useState('https://gemini.google.com/app');
  const [reloadNonce, setReloadNonce] = useState(0);

  const [dragActive, setDragActive] = useState(false);
  const [dropStatus, setDropStatus] = useState<string | null>(null);
  const [copiedContext, setCopiedContext] = useState(false);

  const popupRef = useRef<Window | null>(null);
  const webviewRef = useRef<HTMLElement | null>(null);
  const androidHostRef = useRef<HTMLDivElement | null>(null);
  const androidOpenedRef = useRef(false);

  const blockedInWeb = !isElectron && !isAndroidNative && isHostFrameBlocked(url);

  // Native Android Overlay WebView lifecycle: binds precisely to the right panel container!
  useEffect(() => {
    if (!isAndroidNative) return;
    const el = androidHostRef.current;
    if (!el) return;

    const syncBounds = () => {
      const rect = el.getBoundingClientRect();
      const visible = rect.width > 20 && rect.height > 20;
      if (!visible) {
        if (androidOpenedRef.current) {
          void nativeEmbeddedBrowser.setVisible({ visible: false }).catch(() => {});
        }
        return;
      }
      const bounds = {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
      if (!androidOpenedRef.current) {
        androidOpenedRef.current = true;
        void nativeEmbeddedBrowser.open({ url, ...bounds }).catch(() => {});
      } else {
        void nativeEmbeddedBrowser.setVisible({ visible: true }).catch(() => {});
        void nativeEmbeddedBrowser.setBounds(bounds).catch(() => {});
      }
    };

    syncBounds();
    const ro = new ResizeObserver(syncBounds);
    ro.observe(el);
    window.addEventListener('resize', syncBounds);
    const interval = window.setInterval(syncBounds, 600);

    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncBounds);
      window.clearInterval(interval);
      androidOpenedRef.current = false;
      void nativeEmbeddedBrowser.close().catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAndroidNative]);

  useEffect(() => {
    if (!isAndroidNative || !androidOpenedRef.current) return;
    void nativeEmbeddedBrowser.loadUrl({ url }).catch(() => {});
  }, [isAndroidNative, url]);

  // Keep address bar synchronized with navigation inside native Electron <webview>
  useEffect(() => {
    if (!isElectron) return;
    const wv = webviewRef.current;
    if (!wv) return;
    const onNav = (ev: Event) => {
      const nextUrl = (ev as Event & { url?: string }).url;
      if (nextUrl) {
        setUrlInput(nextUrl);
        if (nextUrl.includes('gemini.google.com')) setActiveSite('gemini');
        else if (nextUrl.includes('notebooklm.google.com')) setActiveSite('notebooklm');
      }
    };
    wv.addEventListener('did-navigate', onNav);
    wv.addEventListener('did-navigate-in-page', onNav);
    return () => {
      wv.removeEventListener('did-navigate', onNav);
      wv.removeEventListener('did-navigate-in-page', onNav);
    };
  }, [isElectron, reloadNonce]);

  const selectPreset = (preset: PresetSite) => {
    setActiveSite(preset.id);
    setUrl(preset.url);
    setUrlInput(preset.url);
  };

  const navigateToInput = () => {
    const target = normalizeUrl(urlInput);
    setUrl(target);
    setUrlInput(target);
    if (target.includes('gemini.google.com')) setActiveSite('gemini');
    else if (target.includes('notebooklm.google.com')) setActiveSite('notebooklm');
    else setActiveSite('custom');
  };

  const openCompanionWindow = (targetUrl = url) => {
    const width = Math.min(540, Math.max(420, Math.round(window.screen.availWidth * 0.36)));
    const height = Math.max(660, window.screen.availHeight - 90);
    const left = Math.max(0, window.screen.availWidth - width - 16);
    const top = 40;
    const features = `popup=yes,width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`;
    const win = window.open(targetUrl, 'studyreader_ai_companion', features);
    if (win) {
      popupRef.current = win;
      win.focus();
    }
  };

  const saveDroppedTextAsNote = async (rawHtml: string, rawPlain: string) => {
    if (!onCreateExcerpt || !activeDocId) return;
    const markdown = htmlToMarkdown(rawHtml, rawPlain);
    if (!markdown) return;

    const sourceTag =
      activeSite === 'gemini'
        ? 'Gemini'
        : activeSite === 'notebooklm'
          ? 'NotebookLM'
          : '网页摘录';
    const color = activeSite === 'notebooklm' ? '#5FB236' : '#A28AE5';

    await onCreateExcerpt({
      anchor: {
        docId: activeDocId,
        docTitle: activeDocTitle,
        page: currentPage || 1,
      },
      kind: 'text',
      text: markdown,
      color,
      tags: [sourceTag],
    });
    setDropStatus(`已存入第 ${currentPage} 页笔记（来源：${sourceTag}）`);
    window.setTimeout(() => setDropStatus(null), 2600);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const html = e.dataTransfer.getData('text/html');
    const plain = e.dataTransfer.getData('text/plain');
    if (html || plain) {
      void saveDroppedTextAsNote(html, plain);
    }
  };

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setDropStatus('剪贴板为空');
        window.setTimeout(() => setDropStatus(null), 1800);
        return;
      }
      await saveDroppedTextAsNote('', text);
    } catch {
      setDropStatus('无法读取剪贴板，请直接选中文字拖入下方区域');
      window.setTimeout(() => setDropStatus(null), 2600);
    }
  };

  const copyDocContextForExternalAi = async () => {
    const docItems = excerpts
      .filter((e) => !activeDocId || e.anchor.docId === activeDocId)
      .slice(0, 12);
    const lines = [
      `我正在阅读《${activeDocTitle}》（当前在第 ${currentPage} 页），以下是我标注的摘录：`,
      '',
      ...docItems.map((e, i) => `${i + 1}. [P.${e.anchor.page}] ${e.text || '（图片摘录）'}`),
      '',
      '请结合这些内容帮我深入分析：',
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedContext(true);
      window.setTimeout(() => setCopiedContext(false), 1800);
    } catch {
      // ignore
    }
  };

  const borderCol = isDark ? 'border-white/[0.07]' : 'border-black/[0.07]';
  const mutedText = isDark ? 'text-[#8e8e93]' : 'text-[#7a7a80]';
  const cardSurface = isDark
    ? 'bg-[#26262b] border-white/[0.08]'
    : 'bg-white border-black/[0.08] shadow-xs';

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Preset Quick Tabs: Gemini / NotebookLM / Custom URL */}
      <div className={`flex shrink-0 items-center gap-1.5 border-b px-3 py-2 ${borderCol}`}>
        {PRESET_SITES.map((p) => {
          const active = activeSite === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => selectPreset(p)}
              className={`inline-flex h-[28px] items-center gap-1.5 rounded-[8px] px-2.5 text-[12px] font-medium transition-all ${
                active
                  ? `bg-gradient-to-r ${p.accent} text-white shadow-sm`
                  : isDark
                    ? 'bg-white/[0.06] text-[#c7c7cc] hover:bg-white/[0.11] hover:text-white'
                    : 'bg-black/[0.05] text-[#48484a] hover:bg-black/[0.09]'
              }`}
            >
              {p.id === 'gemini' ? <Sparkles size={12} /> : <BookOpen size={12} />}
              <span>{p.label}</span>
            </button>
          );
        })}

        {!isElectron && !isAndroidNative && (
          <button
            type="button"
            onClick={() => openCompanionWindow(url)}
            className={`ml-auto inline-flex h-[28px] items-center gap-1 rounded-[8px] px-2 text-[11.5px] font-medium transition-colors ${
              isDark
                ? 'bg-white/[0.07] text-[#d1d1d6] hover:bg-white/[0.13] hover:text-white'
                : 'bg-black/[0.05] text-[#3a3a3c] hover:bg-black/[0.1]'
            }`}
          >
            <ExternalLink size={12} />
            <span>伴随窗</span>
          </button>
        )}
      </div>

      {/* Slim Address Bar */}
      <div className={`flex shrink-0 items-center gap-1 border-b px-2.5 py-1.5 ${borderCol}`}>
        <button
          type="button"
          onClick={() => {
            if (isAndroidNative) {
              void nativeEmbeddedBrowser.goBack().catch(() => {});
              return;
            }
            const wv = webviewRef.current as (HTMLElement & { goBack?: () => void }) | null;
            wv?.goBack?.();
          }}
          className={`flex h-6 w-6 items-center justify-center rounded-[6px] opacity-65 hover:opacity-100 ${
            isDark ? 'hover:bg-white/10' : 'hover:bg-black/[0.06]'
          }`}
        >
          <ArrowLeft size={13} />
        </button>
        <button
          type="button"
          onClick={() => {
            if (isAndroidNative) {
              void nativeEmbeddedBrowser.goForward().catch(() => {});
              return;
            }
            const wv = webviewRef.current as (HTMLElement & { goForward?: () => void }) | null;
            wv?.goForward?.();
          }}
          className={`flex h-6 w-6 items-center justify-center rounded-[6px] opacity-65 hover:opacity-100 ${
            isDark ? 'hover:bg-white/10' : 'hover:bg-black/[0.06]'
          }`}
        >
          <ArrowRight size={13} />
        </button>
        <button
          type="button"
          onClick={() => {
            if (isAndroidNative) {
              void nativeEmbeddedBrowser.reload().catch(() => {});
              return;
            }
            const wv = webviewRef.current as (HTMLElement & { reload?: () => void }) | null;
            if (wv?.reload) wv.reload();
            else setReloadNonce((n) => n + 1);
          }}
          className={`flex h-6 w-6 items-center justify-center rounded-[6px] opacity-65 hover:opacity-100 ${
            isDark ? 'hover:bg-white/10' : 'hover:bg-black/[0.06]'
          }`}
        >
          <RotateCw size={12.5} />
        </button>
        <input
          type="text"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') navigateToInput();
          }}
          placeholder="输入网址按回车访问…"
          className={`h-[26px] min-w-0 flex-1 rounded-[7px] border px-2.5 text-[11.5px] outline-none ${
            isDark
              ? 'border-white/[0.08] bg-[#18181b] text-[#e5e5ea] focus:border-[#7463ff]/60'
              : 'border-black/[0.08] bg-white text-[#1c1c1e] focus:border-[#6d5dfc]/60'
          }`}
        />
      </div>

      {/* Main Embedded Viewport */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {isAndroidNative ? (
          /* Native Android Overlay WebView mounts seamlessly over this exact rectangle — zero popup! */
          <div
            ref={androidHostRef}
            className="flex h-full w-full items-center justify-center bg-transparent text-[12px] opacity-55"
          >
            正在加载原生内嵌浏览器…
          </div>
        ) : isElectron ? (
          /* Real Native Electron <webview> — embeds logged-in Gemini & NotebookLM directly! */
          <webview
            ref={webviewRef as never}
            key={`wv-${reloadNonce}`}
            src={url}
            partition="persist:google-ai"
            allowpopups
            style={{ width: '100%', height: '100%', display: 'inline-flex' }}
          />
        ) : !blockedInWeb ? (
          <iframe
            key={`if-${url}-${reloadNonce}`}
            src={url}
            title="内嵌网页"
            className="h-full w-full border-0 bg-white"
            sandbox="allow-same-origin allow-scripts allow-forms allow-popups"
          />
        ) : (
          /* Web Preview Mode fallback for Google X-Frame-Options sites */
          <div className="flex h-full flex-col justify-center gap-3.5 overflow-y-auto p-4">
            <div className={`rounded-[14px] border p-4 ${cardSurface}`}>
              <div className="flex items-center gap-2.5">
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-gradient-to-br text-white ${
                    activeSite === 'notebooklm'
                      ? 'from-[#10b981] to-[#3b82f6]'
                      : 'from-[#4285f4] to-[#8b5cf6]'
                  }`}
                >
                  {activeSite === 'notebooklm' ? <BookOpen size={17} /> : <Sparkles size={17} />}
                </span>
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold">
                    {activeSite === 'notebooklm' ? 'NotebookLM' : 'Gemini App'} 伴随研学
                  </div>
                  <div className={`truncate text-[11px] ${mutedText}`}>{url}</div>
                </div>
              </div>

              <div className="mt-3.5 space-y-2">
                <button
                  type="button"
                  onClick={() => openCompanionWindow(url)}
                  className="updf-ai-btn flex h-[36px] w-full items-center justify-center gap-1.5 rounded-[10px] text-[12.5px] font-medium"
                >
                  <ExternalLink size={14} />
                  <span>
                    在右侧打开 {activeSite === 'notebooklm' ? 'NotebookLM' : 'Gemini'} 伴随窗
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => void copyDocContextForExternalAi()}
                  className={`flex h-[34px] w-full items-center justify-center gap-1.5 rounded-[10px] border text-[12px] font-medium transition-colors ${
                    isDark
                      ? 'border-white/[0.1] bg-white/[0.05] text-[#e5e5ea] hover:bg-white/[0.1]'
                      : 'border-black/[0.08] bg-black/[0.03] text-[#1c1c1e] hover:bg-black/[0.07]'
                  }`}
                >
                  {copiedContext ? <Check size={13.5} className="text-emerald-400" /> : <Globe size={13.5} />}
                  <span>
                    {copiedContext ? '已复制本篇摘录上下文，直接粘贴提问' : '一键复制本篇摘录发给 AI'}
                  </span>
                </button>
              </div>

              <p className={`mt-3 text-[11px] leading-relaxed ${mutedText}`}>
                提示：普通浏览器会拦截 Google 页面的 iframe 嵌入；现阶段点上方「伴随窗」即可并排阅读并把回答直接拖进下方笔记槽。打包成 Windows 桌面端（Electron）后，这里将自动切换为原生内嵌窗口，无需弹窗。
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Persistent Drag-and-Drop Inbox: Drag Gemini / NotebookLM answers right into Notes! */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          if (!dragActive) setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
        className={`shrink-0 border-t p-3 transition-colors ${borderCol} ${
          dragActive
            ? isDark
              ? 'bg-[#7463ff]/20'
              : 'bg-[#6d5dfc]/12'
            : ''
        }`}
      >
        <div
          className={`flex flex-col items-center justify-center gap-1.5 rounded-[12px] border border-dashed px-3 py-3 text-center transition-all ${
            dragActive
              ? 'border-[#7463ff] text-[#b9b0ff]'
              : isDark
                ? 'border-white/[0.14] bg-white/[0.02] text-[#a1a1a6]'
                : 'border-black/[0.15] bg-black/[0.02] text-[#555558]'
          }`}
        >
          <div className="text-[12px] font-medium">
            {dragActive
              ? '松手即可转为 Markdown 存入当前页笔记'
              : dropStatus || '选中 Gemini / NotebookLM 的回答，直接拖到这里入笔记'}
          </div>
          <div className="flex items-center gap-2">
            <span className={`text-[10.5px] ${mutedText}`}>
              自动绑定《{activeDocTitle.slice(0, 14)}{activeDocTitle.length > 14 ? '…' : ''}》P.{currentPage}
            </span>
            <button
              type="button"
              onClick={async () => {
                if (isAndroidNative) {
                  try {
                    const grabbed = await nativeEmbeddedBrowser.grabSelection();
                    if (grabbed.text?.trim()) {
                      await saveDroppedTextAsNote(grabbed.html || '', grabbed.text);
                      return;
                    }
                  } catch {
                    // fall back to clipboard
                  }
                }
                void handlePasteClipboard();
              }}
              className={`inline-flex items-center gap-1 rounded-[6px] px-2 py-0.5 text-[11px] font-medium transition-colors ${
                isDark
                  ? 'bg-white/[0.09] text-[#ececf0] hover:bg-white/[0.16]'
                  : 'bg-black/[0.07] text-[#1c1c1e] hover:bg-black/[0.12]'
              }`}
            >
              <ClipboardPaste size={11} />
              <span>{isAndroidNative ? '抓取选中 / 粘贴入笔记' : '粘贴入笔记'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
