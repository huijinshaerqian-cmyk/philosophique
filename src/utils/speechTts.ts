// Reliable cross-platform TTS & Language Detection utility.
// Uses backend /api/tts (Google Multi-language MP3 + offline Windows SAPI WAV fallback)
// played via real HTMLAudioElement so Electron desktop & Android tablets ALWAYS produce
// crisp audio without Chromium's silent speechSynthesis bug.

export function detectSpeechLang(text: string): string {
  const sample = (text || '').slice(0, 600);
  const cjk = (sample.match(/[\u4e00-\u9fff]/g) || []).length;
  const jp = (sample.match(/[\u3040-\u30ff]/g) || []).length;
  const kr = (sample.match(/[\uac00-\ud7af]/g) || []).length;
  const cyrillic = (sample.match(/[\u0400-\u04ff]/g) || []).length;
  const latin = (sample.match(/[A-Za-zÀ-ÿ]/g) || []).length;

  if (jp >= 2) return 'ja-JP';
  if (kr >= 2) return 'ko-KR';
  if (cyrillic >= 4) return 'ru-RU';
  if (cjk > 0 && cjk >= latin * 0.6) return 'zh-CN';

  if (/[äöüßÄÖÜ]/.test(sample) || /\b(der|die|das|und|nicht|ist|ein|eine|sein|dasein|über|für)\b/i.test(sample)) {
    return 'de-DE';
  }
  if (/[éèêëàâçîïôùûœ]/i.test(sample) || /\b(le|la|les|des|une|dans|pour|avec|être|qui|que)\b/i.test(sample)) {
    return 'fr-FR';
  }
  if (/[ñ¿¡áíóú]/i.test(sample) || /\b(el|los|las|por|para|con|una|como)\b/i.test(sample)) {
    return 'es-ES';
  }
  return 'en-US';
}

/**
 * Returns true when selected text appears to be foreign-language content (non-Chinese)
 * suitable for instant auto-lookup while studying foreign texts.
 */
