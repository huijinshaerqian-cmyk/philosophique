import type { StudySet } from '../../shared/types';

/**
 * Internal storage shelf that backs the standalone "PDF" library view.
 * It is NOT a user-created multi-doc Study Set, so we hide it from the Study Sets grid
 * and coalesce duplicate copies during cross-device cloud sync.
 */
export function isSystemStandaloneShelf(set: Pick<StudySet, 'name' | 'description'>): boolean {
  const desc = (set.description || '').trim();
  const name = (set.name || '').trim();
  return (
    desc === '__standalone_pdf__' ||
    desc === '本地研学书架' ||
    desc === '首次启动自动创建的初始学习集' ||
    name === '单本 PDF' ||
    name === '默认学习集'
  );
}

export function getDisplayStudySetName(set: Pick<StudySet, 'name' | 'description'>): string {
  return isSystemStandaloneShelf(set) ? 'PDF 书架' : set.name;
}
