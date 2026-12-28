import React, { useState } from 'react';
import type { GlossaryTerm } from '../types';
import { explainError } from '../services/errors';
import { addTerm, Glossary, removeTerm } from '../services/glossary';
import { toTitleCase } from '../utils/spelling';

const RULES: { title: string; rules: string[] }[] = [
  {
    title: 'Words',
    rules: [
      'Indonesian words are written in standard form: "udah" becomes "sudah", "gimana" becomes "bagaimana".',
      'Exception: "enggak", "gak" and "ga" become "nggak".',
      'The speaker\'s wording is kept. Nothing is summarized or added.',
    ],
  },
  {
    title: 'Names and capitals',
    rules: [
      'Names of people, brands and places are in Title Case.',
      'Always capitalized: Pembeli, Penjual, Seller, Buyer, Affiliate.',
      'Fixed names: Shopee, Shopee Ads, Shopee Live, ShopeePay, Seller Centre, Flash Sale, Town Hall, Affiliate Marketing Solution, Affiliate Marketplace.',
    ],
  },
  {
    title: 'Italics',
    rules: [
      'All foreign words are italic. Common loanwords found in KBBI are not.',
      'Never italic: every name above, plus Livestream, Voucher, omzet and acronyms.',
      'With a prefix or suffix, only the foreign part is italic.',
    ],
  },
  {
    title: 'Lines and timing',
    rules: [
      'At most 12 words and about 84 characters per line.',
      'No line ends in a connector such as "dan", "yang" or "untuk".',
      'Subtitles never overlap, and stay for at least 1 second where there is room.',
    ],
  },
];

const KINDS: { kind: GlossaryTerm['kind']; label: string; hint: string }[] = [
  { kind: 'name', label: 'Name', hint: 'Keeps its capitals and is never italic.' },
  { kind: 'italic', label: 'Foreign word', hint: 'Is always italic.' },
];

interface RuleBookProps {
  glossary: Glossary | null;
  loadError: string;
  onChange: (glossary: Glossary) => void;
  onClose: () => void;
}

const RuleBook: React.FC<RuleBookProps> = ({ glossary, loadError, onChange, onClose }) => {
  const [text, setText] = useState('');
  const [kind, setKind] = useState<GlossaryTerm['kind']>('name');
  const [message, setMessage] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const save = async (run: (current: Glossary) => Promise<Glossary>, done: string) => {
    if (!glossary || isSaving) return false;
    setIsSaving(true);
    setMessage('');
    try {
      onChange(await run(glossary));
      setMessage(done);
      return true;
    } catch (cause) {
      setMessage(explainError(cause).message);
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim().replace(/\s+/g, ' ');
    if (!trimmed) return;
    if (!/^[\p{L}\p{N}][\p{L}\p{N} .&'+-]{0,59}$/u.test(trimmed)) {
      setMessage('Use letters, numbers, spaces and . & \' + - only, up to 60 characters.');
      return;
    }
    const term: GlossaryTerm = { text: kind === 'name' ? toTitleCase(trimmed) : trimmed.toLowerCase(), kind };
    if (await save((current) => addTerm(current, term), `Added "${term.text}".`)) setText('');
  };

  return (
    <div className="w-full max-w-3xl space-y-6 animate-blur-fade">
      <div className="flex justify-between items-center gap-4">
        <h2 className="text-3xl font-normal text-white">Rule Book</h2>
        <button onClick={onClose} className="px-6 py-3 glass-card rounded-xl border-white/10 text-sm text-slate-300 hover:text-white">Close</button>
      </div>

      <section className="glass-card rounded-3xl p-8">
        <h3 className="text-lg text-white mb-2">Your names and words</h3>
        <p className="text-sm text-slate-400 mb-6">Added terms apply to the next file you transcribe.</p>

        <form onSubmit={handleAdd}>
          <fieldset className="flex flex-wrap gap-x-8 gap-y-3 mb-4">
            <legend className="sr-only">Type</legend>
            {KINDS.map((option) => (
              <label key={option.kind} className="flex items-start gap-3 text-sm text-slate-200 cursor-pointer">
                <input
                  type="radio"
                  name="kind"
                  checked={kind === option.kind}
                  onChange={() => setKind(option.kind)}
                  className="mt-1 accent-secondary"
                />
                <span>{option.label}<span className="block text-xs text-slate-400">{option.hint}</span></span>
              </label>
            ))}
          </fieldset>
          <div className="flex flex-col sm:flex-row gap-3">
            <label htmlFor="new-term" className="sr-only">Name or word</label>
            <input
              id="new-term"
              value={text}
              maxLength={60}
              onChange={(e) => setText(e.target.value)}
              placeholder={kind === 'name' ? 'e.g. Budi Santoso' : 'e.g. engagement'}
              className="flex-1 px-5 py-3 bg-white/5 border border-white/10 rounded-xl text-white placeholder:text-slate-500 outline-none focus:border-secondary"
            />
            <button
              type="submit"
              disabled={!glossary || isSaving || !text.trim()}
              className="px-8 py-3 bg-secondary text-white rounded-xl hover:brightness-110 disabled:opacity-50"
            >
              Add
            </button>
          </div>
        </form>
        <p role="status" className="min-h-[1.25rem] mt-3 text-sm text-slate-300">{message || loadError}</p>

        {glossary && KINDS.map(({ kind: group, label }) => {
          const terms = glossary.terms.filter((t) => t.kind === group).sort((a, b) => a.text.localeCompare(b.text));
          return (
            <div key={group} className="mt-5">
              <h4 className="text-sm text-slate-400 mb-3">{label}s ({terms.length})</h4>
              {terms.length === 0 && <p className="text-sm text-slate-500">None yet.</p>}
              <ul className="flex flex-wrap gap-2">
                {terms.map((term) => (
                  <li key={term.text} className="flex items-center bg-white/5 border border-white/10 rounded-lg text-sm text-white">
                    <span className={`pl-3 py-2 ${group === 'italic' ? 'italic' : ''}`}>{term.text}</span>
                    <button
                      onClick={() => save((current) => removeTerm(current, term), `Removed "${term.text}".`)}
                      disabled={isSaving}
                      aria-label={`Remove ${term.text}`}
                      className="px-3 py-2 text-slate-400 hover:text-red-400"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        {glossary && (
          <p className="mt-6 text-xs text-slate-400">
            {glossary.shared ? 'This list is shared with your whole team.' : 'This list is saved in this browser only. Connect shared storage to share it with your team.'}
          </p>
        )}
      </section>

      <section className="glass-card rounded-3xl p-8">
        <h3 className="text-lg text-white mb-2">Built-in rules</h3>
        <p className="text-sm text-slate-400 mb-6">For Bahasa Indonesia subtitles. English output has no italics.</p>
        <div className="grid sm:grid-cols-2 gap-8">
          {RULES.map((group) => (
            <div key={group.title}>
              <h4 className="text-white mb-2">{group.title}</h4>
              <ul className="list-disc pl-5 space-y-2 text-sm text-slate-300">
                {group.rules.map((rule) => <li key={rule}>{rule}</li>)}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};

export default RuleBook;
