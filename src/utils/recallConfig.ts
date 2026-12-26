import type { Excerpt, RecallConfig } from '../../shared/types';

export const RECALL_CONFIG_STORAGE_KEY = 'studyreader.recallConfig.v1';

export const DEFAULT_RECALL_CONFIG: RecallConfig = {
  hideCardAnswer: true,
  hideChildBranches: false,
  hideHighlights: true,
  hideUnderlinesAndImages: true,
  hideDocExcerpts: true,
  tapParagraphToCover: false,
  cardCoverMode: 'in-place',
  afterRevealMode: 'keep-until-reset',
  aiHintEnabled: true,
  colorFilter: null,
};

export function loadRecallConfig(): RecallConfig {
  try {
    const raw = localStorage.getItem(RECALL_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_RECALL_CONFIG };
    const parsed = JSON.parse(raw) as Partial<RecallConfig>;
    return {
      ...DEFAULT_RECALL_CONFIG,
      ...parsed,
      cardCoverMode:
        parsed.cardCoverMode === 'collapse-title' ? 'collapse-title' : 'in-place',
      afterRevealMode:
        parsed.afterRevealMode === 'auto-rehide-prev'
          ? 'auto-rehide-prev'
          : 'keep-until-reset',
      colorFilter: typeof parsed.colorFilter === 'string' ? parsed.colorFilter : null,
    };
  } catch {
    return { ...DEFAULT_RECALL_CONFIG };
  }
}

export function saveRecallConfig(cfg: RecallConfig): void {
  try {
    localStorage.setItem(RECALL_CONFIG_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage errors
  }
}

/**
 * Determines whether a document excerpt should be occluded in PDF/Reflowable view
 * according to the user's MarginNote-style multi-angle recall checkboxes & 5-color role filter.
 */
export function shouldOccludeExcerptInDoc(ex: Excerpt, cfg: RecallConfig): boolean {
  if (cfg.colorFilter && ex.color.toLowerCase() !== cfg.colorFilter.toLowerCase()) {
    return false;
  }
  if (ex.kind === 'crop') {
    return cfg.hideUnderlinesAndImages;
  }
  if (ex.style === 'underline') {
    return cfg.hideUnderlinesAndImages;
  }
  // Regular text highlight / excerpt
  const len = (ex.text || '').trim().length;
  if (cfg.hideHighlights && cfg.hideDocExcerpts) return true;
  if (cfg.hideHighlights && !cfg.hideDocExcerpts) return len <= 36;
  if (!cfg.hideHighlights && cfg.hideDocExcerpts) return len > 36 || Boolean(ex.comment?.trim());
  return false;
}

/**
 * Determines whether a mindmap card matches the active color filter and should hide its answer/body.
 */
export function shouldOccludeMindmapCardAnswer(ex: Excerpt, cfg: RecallConfig): boolean {
  if (!cfg.hideCardAnswer) return false;
  if (cfg.colorFilter && ex.color.toLowerCase() !== cfg.colorFilter.toLowerCase()) {
    return false;
  }
  const hasAnswer = Boolean(
    (!ex.isTitleOnly && ex.text?.trim()) ||
      ex.comment?.trim() ||
      (cfg.hideUnderlinesAndImages && ex.cropUrl)
  );
  return hasAnswer;
}
