import type { SubtitleSegment } from '../types';

export interface ReplacementTerm {
  id: string;
  from: string;
  to: string;
}

/** Replaces whole words only ("ada" leaves "Kanada" alone) and never touches markup. */
export const applyReplacements = (segments: SubtitleSegment[], terms: ReplacementTerm[]): SubtitleSegment[] => {
  const rules = terms
    .filter((term) => term.from.trim() && term.to.trim())
    .map((term) => ({
      pattern: new RegExp(
        `(?<![\\p{L}\\p{N}])${term.from.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`,
        'giu',
      ),
      to: term.to.trim(),
    }));
  if (rules.length === 0) return segments;

  return segments.map((segment) => ({
    ...segment,
    text: segment.text
      .split(/(<[^>]*>)/)
      .map((piece) => (piece.startsWith('<') ? piece : rules.reduce((text, rule) => text.replace(rule.pattern, () => rule.to), piece)))
      .join(''),
  }));
};
