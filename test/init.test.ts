import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseAgent } from '../src/agents.ts';
import { checkPlan } from '../src/check.ts';
import { inferFields, parseCount } from '../src/init.ts';
import { definePolicy, loadPolicy } from '../src/policy.ts';

const CLI = path.join(import.meta.dirname, '../dist/cli.js');

let dir: string;
let env: NodeJS.ProcessEnv;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'apg-init-'));
  // Keeps the real name and CLAUDE.md of whoever runs the tests out of them.
  const home = path.join(dir, 'home');
  env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CEILING_DIRECTORIES: path.dirname(dir),
  };
});
afterEach(() => rmSync(dir, { recursive: true }));

function init(answers: string[], args: string[] = []) {
  return new Promise<{ code: number | null; out: string; err: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, 'init', ...args], { cwd: dir, env });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => {
      out += d;
    });
    child.stderr.on('data', (d) => {
      err += d;
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out, err }));
    child.stdin.on('error', () => {});
    child.stdin.end(answers.map((a) => `${a}\n`).join(''));
  });
}
const write = (file: string, text: string) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};
const policy = () => JSON.parse(readFileSync(path.join(dir, 'policy.json'), 'utf8'));
const subagent = (name: string, extra = '') => `---\nname: ${name}\ndescription: x\n${extra}---\nPrompt\n`;

describe('project agents', () => {
  it.each([
    ['no tools field, so it inherits everything', '', true],
    ['local tools', 'tools: Read, Grep, Glob\n', false],
    ['YAML list', 'tools:\n  - Read\n  - "Edit"\n', false],
    ['inline list with a comment', 'tools: [Read, Edit] # local\n', false],
    ['WebSearch', 'tools: Read, WebSearch\n', true],
    ['Bash', 'tools: Read, Bash\n', true],
    ['MCP tool', 'tools: Read, mcp__github__*\n', true],
    ['own MCP server', 'tools: Read\nmcpServers:\n  - slack\n', true],
    ['empty tools', 'tools:\n', true],
  ])('web access with %s', (_, extra, web) => {
    expect(parseAgent(subagent('a', extra))).toEqual({ name: 'a', web });
    expect(parseAgent(subagent('a', extra).replaceAll('\n', '\r\n'))).toEqual({ name: 'a', web });
  });

  it('ignores a file without a name', () => {
    expect(parseAgent('# Notes\nname: x')).toBeNull();
  });
});

it.each([
  ['400000', 400000],
  ['400k', 400000],
  ['400,000', 400000],
  ['400.000', 400000],
  ['0', null],
  ['-5', null],
  ['4.5', null],
  ['many', null],
])('reads the count "%s"', (text, value) => {
  expect(parseCount(text)).toBe(value);
});

it('infers the property names of a plan', () => {
  const task = { id: 'f1', casta: 'x', missao: 'y', depende_de: [] };
  expect(inferFields({ notas: ['a'], tarefas: [task] })).toEqual({
    agents: 'tarefas',
    id: 'id',
    role: 'casta',
    mission: 'missao',
    depends_on: 'depende_de',
  });
  expect(inferFields({ notas: [] })).toEqual({});
});

describe('init', () => {
  it('finds the agents of the project, in subfolders too', async () => {
    write('.claude/agents/scout.md', subagent('scout'));
    write('.claude/agents/docs/writer.md', subagent('writer', 'tools: Read, Write\n'));
    const { code, out } = await init([], ['--yes']);
    expect(code).toBe(0);
    expect(out).toContain('scout (web access)');
    expect(policy().roles).toEqual({ scout: { web: true }, writer: { web: false } });
    expect(() => definePolicy(policy())).not.toThrow();
  });

  it('writes the answers, and asks again after a bad one', async () => {
    write(
      'plan.json',
      JSON.stringify({ tarefas: [{ id: 'f1', casta: 'guardia', missao: 'Revise.', depende_de: [] }] }),
    );
    const answers = ['guardia, estudiosa', 'guardian', 'guardia', 'guardia', 'lots', '4', '100k', 'warn', ''];
    const { code, out } = await init(answers, ['--plan', 'plan.json']);
    expect(code).toBe(0);
    expect(out).toContain('Not in the list of roles: guardian.');
    expect(out).toContain('For reference, your example plan:');
    expect(policy()).toMatchObject({
      fields: { agents: 'tarefas', role: 'casta', mission: 'missao', depends_on: 'depende_de' },
      max_agents: 4,
      roles: { guardia: { web: true, requires_deps: true }, estudiosa: { web: false } },
      severity: { 'pii/detected': 'warn', 'pii/known-fact': 'warn' },
      budget: { max_total_tokens: 100000 },
    });
  });

  it('asks for a property it cannot recognize', async () => {
    write('plan.json', JSON.stringify({ agents: [{ id: 'a', kind: 'x', prompt: 'y', deps: [] }] }));
    const { code } = await init(['kind', '', '', '', '', '', '', ''], ['--plan', 'plan.json']);
    expect(code).toBe(0);
    expect(policy().fields).toEqual({ role: 'kind', mission: 'prompt', depends_on: 'deps' });
    expect(policy().roles).toEqual({ x: { web: true } });
  });

  it('keeps an existing policy unless told to overwrite it', async () => {
    write('policy.json', '{}');
    expect((await init([''])).code).toBe(2);
    expect((await init([], ['--yes'])).code).toBe(2);
    expect(policy()).toEqual({});
    expect((await init(['yes', '', '', '', '', '', '', '', ''])).code).toBe(0);
    expect(policy().max_agents).toBe(6);
  });

  it('writes nothing when the input ends early', async () => {
    const { code, err } = await init(['', '']);
    expect(code).toBe(2);
    expect(err).toContain('no policy was written');
    expect(existsSync(path.join(dir, 'policy.json'))).toBe(false);
  });
});

