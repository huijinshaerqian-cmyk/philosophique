import type { StudySet } from '../../shared/types';

/**
 * Formats reading time compactly (e.g., "2h 15m", "38m", "<1m").
 * Returns empty string if no meaningful reading time is recorded yet.
 */
export function formatReadingTime(seconds?: number): string {
  const s = Math.floor(seconds ?? 0);
  if (!Number.isFinite(s) || s <= 0) return '';
  if (s < 60) return '<1m';
  const totalMins = Math.floor(s / 60);
  if (totalMins < 60) return `${totalMins}m`;
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

export function getStudySetReadSeconds(set: StudySet): number {
  let total = 0;
  for (const d of set.docs) {
    if (typeof d.readSeconds === 'number' && Number.isFinite(d.readSeconds) && d.readSeconds > 0) {
      total += d.readSeconds;
    }
  }
  return total;
}

export function getTotalReadSeconds(sets: StudySet[]): number {
  let total = 0;
  for (const s of sets) total += getStudySetReadSeconds(s);
  return total;
}
