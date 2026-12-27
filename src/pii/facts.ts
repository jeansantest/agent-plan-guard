import type { Fact } from '../types.ts';

export interface FactMatch {
  fact_id: string;
  start: number;
  end: number;
}

interface Normalized {
  text: string;
  /** Position in the original text of each normalized character. */
  starts: number[];
  ends: number[];
}

/** Drops accents and case, and turns every run of punctuation or spaces into `separator`. */
function normalize(original: string, separator: '' | ' '): Normalized {
  let text = '';
  const starts: number[] = [];
  const ends: number[] = [];
  let index = 0;
  for (const char of original) {
    const start = index;
    index += char.length;
    const plain = char.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
    const clean = plain.replace(/[^\p{L}\p{N}]/gu, '');
    if (!clean) {
      const isAccent = plain === '';
      if (!isAccent && separator && text && !text.endsWith(' ')) {
        text += ' ';
        starts.push(start);
        ends.push(index);
      }
      continue;
    }
    text += clean;
    for (let i = 0; i < clean.length; i++) {
      starts.push(start);
      ends.push(index);
    }
  }
  return { text, starts, ends };
}

export const normalizeFact = (value: string): string => normalize(value, '').text;

interface Token {
  text: string;
  start: number;
  end: number;
}

const ABBREVIATIONS = new Map(
  Object.entries({
    r: 'rua',
    av: 'avenida',
    al: 'alameda',
    tv: 'travessa',
    trav: 'travessa',
    pc: 'praca',
    pca: 'praca',
    rod: 'rodovia',
    estr: 'estrada',
    st: 'street',
    ave: 'avenue',
    rd: 'road',
    blvd: 'boulevard',
  }),
);
const NUMBER_MARKS = new Set(['n', 'no', 'num', 'numero']);
const PARTICLES = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

/** Words of the text, with address abbreviations expanded and the "nº" before a number dropped. */
function tokenize(original: string): Token[] {
  const { text, starts, ends } = normalize(original, ' ');
  const tokens = [...text.matchAll(/[^ ]+/g)].map(({ 0: word, index }) => ({
    text: ABBREVIATIONS.get(word) ?? word,
    start: starts[index] ?? 0,
    end: ends[index + word.length - 1] ?? original.length,
  }));
  return tokens.filter((t, i) => !(NUMBER_MARKS.has(t.text) && /^\d/.test(tokens[i + 1]?.text ?? '')));
}

type Matcher = (tokens: Token[], from: number) => number | null;

const exactly =
  (words: string[]): Matcher =>
  (tokens, from) =>
    words.every((word, i) => tokens[from + i]?.text === word) ? from + words.length - 1 : null;

/** First name followed by any of the others, in order: "Maria Souza" and "Maria C. Souza" for "Maria Clara Souza". */
const personName =
  ([first, ...others]: string[]): Matcher =>
  (tokens, from) => {
    if (tokens[from]?.text !== first) return null;
    let last: number | null = null;
    let next = 0;
    for (let i = from + 1; i < tokens.length; i++) {
      const word = tokens[i]?.text ?? '';
      const at = others.findIndex(
        (o, j) => j >= next && (o === word || (word.length === 1 && o.startsWith(word))),
      );
      if (at === -1) break;
      next = at + 1;
      if (word.length > 1 && !PARTICLES.has(word)) last = i;
    }
    return last;
  };

function findNumber(text: string, compact: Normalized, value: string): Omit<FactMatch, 'fact_id'>[] {
  const needle = normalizeFact(value);
  const matches = [];
  for (let i = compact.text.indexOf(needle); needle && i !== -1; i = compact.text.indexOf(needle, i + 1)) {
    const start = compact.starts[i] ?? 0;
    const end = compact.ends[i + needle.length - 1] ?? text.length;
    if (!/\p{N}/u.test(`${text[start - 1] ?? ''}${text[end] ?? ''}`)) matches.push({ start, end });
  }
  return matches;
}

export function findFacts(text: string, facts: readonly Fact[]): FactMatch[] {
  if (!facts.length) return [];
  const tokens = tokenize(text);
  const compact = normalize(text, '');

  const matches = facts
    .flatMap(({ id, value, kind }): FactMatch[] => {
      // Phones and documents show up with any punctuation, so numbers are compared without separators.
      if (!/\p{L}/u.test(value)) return findNumber(text, compact, value).map((m) => ({ fact_id: id, ...m }));

      const words = tokenize(value).map((t) => t.text);
      if (!words.length) return [];
      const match = kind === 'name' && words.length > 1 ? personName(words) : exactly(words);
      return tokens.flatMap((token, i) => {
        const last = match(tokens, i);
        return last === null
          ? []
          : [{ fact_id: id, start: token.start, end: tokens[last]?.end ?? token.end }];
      });
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);

  // "Acme" inside "Acme Digital" is the same leak: only the longer fact is reported.
  let widest: FactMatch | undefined;
  return matches.filter((m) => {
    if (widest && m.end <= widest.end && (m.start !== widest.start || m.end !== widest.end)) return false;
    widest = m;
    return true;
  });
}
