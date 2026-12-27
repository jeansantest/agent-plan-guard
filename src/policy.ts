import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Ajv } from 'ajv';
import { ConfigError } from './errors.ts';
import { normalizeFact } from './pii/facts.ts';
import type { Fact, Policy, PolicyInput, Range } from './types.ts';

export const DEFAULT_OUTPUT: Range = { low: 5000, high: 10000 };

export const defaultPolicy: Policy = {
  fields: {
    agents: 'agents',
    id: 'id',
    role: 'role',
    mission: 'mission',
    depends_on: 'depends_on',
    max_output_tokens: 'max_output_tokens',
  },
  max_agents: 6,
  roles: {
    researcher: { web: true, output_tokens: { low: 5000, high: 10000 } },
    analyst: { output_tokens: { low: 5000, high: 30000 } },
    builder: { output_tokens: { low: 5000, high: 30000 } },
    reviewer: { web: true, requires_deps: true, output_tokens: { low: 5000, high: 10000 } },
  },
  severity: {},
  pii: { detectors: ['email', 'cpf', 'cnpj', 'phone_br', 'cep'] },
  budget: {
    chars_per_token: { min: 2.8, max: 4.5 },
    web_overhead_tokens: { low: 8000, high: 40000 },
    inject_upstream_outputs: true,
  },
};

const ajv = new Ajv({ allErrors: true });
const validatePolicy = ajv.compile<PolicyInput>(
  JSON.parse(readFileSync(new URL('../schema/policy.schema.json', import.meta.url), 'utf8')),
);
const validateFacts = ajv.compile<Fact[]>({
  type: 'array',
  items: {
    type: 'object',
    required: ['id', 'value'],
    properties: { id: { type: 'string', minLength: 1 }, value: { type: 'string' }, kind: { type: 'string' } },
  },
});

export function definePolicy(input: unknown = {}): Policy {
  if (!validatePolicy(input)) {
    throw new ConfigError(`Invalid policy: ${ajv.errorsText(validatePolicy.errors, { dataVar: 'policy' })}`);
  }
  const policy: Policy = {
    fields: { ...defaultPolicy.fields, ...input.fields },
    max_agents: input.max_agents ?? defaultPolicy.max_agents,
    roles: input.roles ?? defaultPolicy.roles,
    severity: { ...input.severity },
    pii: { ...defaultPolicy.pii, ...input.pii },
    budget: { ...defaultPolicy.budget, ...input.budget },
  };

  const { chars_per_token, web_overhead_tokens } = policy.budget;
  const ranges = [web_overhead_tokens, ...Object.values(policy.roles).map((r) => r.output_tokens)];
  if (chars_per_token.min > chars_per_token.max || ranges.some((r) => r && r.low > r.high)) {
    throw new ConfigError('Invalid policy: a range has its lower end above its upper end');
  }
  const { agents: _, ...agentFields } = policy.fields;
  if (new Set(Object.values(agentFields)).size < Object.keys(agentFields).length) {
    throw new ConfigError('Invalid policy: two fields point to the same plan property');
  }
  return policy;
}

export function parseFacts(input: unknown): Fact[] {
  if (!validateFacts(input)) {
    throw new ConfigError(`Invalid facts: ${ajv.errorsText(validateFacts.errors, { dataVar: 'facts' })}`);
  }
  for (const [i, fact] of input.entries()) {
    if (normalizeFact(fact.value).length < 3) {
      throw new ConfigError(`Invalid facts: facts/${i}/value needs at least 3 letters or digits`);
    }
  }
  return input;
}

// JSON.parse quotes the input in its error message, which could print a secret.
export function parseJson(text: string, label: string): unknown {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new ConfigError(`${label} is not valid JSON`);
  }
}

export function readJson(file: string | URL): unknown {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    throw new ConfigError(
      `Cannot read ${file} (${(error as NodeJS.ErrnoException).code ?? 'unknown error'})`,
    );
  }
  return parseJson(text, String(file));
}

export function loadPolicy(file: string): { policy: Policy; facts: Fact[] } {
  const policy = definePolicy(readJson(file));
  const { facts_file } = policy.pii;
  const facts = facts_file ? parseFacts(readJson(path.resolve(path.dirname(file), facts_file))) : [];
  return { policy, facts };
}
