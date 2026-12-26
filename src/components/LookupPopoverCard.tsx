import { useEffect, useState } from 'react';
import { Check, Layers, Loader2, PenLine, Volume2 } from 'lucide-react';
import type { TranslateLookupResult } from '../../shared/types';
import { api } from '../api/client';
import {
  loadAutoTranslatePref,
  saveAutoTranslatePref,
  speakSingleText,
} from '../utils/speechTts';

const TARGET_LANG_CHOICES = [
  { code: 'zh-CN', label: '中' },
  { code: 'en', label: '英' },
  { code: 'de', label: '德' },
  { code: 'fr', label: '法' },
  { code: 'ja', label: '日' },
];

export interface LookupPopoverCardProps {
  sourceText: string;
  isDark: boolean;
  onSaveAsNote?: (translationSummary: string) => void;
  onSaveAsVocabCard?: (result: TranslateLookupResult) => Promise<void> | void;
}

export default function LookupPopoverCard({
  sourceText,
  isDark,
  onSaveAsNote,
  onSaveAsVocabCard,
}: LookupPopoverCardProps) {
  const [targetLang, setTargetLang] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TranslateLookupResult | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [savedCard, setSavedCard] = useState(false);
  const [autoLookup, setAutoLookup] = useState<boolean>(loadAutoTranslatePref);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSavedCard(false);

    api
      .translateLookup(sourceText, targetLang || undefined)
      .then((res) => {
        if (cancelled) return;
        setResult(res);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sourceText, targetLang]);

  const handleSpeak = () => {
    setSpeaking(true);
    speakSingleText(sourceText, {
      audioUrl: result?.audioUrl,
      lang: result?.detectedLang,
      onEnd: () => setSpeaking(false),
    });
  };

  const handleVocabCard = async () => {
    if (!result || !onSaveAsVocabCard) return;
    await onSaveAsVocabCard(result);
    setSavedCard(true);
  };

  const formatNoteSummary = (res: TranslateLookupResult): string => {
    const parts: string[] = [];
    if (res.phonetic) parts.push(`[${res.phonetic}]`);
    parts.push(res.translation);
    if (res.definitions && res.definitions.length > 0) {
      const defLine = res.definitions
        .slice(0, 2)
        .map((d) => `${d.pos ? `${d.pos}. ` : ''}${d.meanings.slice(0, 3).join('；')}`)
        .join(' | ');
      if (defLine) parts.push(`（${defLine}）`);
    }
    return parts.join(' ');
  };

  const mutedText = isDark ? 'text-[#8e8e93]' : 'text-[#6e6e73]';
  const subBg = isDark ? 'bg-white/[0.045]' : 'bg-black/[0.03]';

  return (
    <div
      className={`mt-2 w-[310px] max-w-[82vw] space-y-2 border-t pt-2 ${
        isDark ? 'border-white/[0.08]' : 'border-black/[0.08]'
      }`}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {/* Header: Detected Lang + Phonetic + Pronounce + Target Lang Switch */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={handleSpeak}
            data-tip="朗读发音"
            data-tip-pos="top"
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-colors ${
              speaking
                ? 'updf-ai-btn'
                : isDark
                  ? 'bg-white/[0.09] text-[#e5e5ea] hover:bg-white/[0.16]'
                  : 'bg-black/[0.07] text-[#1c1c1e] hover:bg-black/[0.12]'
            }`}
          >
            <Volume2 size={12.5} />
          </button>
          {result?.detectedLang && result.detectedLang !== 'auto' && (
            <span
              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                isDark ? 'bg-white/[0.08] text-[#c7c7cc]' : 'bg-black/[0.06] text-[#48484a]'
              }`}
            >
              {result.detectedLang}
            </span>
          )}
          {result?.phonetic && (
            <span className={`truncate font-mono text-[11px] ${mutedText}`}>
              {result.phonetic.startsWith('/') ? result.phonetic : `/${result.phonetic}/`}
            </span>
          )}
        </div>

        {/* Target Language Quick Switch */}
        <div className="flex shrink-0 items-center gap-0.5">
          {TARGET_LANG_CHOICES.map((opt) => {
            const active = (targetLang || result?.targetLang || 'zh-CN') === opt.code;
            return (
              <button
                key={opt.code}
                type="button"
                onClick={() => setTargetLang(opt.code)}
                className={`h-5 rounded px-1.5 text-[10.5px] font-medium transition-colors ${
                  active
                    ? isDark
                      ? 'bg-[#7463ff]/30 text-[#d0caff]'
                      : 'bg-[#6d5dfc]/14 text-[#5b4ce8]'
                    : `${mutedText} hover:opacity-100`
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Translation & Dictionary Body */}
      <div className={`max-h-[180px] overflow-y-auto rounded-[10px] px-2.5 py-2 ${subBg}`}>
        {loading ? (
          <div className={`flex items-center gap-2 py-2 text-[12px] ${mutedText}`}>
            <Loader2 size={13} className="animate-spin text-[#7463ff]" />
            <span>正在查词翻译…</span>
          </div>
        ) : error ? (
          <div className="text-[11.5px] leading-relaxed text-rose-400">{error}</div>
        ) : result ? (
          <div className="space-y-1.5">
            <div className="select-text text-[13px] font-medium leading-relaxed">
              {result.translation}
            </div>
            {result.definitions && result.definitions.length > 0 && (
              <div className={`space-y-1 border-t pt-1.5 text-[11.5px] leading-snug ${isDark ? 'border-white/[0.07]' : 'border-black/[0.07]'}`}>
                {result.definitions.slice(0, 3).map((def, idx) => (
                  <div key={`${def.pos}-${idx}`} className="flex items-baseline gap-1.5">
                    {def.pos && (
                      <span className="shrink-0 font-mono text-[10.5px] font-semibold italic text-[#7463ff]">
                        {def.pos}
                      </span>
                    )}
                    <span className={isDark ? 'text-[#d1d1d6]' : 'text-[#3a3a3c]'}>
                      {def.meanings.slice(0, 4).join('；')}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {result.examples && result.examples.length > 0 && (
              <div className={`border-t pt-1 text-[11px] italic leading-relaxed ${isDark ? 'border-white/[0.06] text-[#8e8e93]' : 'border-black/[0.06] text-[#6e6e73]'}`}>
                “{result.examples[0]}”
              </div>
            )}
          </div>
        ) : null}
      </div>

      {/* Footer Actions: Auto-lookup toggle + Save to Note + Create Vocab Flashcard */}
      <div className="flex items-center justify-between gap-2">
        <label className={`inline-flex cursor-pointer items-center gap-1.5 text-[10.5px] ${mutedText}`}>
          <input
            type="checkbox"
            checked={autoLookup}
            onChange={(e) => {
              const next = e.target.checked;
              setAutoLookup(next);
              saveAutoTranslatePref(next);
            }}
            className="h-3 w-3 accent-[#7463ff]"
          />
          <span>圈外语自动译</span>
        </label>

        <div className="flex items-center gap-1">
          {result && onSaveAsNote && (
            <button
              type="button"
              onClick={() => onSaveAsNote(formatNoteSummary(result))}
              className={`inline-flex h-6 items-center gap-1 rounded-[7px] px-2 text-[11px] font-medium transition-colors ${
                isDark
                  ? 'bg-white/[0.08] text-[#e5e5ea] hover:bg-white/[0.15]'
                  : 'bg-black/[0.06] text-[#1c1c1e] hover:bg-black/[0.11]'
              }`}
            >
              <PenLine size={11} />
              <span>记入批注</span>
            </button>
          )}
          {result && onSaveAsVocabCard && (
            <button
              type="button"
              disabled={savedCard}
              onClick={() => void handleVocabCard()}
              className={`inline-flex h-6 items-center gap-1 rounded-[7px] px-2 text-[11px] font-medium transition-all ${
                savedCard ? 'bg-emerald-500/20 text-emerald-400' : 'updf-ai-btn'
              }`}
            >
              {savedCard ? <Check size={11} /> : <Layers size={11} />}
              <span>{savedCard ? '已加生词卡' : '+ 生词闪卡'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