describe('init: personal data', () => {
  const DEFAULTS = ['', '', '', '', '', '', ''];
  const facts = () => JSON.parse(readFileSync(path.join(dir, 'facts.json'), 'utf8'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, env, encoding: 'utf8' });

  beforeEach(() => {
    write('home/.gitconfig', '[user]\n  name = Maria Clara Souza\n  email = maria@example.com\n');
    write('home/.claude/CLAUDE.md', 'Fale comigo em maria@example.com ou (11) 98765-4321.\n');
  });

  it('saves only what was confirmed, ignored by git, and the policy uses it', async () => {
    git('init', '-q');
    write('.gitignore', 'node_modules');
    const { code, out } = await init([...DEFAULTS, '', 'no', 'yes', 'Zé', 'Rua das Acácias, 42', '']);
    expect(code).toBe(0);
    expect(out).toContain('Type at least 3 letters or digits.');
    expect(facts()).toEqual([
      { id: 'name_1', kind: 'name', value: 'Maria Clara Souza' },
      { id: 'phone_br_1', kind: 'phone_br', value: '(11) 98765-4321' },
      { id: 'other_1', value: 'Rua das Acácias, 42' },
    ]);
    expect(readFileSync(path.join(dir, '.gitignore'), 'utf8')).toBe('node_modules\nfacts.json\n');
    expect(git('status', '--short', '--untracked-files=all')).not.toContain('facts.json');

    const { policy, facts: loaded } = loadPolicy(path.join(dir, 'policy.json'));
    const plan = {
      agents: [
        { id: 'a1', role: 'researcher', mission: 'Pesquise Maria Souza, R. das Acácias 42', depends_on: [] },
      ],
    };
    expect(checkPlan(plan, { policy, facts: loaded }).findings.map((f) => f.rule)).toEqual([
      'pii/known-fact',
      'pii/known-fact',
    ]);
  });

  it('takes a long pasted list', async () => {
    const list = Array.from({ length: 200 }, (_, i) => `Cliente ${i} Ltda`);
    const { code } = await init([...DEFAULTS, 'no', 'no', 'no', ...list, 'cliente 7 ltda', '']);
    expect(code).toBe(0);
    expect(facts().map((f: { value: string }) => f.value)).toEqual(list);
    expect(new Set(facts().map((f: { id: string }) => f.id)).size).toBe(200);
  });

  it('keeps saved facts, does not suggest them again and warns when git tracks the file', async () => {
    git('init', '-q');
    write('facts.json', JSON.stringify([{ id: 'me', value: 'maria clara souza' }]));
    git('add', 'facts.json');
    const { code, out } = await init([...DEFAULTS, 'no', 'no', '']);
    expect(code).toBe(0);
    expect(out).not.toContain('Protect name');
    expect(out).toContain('WARNING: git already tracks this file');
    expect(facts()).toEqual([{ id: 'me', value: 'maria clara souza' }]);
  });

  it('saves and prints nothing personal with --yes', async () => {
    const { code, out } = await init([], ['--yes']);
    expect(code).toBe(0);
    expect(out).not.toMatch(/maria/i);
    expect(existsSync(path.join(dir, 'facts.json'))).toBe(false);
    expect(policy()).not.toHaveProperty('pii');
  });

  it('writes nothing when cancelled at the personal data', async () => {
    expect((await init([...DEFAULTS, 'yes'])).code).toBe(2);
    for (const file of ['facts.json', 'policy.json', '.gitignore'])
      expect(existsSync(path.join(dir, file))).toBe(false);
  });
});
