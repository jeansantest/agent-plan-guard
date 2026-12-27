import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { agent } from './helpers.ts';

const root = path.join(import.meta.dirname, '..');
const fixture = (name: string) => readFileSync(path.join(root, 'test/fixtures/hook', name), 'utf8');

function node(args: string[], input = '') {
  return new Promise<{ code: number | null; out: string; err: string }>((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: root });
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
    child.stdin.end(input);
  });
}
const cli = (args: string[], input?: string) => node(['dist/cli.js', ...args], input);
const good = JSON.stringify({ agents: [agent('a1')] });

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'apg-'));
});
afterAll(() => rmSync(dir, { recursive: true }));

const save = (name: string, text: string) => {
  const file = path.join(dir, name);
  writeFileSync(file, text);
  return file;
};

describe.concurrent('CLI', () => {
  it('check: exits 0 for a good plan, from a file with BOM or from stdin', async () => {
    expect(await cli(['check', save('good.json', `\uFEFF${good}`)])).toMatchObject({ code: 0, err: '' });
    expect((await cli(['check', '-'], good)).out).toContain('OK: the plan can run');
  });

  it('check: exits 1 and keeps the JSON format stable', async ({ expect }) => {
    const { code, out } = await cli([
      'check',
      'examples/plan.json',
      '--policy',
      'examples/policy.json',
      '--json',
    ]);
    expect(code).toBe(1);
    expect(JSON.parse(out)).toMatchSnapshot();
  });

  it('estimate: exits 0 even when check would fail, and 1 without a valid shape', async () => {
    const { code, out } = await cli(['estimate', 'examples/plan.json', '--json']);
    expect(code).toBe(0);
    expect(JSON.parse(out)).toHaveProperty('total.low');
    expect((await cli(['estimate', '-'], '{}')).code).toBe(1);
  });

  it.each([
    ['no command', []],
    ['unknown command', ['run', 'examples/plan.json']],
    ['unknown option', ['check', 'examples/plan.json', '--polcy', 'x']],
    ['missing file', ['check', 'nope.json']],
    ['missing policy', ['check', 'examples/plan.json', '--policy', 'nope.json']],
  ])('exits 2 on %s', async (_, args) => {
    const { code, out, err } = await cli(args);
    expect({ code, out }).toEqual({ code: 2, out: '' });
    expect(err).not.toBe('');
  });

  it('exits 2 when the facts file is missing instead of checking without it', async () => {
    const policy = save('policy.json', JSON.stringify({ pii: { facts_file: 'missing.json' } }));
    expect((await cli(['check', '-', '--policy', policy], good)).code).toBe(2);
  });

  it('does not quote broken JSON in the error', async () => {
    const { code, err } = await cli(['check', '-'], '{"mission": joao@example.com');
    expect(code).toBe(2);
    expect(err).not.toContain('joao');
  });
});

describe.concurrent('hook', () => {
  const event = (tool_name: string, tool_input: unknown) => JSON.stringify({ tool_name, tool_input });

  it.each([
    ['subagent with web access', fixture('agent.json')],
    ['subagent of unknown type', event('Agent', { prompt: 'Email joao@example.com' })],
    ['search query', event('WebSearch', { query: 'cpf 529.982.247-25' })],
    ['encoded URL', event('WebFetch', { url: 'https://example.com/?q=joao%40example.com', prompt: 'read' })],
  ])('blocks personal data in: %s', async (_, input) => {
    const { code, out, err } = await cli(['hook'], input);
    expect({ code, out }).toEqual({ code: 2, out: '' });
    expect(err).toContain('call blocked');
    expect(err).not.toMatch(/joao|529\.982|01310/);
  });

  it.each([
    ['clean search', fixture('websearch.json')],
    ['subagent without web access', event('Agent', { subagent_type: 'analyst', prompt: 'joao@example.com' })],
    ['other tool', event('Bash', { command: 'echo joao@example.com' })],
  ])('stays silent on: %s', async (_, input) => {
    expect(await cli(['hook'], input)).toEqual({ code: 0, out: '', err: '' });
  });

  it.each([
    ['empty stdin', ''],
    ['no tool_name', '{}'],
    ['no tool_input', '{"tool_name":"WebSearch"}'],
    ['query of another type', event('WebSearch', { query: 1 })],
    ['null', 'null'],
  ])('fails closed on: %s', async (_, input) => {
    expect((await cli(['hook'], input)).code).toBe(2);
  });

  it('fails closed on a broken policy', async () => {
    const policy = save('broken.json', '{');
    expect((await cli(['hook', '--policy', policy], fixture('websearch.json'))).code).toBe(2);
  });
});

it('the retry example fixes the plan', async () => {
  const { code, out } = await node(['examples/retry-loop.mjs']);
  expect(code).toBe(0);
  expect(out).toContain('Plan accepted after 1 retry(ies)');
});
