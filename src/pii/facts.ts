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

function* occurrences(haystack: string, needle: string) {
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + 1)) yield i;
}

export function findFacts(text: string, facts: readonly Fact[]): FactMatch[] {
  if (!facts.length) return [];
  const spaced = normalize(text, ' ');
  const compact = normalize(text, '');
  const matches: FactMatch[] = [];

  for (const { id, value } of facts) {
    // Phones and documents show up with any punctuation, so numbers are compared without separators.
    const numeric = !/\p{L}/u.test(value);
    const source = numeric ? compact : spaced;
    const needle = normalize(value, numeric ? '' : ' ').text.trim();
    const boundary = numeric ? /\p{N}/u : /[\p{L}\p{N}]/u;
    for (const i of needle ? occurrences(source.text, needle) : []) {
      const start = source.starts[i] ?? 0;
      const end = source.ends[i + needle.length - 1] ?? text.length;
      const before = numeric ? (text[start - 1] ?? '') : (source.text[i - 1] ?? '');
      const after = numeric ? (text[end] ?? '') : (source.text[i + needle.length] ?? '');
      if (!boundary.test(before) && !boundary.test(after)) matches.push({ fact_id: id, start, end });
    }
  }
  return matches.sort((a, b) => a.start - b.start);
}