export function isForeignLanguageText(text: string): boolean {
  const clean = (text || '').trim();
  if (clean.length < 2 || clean.length > 600) return false;
  const cjk = (clean.match(/[\u4e00-\u9fff]/g) || []).length;
  const foreignChars = (clean.match(/[A-Za-zÀ-ÿ\u0370-\u03ff\u0400-\u04ff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  if (foreignChars < 2) return false;
  return foreignChars > cjk * 1.5;
}

export function normalizeLangCodeToBcp47(code?: string, fallbackText = ''): string {
  const c = (code || '').toLowerCase();
  if (c.startsWith('zh')) return 'zh-CN';
  if (c.startsWith('en')) return 'en-US';
  if (c.startsWith('de')) return 'de-DE';
  if (c.startsWith('fr')) return 'fr-FR';
  if (c.startsWith('ja')) return 'ja-JP';
  if (c.startsWith('ko')) return 'ko-KR';
  if (c.startsWith('es')) return 'es-ES';
  if (c.startsWith('ru')) return 'ru-RU';
  if (c.startsWith('it')) return 'it-IT';
  return detectSpeechLang(fallbackText);
}

export function buildTtsAudioUrl(text: string, lang?: string): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim().slice(0, 195);
  const resolvedLang = normalizeLangCodeToBcp47(lang, clean);
  if (
    typeof window !== 'undefined' &&
    Boolean((window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.())
  ) {
    const tl = resolvedLang.startsWith('zh') ? 'zh-CN' : resolvedLang.split('-')[0];
    return `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(clean)}`;
  }
  return `/api/tts?lang=${encodeURIComponent(resolvedLang)}&text=${encodeURIComponent(clean)}`;
}

let activeAudioEl: HTMLAudioElement | null = null;
let singleSpeakSeq = 0;

export function getActiveAudioElement(): HTMLAudioElement | null {
  return activeAudioEl;
}

export function stopAllSpeech(): void {
  singleSpeakSeq += 1;
  if (activeAudioEl) {
    try {
      activeAudioEl.onended = null;
      activeAudioEl.onerror = null;
      activeAudioEl.pause();
      activeAudioEl.removeAttribute('src');
      activeAudioEl.load();
    } catch {
      // ignore
    }
    activeAudioEl = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

function playUrlAsync(url: string, rate = 1): Promise<HTMLAudioElement> {
  return new Promise((resolve, reject) => {
    const audio = new Audio(url);
    audio.preload = 'auto';
    audio.playbackRate = rate;
    activeAudioEl = audio;

    const cleanupError = () => {
      if (activeAudioEl === audio) activeAudioEl = null;
      reject(new Error('audio playback failed'));
    };
    audio.onerror = cleanupError;
    audio
      .play()
      .then(() => resolve(audio))
      .catch(cleanupError);
  });
}

function fallbackBrowserSpeech(
  text: string,
  lang: string,
  rate: number,
  onEnd?: () => void
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    onEnd?.();
    return;
  }
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.rate = rate;
    u.onend = () => onEnd?.();
    u.onerror = () => onEnd?.();
    window.speechSynthesis.speak(u);
  } catch {
    onEnd?.();
  }
}

/**
 * Plays a single word or selected passage reliably via real audio stream.
 * Order: dictionary real pronunciation mp3 -> /api/tts multi-lang mp3/SAPI -> browser speechSynthesis.
 */
export function speakSingleText(
  text: string,
  options?: { audioUrl?: string; lang?: string; rate?: number; onEnd?: () => void }
): void {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return;
  stopAllSpeech();
  const seq = singleSpeakSeq;
  const rate = options?.rate ?? 1;
  const lang = normalizeLangCodeToBcp47(options?.lang, clean);

  // Split long selections into <=160 char chunks and play sequentially
  const chunks = clean.length <= 160 ? [clean] : splitIntoSpeakableSentences(clean);
  if (chunks.length === 0) {
    options?.onEnd?.();
    return;
  }

  const playChunkAt = async (idx: number) => {
    if (seq !== singleSpeakSeq) return;
    if (idx >= chunks.length) {
      options?.onEnd?.();
      return;
    }
    const piece = chunks[idx];
    const primaryUrl =
      idx === 0 && options?.audioUrl ? options.audioUrl : buildTtsAudioUrl(piece, lang);

    try {
      const audio = await playUrlAsync(primaryUrl, rate);
      if (seq !== singleSpeakSeq) {
        audio.pause();
        return;
      }
      audio.onended = () => {
        if (activeAudioEl === audio) activeAudioEl = null;
        void playChunkAt(idx + 1);
      };
      audio.onerror = () => {
        if (activeAudioEl === audio) activeAudioEl = null;
        // If custom dictionary URL failed, retry with backend /api/tts
        if (idx === 0 && options?.audioUrl && primaryUrl === options.audioUrl) {
          void playUrlAsync(buildTtsAudioUrl(piece, lang), rate)
            .then((retryAudio) => {
              if (seq !== singleSpeakSeq) {
                retryAudio.pause();
                return;
              }
              retryAudio.onended = () => {
                if (activeAudioEl === retryAudio) activeAudioEl = null;
                void playChunkAt(idx + 1);
              };
            })
            .catch(() => fallbackBrowserSpeech(piece, lang, rate, () => void playChunkAt(idx + 1)));
        } else {
          fallbackBrowserSpeech(piece, lang, rate, () => void playChunkAt(idx + 1));
        }
      };
    } catch {
      if (idx === 0 && options?.audioUrl && primaryUrl === options.audioUrl) {
        try {
          const retryAudio = await playUrlAsync(buildTtsAudioUrl(piece, lang), rate);
          if (seq !== singleSpeakSeq) {
            retryAudio.pause();
            return;
          }
          retryAudio.onended = () => {
            if (activeAudioEl === retryAudio) activeAudioEl = null;
            void playChunkAt(idx + 1);
          };
          return;
        } catch {
          // fall through to browser speech
        }
      }
      fallbackBrowserSpeech(piece, lang, rate, () => void playChunkAt(idx + 1));
    }
  };

  void playChunkAt(0);
}

/** Pre-warms backend TTS cache for upcoming sentence so page playback has zero gap. */
export function prefetchTtsSentence(text: string, lang?: string): void {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return;
  const url = buildTtsAudioUrl(clean, lang);
  void fetch(url, { method: 'GET' }).catch(() => {});
}

/** Splits long page/chapter text into clean sentence chunks (<= 150 chars each) for smooth TTS. */
export function splitIntoSpeakableSentences(rawText: string): string[] {
  const normalized = (rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/([a-zA-Z])-\n([a-zA-Z])/g, '$1$2')
    .replace(/\n{2,}/g, '\n')
    .trim();
  if (!normalized) return [];

  const maxChunkLen = 145;
  const pushWithCap = (dest: string[], text: string) => {
    let rem = text.replace(/\s+/g, ' ').trim();
    while (rem.length > maxChunkLen) {
      let cut = rem.lastIndexOf('，', maxChunkLen);
      if (cut < 40) cut = rem.lastIndexOf(',', maxChunkLen);
      if (cut < 40) cut = rem.lastIndexOf(' ', maxChunkLen);
      if (cut < 40) cut = maxChunkLen;
      const head = rem.slice(0, cut + 1).trim();
      if (head) dest.push(head);
      rem = rem.slice(cut + 1).trim();
    }
    if (rem) dest.push(rem);
  };

  const blocks = normalized.split('\n');
  const out: string[] = [];

  for (const block of blocks) {
    const clean = block.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const parts = clean.split(/(?<=[。！？；.!?;])\s*/u);
    let buf = '';
    for (const part of parts) {
      const p = part.trim();
      if (!p) continue;
      if (buf && buf.length + p.length > maxChunkLen) {
        pushWithCap(out, buf);
        buf = p;
      } else if (!buf) {
        buf = p;
      } else {
        buf = `${buf} ${p}`;
      }
      if (buf.length >= 75) {
        pushWithCap(out, buf);
        buf = '';
      }
    }
    if (buf) pushWithCap(out, buf);
  }

  return out;
}

export const AUTO_TRANSLATE_PREF_KEY = 'studyreader.autoTranslateForeign.v1';

export function loadAutoTranslatePref(): boolean {
  try {
    const raw = window.localStorage.getItem(AUTO_TRANSLATE_PREF_KEY);
    if (raw === '0' || raw === 'false') return false;
  } catch {
    // ignore
  }
  return true;
}

export function saveAutoTranslatePref(enabled: boolean): void {
  try {
    window.localStorage.setItem(AUTO_TRANSLATE_PREF_KEY, enabled ? '1' : '0');
  } catch {
    // ignore
  }
}
