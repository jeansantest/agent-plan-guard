#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { checkPlan } from './check.ts';
import { ConfigError } from './errors.ts';
import { checkHook } from './hook.ts';
import { init } from './init.ts';
import { defaultPolicy, loadPolicy, parseJson, readJson } from './policy.ts';
import { formatEstimate, formatReport } from './report.ts';

const USAGE = `Usage:
  agent-plan-guard init [--plan <file>] [--out <file>] [--yes]
  agent-plan-guard check <plan.json | -> [--policy <file>] [--json]
  agent-plan-guard estimate <plan.json | -> [--policy <file>] [--json]
  agent-plan-guard hook [--policy <file>]

"init" finds the agents of the project, asks for the limits and writes policy.json.
"-" reads the plan from stdin. "hook" reads a Claude Code PreToolUse event from stdin.

Exit codes: 0 ok, 1 the plan has errors, 2 bad usage or, in "hook", call blocked.`;

const readStdin = (label: string) => parseJson(readFileSync(0, 'utf8'), label);

async function run(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      policy: { type: 'string', short: 'p' },
      json: { type: 'boolean' },
      plan: { type: 'string' },
      out: { type: 'string' },
      yes: { type: 'boolean', short: 'y' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  if (values.version) {
    const pkg = readJson(new URL('../package.json', import.meta.url)) as { version: string };
    console.log(pkg.version);
    return 0;
  }

  const [command, file, ...extra] = positionals;
  if (command === 'init' && !file) {
    await init({
      root: process.cwd(),
      out: values.out ?? 'policy.json',
      planFile: values.plan,
      yes: values.yes,
    });
    return 0;
  }

  const { policy, facts } = values.policy ? loadPolicy(values.policy) : { policy: defaultPolicy, facts: [] };

  if (command === 'hook' && !file) {
    const decision = checkHook(readStdin('The hook input'), policy, facts);
    if (!decision.block) return 0;
    console.error(decision.reason);
    return 2;
  }

  if ((command !== 'check' && command !== 'estimate') || !file || extra.length) throw new ConfigError(USAGE);
  const report = checkPlan(file === '-' ? readStdin('The plan') : readJson(file), { policy, facts });

  if (command === 'check') {
    console.log(values.json ? JSON.stringify(report, null, 2) : formatReport(report));
    return report.ok ? 0 : 1;
  }
  // Without a valid shape there is no estimate, so the findings explain why.
  if (!report.estimate) {
    console.log(values.json ? JSON.stringify(report, null, 2) : formatReport(report));
    return 1;
  }
  console.log(values.json ? JSON.stringify(report.estimate, null, 2) : formatEstimate(report.estimate));
  return 0;
}

// Anything unexpected exits with 2: in a hook, that is the only code that blocks the call.
try {
  process.exitCode = await run();
} catch (error) {
  const known =
    error instanceof ConfigError || (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS');
  console.error(known ? (error as Error).message : 'agent-plan-guard: unexpected error');
  process.exitCode = 2;
}
