import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { detectPii } from './pii/detectors.ts';
import { normalizeFact } from './pii/facts.ts';
import { defaultPolicy } from './policy.ts';
import type { Fact } from './types.ts';

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null; // no git, not a repository, or a "no" answer
  }
}

function readIfExists(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/** Personal data of whoever runs `init`. Nothing here is saved without their confirmation. */
export function suggestFacts(root: string): { kind: string; value: string }[] {
  const config = (key: string) =>
    (git(root, ['config', '--get-all', key]) ?? '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

  const claudeDir = process.env.CLAUDE_CONFIG_DIR ?? path.join(homedir(), '.claude');
  const memories = [
    path.join(root, 'CLAUDE.md'),
    path.join(root, 'CLAUDE.local.md'),
    path.join(root, '.claude', 'CLAUDE.md'),
    path.join(claudeDir, 'CLAUDE.md'),
  ].map(readIfExists);

  const found = [
    ...config('user.name').map((value) => ({ kind: 'name', value })),
    ...config('user.email').map((value) => ({ kind: 'email', value })),
    ...memories.flatMap((text) =>
      detectPii(text, defaultPolicy.pii.detectors).map((m) => ({
        kind: m.kind,
        value: text.slice(m.start, m.end),
      })),
    ),
  ];
  const unique = new Map<string, { kind: string; value: string }>();
  for (const fact of found) {
    const key = normalizeFact(fact.value);
    // GitHub's noreply address is made to be public.
    if (key.length < 3 || fact.value.endsWith('@users.noreply.github.com') || unique.has(key)) continue;
    unique.set(key, fact);
  }
  return [...unique.values()];
}

/** Adds the new values with ids that say the type, never the value: ids show up in reports. */
export function addFacts(saved: Fact[], chosen: Omit<Fact, 'id'>[]): Fact[] {
  const facts = [...saved];
  const values = new Set(saved.map((f) => normalizeFact(f.value)));
  for (const fact of chosen) {
    const key = normalizeFact(fact.value);
    if (values.has(key)) continue;
    values.add(key);
    const base = fact.kind ?? 'other';
    let n = 1;
    while (facts.some((f) => f.id === `${base}_${n}`)) n++;
    facts.push({ id: `${base}_${n}`, ...fact });
  }
  return facts;
}

export function ignoreFile(file: string): void {
  const dir = path.dirname(path.resolve(file));
  const name = path.basename(file);
  if (git(dir, ['check-ignore', '--no-index', name]) !== null) return;
  const target = path.join(dir, '.gitignore');
  const text = existsSync(target) ? readFileSync(target, 'utf8') : '';
  if (text.split(/\r?\n/).at(-1) === name || text.split(/\r?\n/).at(-2) === name) return;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  writeFileSync(target, `${text}${text && !text.endsWith('\n') ? eol : ''}${name}${eol}`);
}

export const isTracked = (file: string): boolean =>
  git(path.dirname(path.resolve(file)), ['ls-files', '--error-unmatch', path.basename(file)]) !== null;
