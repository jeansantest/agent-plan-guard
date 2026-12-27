import { Ajv, type ErrorObject } from 'ajv';
import type { Agent, Fields, Plan, RawFinding } from './types.ts';

function planSchema(f: Fields) {
  return {
    type: 'object',
    required: [f.agents],
    properties: {
      [f.agents]: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          required: [f.id, f.role, f.mission, f.depends_on],
          properties: {
            [f.id]: { type: 'string', minLength: 1 },
            [f.role]: { type: 'string', minLength: 1 },
            [f.mission]: { type: 'string', pattern: '\\S' },
            [f.depends_on]: { type: 'array', items: { type: 'string' } },
            [f.max_output_tokens]: { type: 'integer', minimum: 1 },
          },
        },
      },
    },
  };
}

const toFinding = (e: ErrorObject): RawFinding => ({
  rule: 'schema/invalid',
  agent_ids: [],
  message: `${e.instancePath || '/'} ${e.keyword === 'pattern' ? 'must not be blank' : e.message}`,
});

export type ParsedPlan = { ok: true; plan: Plan } | { ok: false; findings: RawFinding[] };

export function parsePlan(input: unknown, f: Fields): ParsedPlan {
  const validate = new Ajv({ allErrors: true }).compile<Record<string, Record<string, unknown>[]>>(
    planSchema(f),
  );
  if (!validate(input)) return { ok: false, findings: (validate.errors ?? []).map(toFinding) };

  const agents = (input[f.agents] ?? []).map((raw): Agent => {
    const agent: Agent = {
      id: raw[f.id] as string,
      role: raw[f.role] as string,
      mission: raw[f.mission] as string,
      depends_on: raw[f.depends_on] as string[],
    };
    const max = raw[f.max_output_tokens] as number | undefined;
    return max === undefined ? agent : { ...agent, max_output_tokens: max };
  });
  return { ok: true, plan: { agents } };
}
