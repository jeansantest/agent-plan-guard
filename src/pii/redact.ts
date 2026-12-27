import type { Fact, PiiKind } from '../types.ts';
import { detectPii } from './detectors.ts';
import { findFacts } from './facts.ts';

/** Ids and roles come from the model too, so anything copied from the plan goes through here. */
export function redact(text: string, detectors: readonly PiiKind[], facts: readonly Fact[]): string {
  const spans = [...detectPii(text, detectors), ...findFacts(text, facts)].sort((a, b) => a.start - b.start);
  let out = '';
  let from = 0;
  for (const { start, end } of spans) {
    if (start >= from) out += `${text.slice(from, start)}[redacted]`;
    from = Math.max(from, end);
  }
  return out + text.slice(from);
}
