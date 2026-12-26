import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  HelpCircle,
  Lightbulb,
  Loader2,
  Mic,
  MicOff,
  PenTool,
  RefreshCw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import {
  findColorPreset,
  type Excerpt,
  type FeynmanGradeResult,
} from '../../shared/types';
import { api } from '../api/client';
import type { ReviewRating } from '../utils/sm2';

export interface FeynmanTarget {
  excerpt: Excerpt;
  children?: Excerpt[];
}

export interface FeynmanTestModalProps {
  target: FeynmanTarget | null;
  isDark: boolean;
  onClose: () => void;
  onNextRandom?: () => void;
  onRateFsrs?: (excerpt: Excerpt, rating: ReviewRating, children?: Excerpt[]) => Promise<void>;
}

const MASTERY_TO_RATING: Record<FeynmanGradeResult['mastery'], ReviewRating> = {
  again: 1,
  hard: 2,
  good: 3,
  easy: 4,
};

const RATING_BUTTONS: Array<{
  rating: ReviewRating;
  key: FeynmanGradeResult['mastery'];
  label: string;
  cls: string;
}> = [
  { rating: 1, key: 'again', label: '没记住 · 重来', cls: 'border-rose-500/35 bg-rose-500/10 text-rose-500 hover:bg-rose-500/20' },
  { rating: 2, key: 'hard', label: '模糊 · 困难', cls: 'border-amber-500/35 bg-amber-500/10 text-amber-500 hover:bg-amber-500/20' },
  { rating: 3, key: 'good', label: '记住了 · 良好', cls: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20' },
  { rating: 4, key: 'easy', label: '秒懂 · 简单', cls: 'border-sky-500/35 bg-sky-500/10 text-sky-500 hover:bg-sky-500/20' },
];

type SpeechRecLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

export default function FeynmanTestModal({
  target,
  isDark,
  onClose,
  onNextRandom,
  onRateFsrs,
}: FeynmanTestModalProps) {
  const [mode, setMode] = useState<'write' | 'oral'>('write');
  const [answer, setAnswer] = useState('');
  const [grading, setGrading] = useState(false);
  const [gradeError, setGradeError] = useState<string | null>(null);
  const [result, setResult] = useState<FeynmanGradeResult | null>(null);
  const [rated, setRated] = useState<ReviewRating | null>(null);

  const [hints, setHints] = useState<string[]>([]);
  const [hintBusy, setHintBusy] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);

  // Voice dictation (oral Feynman recall)
  const [listening, setListening] = useState(false);
  const [speechLang, setSpeechLang] = useState<'zh-CN' | 'en-US'>('zh-CN');
  const [speechNote, setSpeechNote] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecLike | null>(null);

  useEffect(() => {
    setAnswer('');
    setResult(null);
    setGradeError(null);
    setRated(null);
    setHints([]);
    setShowOriginal(false);
    setSpeechNote(null);
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
      setListening(false);
    }
  }, [target?.excerpt.id]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  if (!target) return null;

  const { excerpt, children = [] } = target;
  const preset = findColorPreset(excerpt.color);
  const promptTitle =
    excerpt.title?.trim() ||
    (excerpt.isTitleOnly ? excerpt.text.trim() : '') ||
    `${preset.meaning}（第 ${excerpt.anchor.page || 1} 页摘录）`;

  const childrenSummary =
    children.length > 0
      ? children.map((c, idx) => `${idx + 1}. ${c.title ? `${c.title}：` : ''}${c.text}`).join('\n')
      : '';

  const toggleVoiceInput = () => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      setSpeechNote('当前内置环境不支持离线语音转写，请直接使用系统语音输入法（Win + H）或手动打字作答。');
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = speechLang;
      rec.continuous = true;
      rec.interimResults = false;
      rec.onresult = (ev) => {
        let appended = '';
        for (let i = 0; i < ev.results.length; i += 1) {
          const item = ev.results[i];
          if (item.isFinal && item[0]?.transcript) {
            appended += item[0].transcript;
          }
        }
        if (appended.trim()) {
          setAnswer((prev) => (prev.trim() ? `${prev.trim()} ${appended.trim()}` : appended.trim()));
        }
      };
      rec.onerror = (ev) => {
        setListening(false);
        setSpeechNote(
          ev.error === 'not-allowed'
            ? '未授予麦克风权限，可改用系统语音听写（Win + H）或文字作答。'
            : '语音识别连接中断，可改用系统语音听写（Win + H）继续作答。'
        );
      };
      rec.onend = () => setListening(false);
      recognitionRef.current = rec;
      setSpeechNote(null);
      setMode('oral');
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      setSpeechNote('无法启动语音识别，建议使用系统听写（Win + H）或直接输入。');
    }
  };

  const handleRequestHint = async () => {
    const level = Math.min(3, hints.length + 1) as 1 | 2 | 3;
    setHintBusy(true);
    try {
      const res = await api.aiRecallHint({
        title: excerpt.title,
        text: excerpt.isTitleOnly ? '' : excerpt.text,
        comment: excerpt.comment,
        childrenSummary: childrenSummary || undefined,
        kind: children.length > 0 ? 'branch' : 'card',
        level,
        previousHints: hints,
      });
      setHints((prev) => [...prev, res.hint]);
    } catch (err) {
      setGradeError(err instanceof Error ? err.message : '获取提示失败');
    } finally {
      setHintBusy(false);
    }
  };

  const handleSubmit = async () => {
    if (!answer.trim() || grading) return;
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
    }
    setGrading(true);
    setGradeError(null);
    try {
      const res = await api.aiFeynmanGrade({
        title: excerpt.title || (excerpt.isTitleOnly ? excerpt.text : undefined),
        referenceText: excerpt.isTitleOnly ? '' : excerpt.text,
        referenceComment: excerpt.comment,
        childrenSummary: childrenSummary || undefined,
        userAnswer: answer.trim(),
        mode,
      });
      setResult(res);
      setShowOriginal(true);
    } catch (err) {
      setGradeError(err instanceof Error ? err.message : 'AI 评卷失败，请检查模型设置');
    } finally {
      setGrading(false);
    }
  };

  const handleRate = async (rating: ReviewRating) => {
    setRated(rating);
    if (onRateFsrs) {
      await onRateFsrs(excerpt, rating, children);
    }
  };

  const borderCol = isDark ? 'border-white/[0.09]' : 'border-black/[0.08]';
  const mutedText = isDark ? 'text-[#8e8e93]' : 'text-[#7a7a80]';
  const scoreColor =
    !result
      ? ''
      : result.score >= 85
        ? 'text-emerald-400'
        : result.score >= 65
          ? 'text-amber-400'
          : 'text-rose-400';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`flex max-h-[88vh] w-full max-w-[660px] flex-col overflow-hidden rounded-[20px] border shadow-2xl ${
          isDark
            ? 'border-white/12 bg-[#1e1e23] text-[#ececf0]'
            : 'border-black/10 bg-[#fafafc] text-[#1c1c1e]'
        }`}
      >
        {/* Header */}
        <div className={`flex shrink-0 items-center justify-between border-b px-5 py-3.5 ${borderCol}`}>
          <div className="flex items-center gap-2.5">
            <span className="updf-ai-btn flex h-8 w-8 items-center justify-center rounded-[10px]">
              <PenTool size={15} />
            </span>
            <div>
              <div className="text-[14px] font-semibold leading-tight">费曼默写 · 口述抽考</div>
              <div className={`text-[11px] ${mutedText}`}>
                用自己的话把隐藏内容讲清楚，AI 对照原书指错并联动 FSRS 记忆曲线
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {onNextRandom && (
              <button
                type="button"
                onClick={onNextRandom}
                className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-medium ${
                  isDark ? 'bg-white/[0.08] hover:bg-white/[0.15]' : 'bg-black/[0.06] hover:bg-black/[0.1]'
                }`}
              >
                <RefreshCw size={11.5} />
                <span>换一题</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex h-7 w-7 items-center justify-center rounded-full opacity-65 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Prompt Card (Title + Semantic Tag only — answer stays hidden!) */}
          <div
            className={`rounded-[14px] border p-4 ${
              isDark ? 'border-white/[0.09] bg-[#26262d]' : 'border-black/[0.07] bg-white shadow-xs'
            }`}
          >
            <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: preset.hex }} />
                <span>{preset.meaning}</span>
                {children.length > 0 && (
                  <span className="rounded-full bg-[#7463ff]/15 px-2 py-0.5 text-[10px] text-[#7463ff]">
                    含 {children.length} 个下层分支
                  </span>
                )}
              </span>
              <span className={`inline-flex items-center gap-1 tabular-nums ${mutedText}`}>
                <BookOpen size={11} />
                {excerpt.anchor.docTitle} · P.{excerpt.anchor.page || 1}
              </span>
            </div>
            <div className="text-[15.5px] font-semibold leading-snug">{promptTitle}</div>
            {!excerpt.title && !excerpt.isTitleOnly && (
              <div className={`mt-1 text-[11.5px] ${mutedText}`}>
                提示：此摘录未单设标题，请试着回忆第 {excerpt.anchor.page || 1} 页标记为「{preset.meaning}」的核心论述，或点击下方「给一点提示」。
              </div>
            )}
          </div>

          {/* Progressive AI Hints Strip */}
          {hints.length > 0 && (
            <div className="space-y-1.5">
              {hints.map((h, i) => (
                <div
                  key={i}
                  className={`flex items-start gap-2 rounded-[10px] border px-3 py-2 text-[12px] leading-relaxed ${
                    isDark
                      ? 'border-amber-500/25 bg-amber-500/8 text-amber-200/95'
                      : 'border-amber-500/30 bg-amber-50 text-amber-950'
                  }`}
                >
                  <Lightbulb size={13.5} className="mt-0.5 shrink-0 text-amber-500" />
                  <span>
                    <strong>L{i + 1} 线索：</strong>
                    {h}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Mode Toggle + Answer Box */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                className={`inline-flex h-[28px] items-center rounded-[8px] p-0.5 text-[11.5px] font-medium ${
                  isDark ? 'bg-white/[0.06]' : 'bg-black/[0.05]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setMode('write')}
                  className={`h-[24px] rounded-[6px] px-2.5 ${mode === 'write' ? 'updf-ai-btn' : mutedText}`}
                >
                  默写模式
                </button>
                <button
                  type="button"
                  onClick={() => setMode('oral')}
                  className={`h-[24px] rounded-[6px] px-2.5 ${mode === 'oral' ? 'updf-ai-btn' : mutedText}`}
                >
                  口述模式
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                {mode === 'oral' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setSpeechLang((l) => (l === 'zh-CN' ? 'en-US' : 'zh-CN'))}
                      className={`h-[28px] rounded-[8px] px-2 text-[11px] font-medium ${
                        isDark ? 'bg-white/[0.07]' : 'bg-black/[0.05]'
                      }`}
                    >
                      {speechLang === 'zh-CN' ? '中文听写' : 'English'}
                    </button>
                    <button
                      type="button"
                      onClick={toggleVoiceInput}
                      className={`inline-flex h-[28px] items-center gap-1 rounded-[8px] px-2.5 text-[11.5px] font-medium ${
                        listening
                          ? 'bg-rose-500 text-white'
                          : isDark
                            ? 'bg-white/[0.08] text-white hover:bg-white/[0.15]'
                            : 'bg-black/[0.06] text-[#1c1c1e] hover:bg-black/[0.1]'
                      }`}
                    >
                      {listening ? <MicOff size={12.5} /> : <Mic size={12.5} />}
                      <span>{listening ? '停止口述' : '语音口述'}</span>
                    </button>
                  </>
                )}

                {hints.length < 3 && !result && (
                  <button
                    type="button"
                    disabled={hintBusy}
                    onClick={() => void handleRequestHint()}
                    className={`inline-flex h-[28px] items-center gap-1 rounded-[8px] px-2.5 text-[11.5px] font-medium disabled:opacity-40 ${
                      isDark
                        ? 'bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                        : 'bg-amber-500/12 text-amber-700 hover:bg-amber-500/20'
                    }`}
                  >
                    {hintBusy ? <Loader2 size={12} className="animate-spin" /> : <Lightbulb size={12} />}
                    <span>给点提示 (L{hints.length + 1})</span>
                  </button>
                )}
              </div>
            </div>

            {speechNote && <div className="text-[11px] text-amber-500">{speechNote}</div>}

            <textarea
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              rows={4}
              placeholder={
                mode === 'oral'
                  ? '点击右上角「语音口述」或按 Win+H 开始用自己的话讲一遍，讲完点击下方「提交 AI 批改」…'
                  : '合上书，用自己的话复述这个知识点的核心论证、分点结构或关键概念…'
              }
              className={`w-full resize-y rounded-[12px] border px-3.5 py-2.5 text-[13px] leading-relaxed outline-none focus:border-[#7463ff] ${
                isDark
                  ? 'border-white/10 bg-[#17171c] text-white placeholder:text-[#6e6e73]'
                  : 'border-black/10 bg-white text-[#1c1c1e] placeholder:text-[#98989d]'
              }`}
            />

            {!result && (
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowOriginal((v) => !v)}
                  className={`text-[11.5px] ${mutedText} hover:underline`}
                >
                  {showOriginal ? '隐藏原书对照' : '想不起来？直接看原书答案'}
                </button>
                <button
                  type="button"
                  disabled={!answer.trim() || grading}
                  onClick={() => void handleSubmit()}
                  className="updf-ai-btn inline-flex h-[34px] items-center gap-1.5 rounded-[10px] px-4 text-[12.5px] font-medium disabled:opacity-40"
                >
                  {grading ? <Loader2 size={14} className="animate-spin" /> : <Send size={13.5} />}
                  <span>{grading ? 'AI 正在逐点批改…' : '提交 AI 批改'}</span>
                </button>
              </div>
            )}
          </div>

          {gradeError && (
            <div className="rounded-[10px] border border-rose-500/25 bg-rose-500/10 px-3.5 py-2.5 text-[12px] text-rose-400">
              {gradeError}
            </div>
          )}

          {/* AI Grading Scorecard */}
          {result && (
            <div
              className={`space-y-3 rounded-[14px] border p-4 ${
                isDark ? 'border-white/[0.1] bg-[#25252d]' : 'border-black/[0.08] bg-white shadow-xs'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className={`text-[28px] font-bold tabular-nums leading-none ${scoreColor}`}>
                    {result.score}
                    <span className="ml-0.5 text-[12px] font-normal opacity-60">/ 100</span>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold leading-snug">{result.verdict}</div>
                    <div className={`text-[10.5px] ${mutedText}`}>评卷模型：{result.model}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setResult(null);
                    setRated(null);
                  }}
                  className={`shrink-0 rounded-[8px] px-2.5 py-1 text-[11px] font-medium ${
                    isDark ? 'bg-white/[0.08] hover:bg-white/[0.14]' : 'bg-black/[0.05] hover:bg-black/[0.1]'
                  }`}
                >
                  重新作答
                </button>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                {result.coveredPoints.length > 0 && (
                  <div className="rounded-[10px] border border-emerald-500/25 bg-emerald-500/8 p-2.5 text-[12px]">
                    <div className="mb-1 flex items-center gap-1 font-semibold text-emerald-500">
                      <CheckCircle2 size={13} />
                      <span>答对要点</span>
                    </div>
                    <ul className="space-y-1 opacity-90">
                      {result.coveredPoints.map((pt, i) => (
                        <li key={i}>• {pt}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {result.missedPoints.length > 0 && (
                  <div className="rounded-[10px] border border-amber-500/25 bg-amber-500/8 p-2.5 text-[12px]">
                    <div className="mb-1 flex items-center gap-1 font-semibold text-amber-500">
                      <AlertTriangle size={13} />
                      <span>遗漏要点</span>
                    </div>
                    <ul className="space-y-1 opacity-90">
                      {result.missedPoints.map((pt, i) => (
                        <li key={i}>• {pt}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {result.corrections.length > 0 && (
                <div className="rounded-[10px] border border-rose-500/25 bg-rose-500/8 p-2.5 text-[12px]">
                  <div className="mb-1 font-semibold text-rose-400">概念纠偏</div>
                  <ul className="space-y-1 opacity-90">
                    {result.corrections.map((pt, i) => (
                      <li key={i}>• {pt}</li>
                    ))}
                  </ul>
                </div>
              )}

              {result.followUpQuestion && (
                <div
                  className={`flex items-start gap-2 rounded-[10px] border px-3 py-2 text-[12px] ${
                    isDark
                      ? 'border-[#7463ff]/30 bg-[#7463ff]/10 text-[#d5ceff]'
                      : 'border-[#6d5dfc]/25 bg-[#6d5dfc]/8 text-[#4638c7]'
                  }`}
                >
                  <HelpCircle size={14} className="mt-0.5 shrink-0" />
                  <div>
                    <span className="font-semibold">深度追问：</span>
                    {result.followUpQuestion}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Original Book Reference Comparison */}
          {showOriginal && (
            <div
              className={`rounded-[12px] border p-3.5 text-[12.5px] leading-relaxed ${
                isDark ? 'border-white/[0.08] bg-white/[0.03]' : 'border-black/[0.07] bg-black/[0.025]'
              }`}
            >
              <div className={`mb-1.5 text-[11px] font-semibold ${mutedText}`}>原书对照</div>
              {excerpt.cropUrl && (
                <img
                  src={excerpt.cropUrl}
                  alt="摘录原图"
                  className="mb-2 max-h-40 rounded-[8px] border border-black/10 bg-white object-contain"
                />
              )}
              {!excerpt.isTitleOnly && excerpt.text && (
                <div className="whitespace-pre-wrap">{excerpt.text}</div>
              )}
              {excerpt.comment && (
                <div className={`mt-1.5 text-[11.5px] ${mutedText}`}>批注：{excerpt.comment}</div>
              )}
              {children.length > 0 && (
                <ul className="mt-2 space-y-1 border-t border-current/10 pt-2 text-[12px]">
                  {children.map((c) => (
                    <li key={c.id}>
                      • {c.title ? <strong>{c.title}：</strong> : null}
                      {c.isTitleOnly ? '' : c.text}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* Footer: FSRS Memory Curve Linkage */}
        {onRateFsrs && (result || showOriginal) && (
          <div className={`shrink-0 border-t px-5 py-3 ${borderCol}`}>
            <div className="mb-2 flex items-center justify-between text-[11.5px]">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Sparkles size={12.5} className="text-[#7463ff]" />
                <span>同步写入 FSRS-7 记忆曲线{result ? '（高亮项为 AI 推荐）' : ''}</span>
              </span>
              {rated && <span className="text-emerald-400">已记录本次自测进度</span>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {RATING_BUTTONS.map((btn) => {
                const isRecommended = result && MASTERY_TO_RATING[result.mastery] === btn.rating;
                const isSelected = rated === btn.rating;
                return (
                  <button
                    key={btn.rating}
                    type="button"
                    onClick={() => void handleRate(btn.rating)}
                    className={`h-[32px] flex-1 rounded-[9px] border px-2 text-[11.5px] font-medium transition-all ${btn.cls} ${
                      isRecommended || isSelected ? 'ring-2 ring-[#7463ff]' : ''
                    }`}
                  >
                    {btn.label}
                  </button>
                );
              })}
              {onNextRandom && (
                <button
                  type="button"
                  onClick={onNextRandom}
                  className="updf-ai-btn inline-flex h-[32px] items-center gap-1 rounded-[9px] px-3.5 text-[12px] font-medium"
                >
                  <span>下一题</span>
                  <ArrowRight size={13} />
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
