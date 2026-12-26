import { DefaultScheduler, Rating } from 'ts-fsrs';
import type { Sm2State } from '../../shared/types';

export type ReviewRating = 1 | 2 | 3 | 4; // 1=Again, 2=Hard, 3=Good, 4=Easy

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_MS = 60 * 1000;

type FsrsSchedulerInstance = Awaited<ReturnType<typeof DefaultScheduler>>;

let fsrsScheduler: FsrsSchedulerInstance | null = null;

// Warm up ts-fsrs (FSRS-7) scheduler eagerly in background (~2ms)
const fsrsReadyPromise = DefaultScheduler({
  desiredRetention: 0.9,
  enableShortTerm: true,
  learningSteps: ['1m', '10m'],
  relearningSteps: ['10m'],
  enableFuzz: false,
})
  .then((s) => {
    fsrsScheduler = s;
    return s;
  })
  .catch(() => null);

export function ensureFsrsReady() {
  return fsrsReadyPromise;
}

function hydrateFsrsCard(scheduler: FsrsSchedulerInstance, state: Sm2State, now: Date) {
  if (state.fsrsCard && typeof state.fsrsCard === 'object') {
    const raw = state.fsrsCard as Record<string, unknown>;
    return {
      ...raw,
      dueAt: raw.dueAt ? new Date(String(raw.dueAt)) : new Date(state.dueAt || now.getTime()),
      lastReviewAt: raw.lastReviewAt ? new Date(String(raw.lastReviewAt)) : null,
    } as ReturnType<FsrsSchedulerInstance['newCard']>;
  }
  return scheduler.newCard({ now });
}

function serializeFsrsCard(card: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...card };
  if (out.dueAt instanceof Date) out.dueAt = out.dueAt.toISOString();
  if (out.lastReviewAt instanceof Date) out.lastReviewAt = out.lastReviewAt.toISOString();
  return out;
}

export function createInitialSm2(now = Date.now()): Sm2State {
  const base: Sm2State = {
    interval: 0,
    repetitions: 0,
    easeFactor: 2.5,
    dueAt: now,
  };
  if (fsrsScheduler) {
    const card = fsrsScheduler.newCard({ now: new Date(now) });
    base.fsrsCard = serializeFsrsCard(card as unknown as Record<string, unknown>);
  }
  return base;
}

function ratingToFsrsGrade(rating: ReviewRating) {
  switch (rating) {
    case 1:
      return Rating.Again;
    case 2:
      return Rating.Hard;
    case 3:
      return Rating.Good;
    case 4:
      return Rating.Easy;
  }
}

/**
 * Powered by open-source ts-fsrs (FSRS-7) with seamless SM-2 fallback
 */
export function scheduleSm2(state: Sm2State, rating: ReviewRating, now = Date.now()): Sm2State {
  if (fsrsScheduler) {
    try {
      const nowDate = new Date(now);
      const card = hydrateFsrsCard(fsrsScheduler, state, nowDate);
      const result = fsrsScheduler.review({
        card: card as never,
        grade: ratingToFsrsGrade(rating),
        now: nowDate,
      });
      const nextCard = result.card as unknown as Record<string, unknown>;
      const dueDate =
        nextCard.dueAt instanceof Date
          ? nextCard.dueAt
          : new Date(String(nextCard.dueAt || now + DAY_MS));
      const dueAtMs = dueDate.getTime();
      const intervalDays = Math.max(0, Number(((dueAtMs - now) / DAY_MS).toFixed(2)));
      return {
        interval: intervalDays,
        repetitions: typeof nextCard.reps === 'number' ? nextCard.reps : state.repetitions + 1,
        easeFactor:
          typeof nextCard.difficulty === 'number'
            ? Number((3.5 - nextCard.difficulty * 0.2).toFixed(2))
            : state.easeFactor,
        dueAt: dueAtMs,
        lastReviewedAt: now,
        fsrsCard: serializeFsrsCard(nextCard),
      };
    } catch {
      // Fallback below if card payload is malformed
    }
  }

  let { interval, repetitions, easeFactor } = state;
  if (rating === 1) {
    repetitions = 0;
    interval = 0;
    easeFactor = Math.max(1.3, easeFactor - 0.2);
    return {
      interval,
      repetitions,
      easeFactor: Number(easeFactor.toFixed(2)),
      dueAt: now + 10 * MIN_MS,
      lastReviewedAt: now,
    };
  }

  const q = rating === 2 ? 3 : rating === 3 ? 4 : 5;
  if (repetitions === 0) {
    interval = rating === 2 ? 0.5 : rating === 3 ? 1 : 4;
  } else if (repetitions === 1) {
    interval = rating === 2 ? 3 : rating === 3 ? 6 : 8;
  } else {
    const mult = rating === 2 ? 1.2 : rating === 4 ? easeFactor * 1.3 : easeFactor;
    interval = Math.max(1, Math.round(interval * mult));
  }

  repetitions += 1;
  easeFactor = Math.max(1.3, easeFactor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));

  return {
    interval,
    repetitions,
    easeFactor: Number(easeFactor.toFixed(2)),
    dueAt: now + Math.round(interval * DAY_MS),
    lastReviewedAt: now,
  };
}

export function getCardRetrievability(state: Sm2State, now = Date.now()): number | null {
  if (!fsrsScheduler || !state.fsrsCard || !state.lastReviewedAt) return null;
  try {
    const nowDate = new Date(now);
    const card = hydrateFsrsCard(fsrsScheduler, state, nowDate);
    const lastDate = new Date(state.lastReviewedAt);
    const elapsedDays = fsrsScheduler.chrono.difference(lastDate, nowDate);
    const r = fsrsScheduler.model.forgettingCurve(card as never, Math.max(0, elapsedDays));
    if (typeof r === 'number' && Number.isFinite(r)) {
      return Math.round(Math.max(0, Math.min(1, r)) * 100);
    }
  } catch {
    return null;
  }
  return null;
}

export function formatIntervalPreview(state: Sm2State, rating: ReviewRating): string {
  const baseNow = Date.now();
  const next = scheduleSm2(state, rating, baseNow);
  const deltaMs = Math.max(MIN_MS, next.dueAt - baseNow);
  if (deltaMs < DAY_MS) {
    const mins = Math.round(deltaMs / MIN_MS);
    if (mins < 60) return `${mins} 分钟`;
    return `${Math.round(mins / 60)} 小时`;
  }
  const days = Math.round(deltaMs / DAY_MS);
  if (days < 30) return `${days} 天`;
  if (days < 365) return `${(days / 30).toFixed(1)} 个月`;
  return `${(days / 365).toFixed(1)} 年`;
}

export interface ClozeSegment {
  text: string;
  isCloze: boolean;
  hint?: string;
}

/**
 * Parses text containing {{c1::answer}} or {{c1::answer::hint}} or {{answer}}
 */
export function parseClozeText(input: string): ClozeSegment[] {
  const regex = /\{\{(?:c\d+::)?([^}:]+?)(?:::([^}]+?))?\}\}/g;
  const segments: ClozeSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: input.slice(lastIndex, match.index), isCloze: false });
    }
    segments.push({ text: match[1], isCloze: true, hint: match[2] });
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < input.length) {
    segments.push({ text: input.slice(lastIndex), isCloze: false });
  }
  return segments;
}
