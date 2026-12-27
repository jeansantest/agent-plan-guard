import { existsSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { findProjectAgents } from './agents.ts';
import { checkPlan } from './check.ts';
import { ConfigError } from './errors.ts';
import { defaultPolicy, definePolicy, readJson } from './policy.ts';
import { formatEstimate } from './report.ts';
import type { Fields, PolicyInput, Role } from './types.ts';

const SCHEMA_URL =
  'https://raw.githubusercontent.com/jeansantest/agent-plan-guard/main/schema/policy.schema.json';

const KNOWN_NAMES: Omit<Fields, 'agents'> & Record<string, string> = {
  id: 'id name',
  role: 'role caste casta agent_type subagent_type agent type papel',
  mission: 'mission missao prompt task instructions description tarefa',
  depends_on: 'depends_on dependsOn depende_de dependencies deps',
  max_output_tokens: 'max_output_tokens max_tokens maxTokens',
};

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Guesses the property names of a plan. A required field that stays out has to be asked. */
export function inferFields(plan: unknown): Partial<Fields> {
  if (!isObject(plan)) return {};
  const lists = Object.entries(plan).filter(([, v]) => Array.isArray(v) && v.length > 0 && v.every(isObject));
  const [key, items] = lists.find(([name]) => name === 'agents') ?? lists[0] ?? [];
  if (!key) return {};
  const present = new Set((items as Json[]).flatMap((item) => Object.keys(item)));
  const fields: Partial<Fields> = { agents: key };
  for (const [field, names] of Object.entries(KNOWN_NAMES)) {
    const name = names.split(' ').find((n) => present.has(n));
    if (name) fields[field as keyof Fields] = name;
  }
  return fields;
}

function itemsOf(plan: unknown, key: string | undefined): Json[] {
  const list = isObject(plan) && key ? plan[key] : undefined;
  return Array.isArray(list) ? list.filter(isObject) : [];
}

/** Accepts 400000, 400,000, 400.000 and 400k. */
export function parseCount(text: string): number | null {
  const match = /^(\d+|\d{1,3}(?:[.,_ ]\d{3})+)(k?)$/i.exec(text.trim());
  if (!match) return null;
  const value = Number((match[1] ?? '').replace(/\D/g, '')) * (match[2] ? 1000 : 1);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

const splitNames = (text: string) => [
  ...new Set(
    text
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean),
  ),
];

export interface InitOptions {
  root: string;
  out: string;
  planFile?: string | undefined;
  /** Accept every default without asking. */
  yes?: boolean | undefined;
}

export async function init({ root, out, planFile, yes }: InitOptions): Promise<void> {
  const rl = yes ? null : createInterface({ input: process.stdin });
  const lines = rl?.[Symbol.asyncIterator]();

  /** Asks until `parse` accepts the answer. `parse` returns an Error to explain what is wrong. */
  async function ask<T>(
    question: string,
    fallback: string,
    parse: (answer: string) => T | Error,
  ): Promise<T> {
    for (;;) {
      let answer = fallback;
      if (lines) {
        process.stdout.write(`${question}${fallback ? ` (${fallback})` : ''} `);
        const line = await lines.next();
        if (line.done) throw new ConfigError('\nCancelled: no policy was written');
        answer = line.value.trim() || fallback;
      }
      const parsed = parse(answer);
      if (!(parsed instanceof Error)) return parsed;
      if (!lines) throw new ConfigError(`${question} ${parsed.message}`);
      console.log(`  ${parsed.message}`);
    }
  }

  const yesNo = (answer: string) =>
    /^y(es)?$/i.test(answer) ? true : /^no?$/i.test(answer) ? false : new Error('Answer yes or no.');

  try {
    if (existsSync(out)) {
      if (yes) throw new ConfigError(`${out} already exists. Remove it or choose another file with --out`);
      if (!(await ask(`${out} already exists. Overwrite it?`, 'no', yesNo))) {
        throw new ConfigError('Cancelled: the policy was not changed');
      }
    }

    const found = findProjectAgents(root);
    if (found.length) {
      console.log(`Found ${found.length} agent(s) in .claude/agents:`);
      for (const { name, web } of found) console.log(`  ${name}${web ? ' (web access)' : ''}`);
    } else {
      console.log('No agents found in .claude/agents.');
    }

    const plan = planFile
      ? readJson(planFile)
      : await ask('Path to an example plan, to read its format (Enter to skip):', '', (answer) => {
          if (!answer) return null;
          try {
            return readJson(answer);
          } catch (error) {
            return error as Error;
          }
        });

    const fields = inferFields(plan);
    if (plan !== null) {
      if (!fields.agents) throw new ConfigError('The example plan has no list of agents');
      const present = [...new Set(itemsOf(plan, fields.agents).flatMap((item) => Object.keys(item)))];
      for (const field of ['id', 'role', 'mission', 'depends_on'] as const) {
        fields[field] ??= await ask(
          `Which property holds "${field}"? One of: ${present.join(', ')}.`,
          '',
          (a) => (present.includes(a) ? a : new Error(`The example plan has no property "${a}".`)),
        );
      }
      const names = Object.entries(fields).map(([field, name]) =>
        field === name ? name : `${field} = ${name}`,
      );
      console.log(`Plan format: ${names.join(', ')}`);
    }

    const planRoles = itemsOf(plan, fields.agents).flatMap((item) => {
      const role = item[fields.role ?? ''];
      return typeof role === 'string' && role.trim() ? [role.trim()] : [];
    });
    const detected = [...new Set([...found.map((a) => a.name), ...planRoles])];
    const suggested = detected.length ? detected : Object.keys(defaultPolicy.roles);
    const names = await ask('Agent roles, separated by commas:', suggested.join(', '), (answer) => {
      const list = splitNames(answer);
      return list.length ? list : new Error('Type at least one role.');
    });

    const subset = (answer: string) => {
      const list = /^none$/i.test(answer) ? [] : /^all$/i.test(answer) ? names : splitNames(answer);
      const unknown = list.filter((name) => !names.includes(name));
      return unknown.length ? new Error(`Not in the list of roles: ${unknown.join(', ')}.`) : list;
    };
    const standard = (name: string): Role | undefined =>
      Object.hasOwn(defaultPolicy.roles, name) ? defaultPolicy.roles[name] : undefined;
    const listOf = (test: (name: string) => boolean) => names.filter(test).join(', ') || 'none';

    // A role nobody described is suggested as having web access: the safe side for personal data.
    const web = await ask(
      'Which roles can reach the web? Names, "all" or "none":',
      listOf(
        (name) => found.find((a) => a.name === name)?.web ?? (standard(name) ? !!standard(name)?.web : true),
      ),
      subset,
    );
    const needsDeps = await ask(
      'Which roles only make sense after another agent, such as a reviewer? Names, "all" or "none":',
      listOf((name) => standard(name)?.requires_deps === true),
      subset,
    );

    const max_agents = await ask(
      'Maximum number of agents in a plan?',
      String(defaultPolicy.max_agents),
      (answer) => parseCount(answer) ?? new Error('Type a whole number above zero.'),
    );

    const roles = Object.fromEntries(
      names.map((name): [string, Role] => {
        const output = standard(name)?.output_tokens;
        return [
          name,
          {
            web: web.includes(name),
            ...(needsDeps.includes(name) && { requires_deps: true }),
            ...(output && { output_tokens: output }),
          },
        ];
      }),
    );
    const renamed = Object.fromEntries(Object.entries(fields).filter(([field, name]) => field !== name));
    const policy: PolicyInput = {
      $schema: SCHEMA_URL,
      ...(Object.keys(renamed).length && { fields: renamed }),
      max_agents,
      roles,
    };

    const estimate = plan === null ? null : checkPlan(plan, { policy: definePolicy(policy) }).estimate;
    if (estimate) console.log(`For reference, your example plan:\n${formatEstimate(estimate)}`);
    const limit = await ask(
      'Token budget for a whole plan? A number such as 400k, or "none":',
      'none',
      (answer) =>
        /^none$/i.test(answer)
          ? 0
          : (parseCount(answer) ?? new Error('Type a number, such as 400000 or 400k, or "none".')),
    );
    if (limit) policy.budget = { max_total_tokens: limit };

    const pii = await ask('Personal data on its way to the web: "block" or "warn"?', 'block', (answer) =>
      /^(block|warn)$/i.test(answer) ? answer.toLowerCase() : new Error('Answer block or warn.'),
    );
    if (pii === 'warn') policy.severity = { 'pii/detected': 'warn', 'pii/known-fact': 'warn' };

    definePolicy(policy);
    try {
      writeFileSync(out, `${JSON.stringify(policy, null, 2)}\n`);
    } catch (error) {
      throw new ConfigError(
        `Cannot write ${out} (${(error as NodeJS.ErrnoException).code ?? 'unknown error'})`,
      );
    }
    console.log(`\nCreated ${out}. Try it: agent-plan-guard check <plan.json> --policy ${out}`);
  } finally {
    rl?.close();
  }
}
