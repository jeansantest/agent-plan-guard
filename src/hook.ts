import { ConfigError } from './errors.ts';
import { detectPii } from './pii/detectors.ts';
import { findFacts } from './pii/facts.ts';
import { hasWeb } from './roles.ts';
import type { Fact, Policy } from './types.ts';

export type HookDecision = { block: false } | { block: true; reason: string };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function readText(input: Record<string, unknown>, key: string): string {
  const value = input[key];
  if (typeof value !== 'string')
    throw new ConfigError(`Unexpected hook input: tool_input.${key} is not a string`);
  return value;
}

function decodeUrl(url: string): string {
  try {
    return decodeURIComponent(url.replaceAll('+', ' '));
  } catch {
    return url;
  }
}

/** Decides on a Claude Code PreToolUse event. Throws when the event is not what the docs describe. */
export function checkHook(event: unknown, policy: Policy, facts: readonly Fact[]): HookDecision {
  if (!isObject(event) || typeof event.tool_name !== 'string') {
    throw new ConfigError('Unexpected hook input: tool_name is missing');
  }
  const { tool_name } = event;
  if (tool_name !== 'Agent' && tool_name !== 'WebSearch' && tool_name !== 'WebFetch') return { block: false };
  if (!isObject(event.tool_input)) throw new ConfigError('Unexpected hook input: tool_input is missing');
  const input = event.tool_input;

  const texts: string[] = [];
  if (tool_name === 'Agent') {
    const role = typeof input.subagent_type === 'string' ? input.subagent_type : '';
    if (!hasWeb(policy, role)) return { block: false };
    texts.push(readText(input, 'prompt'));
  } else if (tool_name === 'WebSearch') {
    texts.push(readText(input, 'query'));
  } else {
    const url = readText(input, 'url');
    texts.push(url, decodeUrl(url));
    if (input.prompt !== undefined) texts.push(readText(input, 'prompt'));
  }

  const labels = new Set(
    texts.flatMap((text) => [
      ...findFacts(text, facts).map((m) => `known fact (fact_id=${m.fact_id})`),
      ...detectPii(text, policy.pii.detectors).map((m) => m.kind),
    ]),
  );
  if (!labels.size) return { block: false };
  return {
    block: true,
    reason: `${tool_name} call blocked: it would send personal data to the web: ${[...labels].join(', ')}. Remove the data or describe it in general terms.`,
  };
}
