import type { GlossaryTerm } from '../types';
import { requestJson } from './api';

const LOCAL_KEY = 'mang-sueb-glossary';
const URL = '/api/glossary';

export interface Glossary {
  /** False when terms are only saved in this browser. */
  shared: boolean;
  terms: GlossaryTerm[];
}

const readLocal = (): GlossaryTerm[] => {
  try {
    const terms = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? '[]');
    return Array.isArray(terms) ? terms : [];
  } catch {
    return [];
  }
};

const isSame = (a: GlossaryTerm, b: GlossaryTerm) => a.text.toLowerCase() === b.text.toLowerCase();

const send = (method: string, term: GlossaryTerm) =>
  requestJson(URL, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(term) });

export const loadGlossary = async (): Promise<Glossary> => {
  const glossary: Glossary = await requestJson(URL);
  const local = readLocal();
  if (!glossary.shared) return { shared: false, terms: local };

  // Terms saved here before shared storage was connected move to the team list.
  for (const term of local) {
    if (!glossary.terms.some((existing) => isSame(existing, term))) {
      await send('POST', term);
      glossary.terms.push(term);
    }
  }
  localStorage.removeItem(LOCAL_KEY);
  return glossary;
};

export const addTerm = async (glossary: Glossary, term: GlossaryTerm): Promise<Glossary> => {
  if (glossary.shared) await send('POST', term);
  const terms = [...glossary.terms.filter((existing) => !isSame(existing, term)), term];
  if (!glossary.shared) localStorage.setItem(LOCAL_KEY, JSON.stringify(terms));
  return { ...glossary, terms };
};

export const removeTerm = async (glossary: Glossary, term: GlossaryTerm): Promise<Glossary> => {
  if (glossary.shared) await send('DELETE', term);
  const terms = glossary.terms.filter((existing) => !isSame(existing, term));
  if (!glossary.shared) localStorage.setItem(LOCAL_KEY, JSON.stringify(terms));
  return { ...glossary, terms };
};
