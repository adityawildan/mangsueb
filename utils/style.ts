import type { CaptionLine, GlossaryTerm } from '../types';
import { countWords, isConnector } from './captions';
import { escapePattern, standardize, toTitleCase, wholeWords } from './spelling';

/** Always spelled this way in Bahasa Indonesia subtitles. */
const FIXED_SPELLING: [pattern: string, spelling: string][] = [
  ['affiliate marketing solution', 'Affiliate Marketing Solution'],
  ['affiliate marketplace', 'Affiliate Marketplace'],
  ['seller cent(?:re|er)', 'Seller Centre'],
  ['shopee ads', 'Shopee Ads'],
  ['shopee live', 'Shopee Live'],
  ['shopee ?pay', 'ShopeePay'],
  ['flash sale', 'Flash Sale'],
  ['town hall', 'Town Hall'],
  ['shopee', 'Shopee'],
  ['pembeli', 'Pembeli'],
  ['penjual', 'Penjual'],
  ['seller', 'Seller'],
  ['buyer', 'Buyer'],
  ['affiliate', 'Affiliate'],
];

const FIXED_SPELLING_ENGLISH = FIXED_SPELLING.filter(([, spelling]) => /^(Shopee|Seller|Buyer|Affiliate)/.test(spelling));

const NEVER_ITALIC = [
  'affiliate marketing solution', 'affiliate marketplace', 'seller centre', 'shopee ads', 'shopee live', 'shopeepay',
  'flash sale', 'town hall', 'livestream', 'voucher', 'shopee', 'omzet', 'seller', 'buyer', 'affiliate',
];

const stripTags = (text: string) => text.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

const spell = (text: string, rules: [string, string][]): string =>
  rules.reduce((result, [pattern, spelling]) => result.replace(wholeWords(pattern), () => spelling), text);

/** Writes each name in Title Case wherever it appears. */
export const capitalizeNames = (text: string, names: string[]): string =>
  spell(text, names.filter((name) => name.trim().length > 1).map((name) => [escapePattern(name.trim()), toTitleCase(name)]));

const italicize = (text: string, foreignTerms: string[], names: string[]): string => {
  if (foreignTerms.length === 0) return text;
  // Listed longest first, so a protected or longer phrase wins over a word inside it.
  const upright = new Set([...NEVER_ITALIC, ...names]);
  const terms = [...upright, ...foreignTerms].sort((a, b) => b.length - a.length).map(escapePattern);
  return text
    .replace(wholeWords(terms.join('|')), (match) => {
      const isAcronym = match.length > 1 && match === match.toUpperCase();
      return isAcronym || upright.has(match.toLowerCase()) ? match : `<i>${match}</i>`;
    })
    .replace(/<\/i>( ?)<i>/g, '$1');
};

/** Moves a connector such as "dan" or "yang" from the end of a line to the start of the next. */
const moveTrailingConnectors = (lines: CaptionLine[]): CaptionLine[] => {
  const result = lines.map((line) => ({ ...line }));
  for (let i = 0; i < result.length - 1; i++) {
    const line = result[i];
    const next = result[i + 1];
    while (countWords(line.text) > 1 && line.last > line.first) {
      const words = line.text.split(' ');
      const tail = words[words.length - 1];
      if (!isConnector(tail) || /[.?!]$/.test(tail)) break;
      line.text = words.slice(0, -1).join(' ');
      line.last--;
      next.text = `${tail} ${next.text}`;
      next.first--;
    }
  }
  return result;
};

/**
 * Applies the house style in code, so it holds no matter how the lines were
 * written. The AI only decides which words are foreign.
 */
export const applyHouseStyle = (
  lines: CaptionLine[],
  foreignTerms: string[],
  language: string,
  glossary: GlossaryTerm[] = [],
): CaptionLine[] => {
  const isEnglish = language === 'English';
  const ofKind = (kind: GlossaryTerm['kind']) => glossary.filter((term) => term.kind === kind).map((term) => term.text);
  const names = ofKind('name');
  const tagged = lines.flatMap((line) => [...line.text.matchAll(/<i>(.*?)<\/i>/gi)].map((match) => match[1]));
  const terms = [
    ...new Set(
      [...foreignTerms, ...tagged, ...ofKind('italic')]
        .map((term) => stripTags(term).toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
        .filter((term) => term && countWords(term) <= 5),
    ),
  ];

  const plain = moveTrailingConnectors(lines.map((line) => ({ ...line, text: stripTags(line.text) })));
  return plain.map((line) => {
    if (isEnglish) return { ...line, text: capitalizeNames(spell(line.text, FIXED_SPELLING_ENGLISH), names) };
    const spelled = capitalizeNames(spell(standardize(line.text), FIXED_SPELLING), names);
    return { ...line, text: italicize(spelled, terms, names.map((name) => name.toLowerCase())) };
  });
};
