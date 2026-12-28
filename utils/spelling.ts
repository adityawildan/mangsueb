/** Everyday spoken spellings and their standard form. "nggak" is a house exception. */
const STANDARD_WORDS: Record<string, string> = {
  enggak: 'nggak', engga: 'nggak', ngga: 'nggak', gak: 'nggak', ga: 'nggak',
  udah: 'sudah', gimana: 'bagaimana', kalo: 'kalau', aja: 'saja', pake: 'pakai', sampe: 'sampai',
  karna: 'karena', gitu: 'begitu', gini: 'begini', emang: 'memang', cuman: 'cuma', trus: 'terus',
  tau: 'tahu', temen: 'teman', bener: 'benar', seneng: 'senang', dateng: 'datang', dapet: 'dapat',
  males: 'malas', cepet: 'cepat', denger: 'dengar', ngeliat: 'melihat', abis: 'habis',
  praktek: 'praktik', resiko: 'risiko', analisa: 'analisis', aktifitas: 'aktivitas', ijin: 'izin',
};

export const standardWord = (word: string): string =>
  Object.prototype.hasOwnProperty.call(STANDARD_WORDS, word) ? STANDARD_WORDS[word] : word;

/** Matches whole words; a hyphen counts as a boundary, as in "di-checkout" or "live-nya". */
export const wholeWords = (pattern: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern})(?![\\p{L}\\p{N}])`, 'giu');

export const escapePattern = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const EVERY_INFORMAL_WORD = wholeWords(Object.keys(STANDARD_WORDS).join('|'));

export const standardize = (text: string): string =>
  text.replace(EVERY_INFORMAL_WORD, (match) => {
    const standard = standardWord(match.toLowerCase());
    return match[0] === match[0].toUpperCase() ? standard[0].toUpperCase() + standard.slice(1) : standard;
  });

/** Title Case, leaving capitals inside a word alone ("ShopeePay"). */
export const toTitleCase = (name: string): string =>
  name.trim().replace(/\s+/g, ' ').replace(/(^|[\s-])(\p{Ll})/gu, (_, before, letter) => before + letter.toUpperCase());
