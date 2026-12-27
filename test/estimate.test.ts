import { describe, expect, it } from 'vitest';
import type { PolicyInput } from '../src/types.ts';
import { agent, check, rulesOf } from './helpers.ts';

const policy: PolicyInput = {
  roles: {
    web: { web: true, output_tokens: { low: 10, high: 20 } },
    plain: { output_tokens: { low: 1, high: 2 } },
  },
  budget: { chars_per_token: { min: 2, max: 4 }, web_overhead_tokens: { low: 100, high: 200 } },
};
const plan = [
  agent('a1', { role: 'web', mission: 'x'.repeat(8) }),
  agent('a2', { role: 'plain', mission: 'x'.repeat(8), depends_on: ['a1', 'a1'] }),
];

describe('estimate', () => {
  it('adds mission, web overhead and upstream outputs, once per dependency', () => {
    expect(check(plan, policy).estimate).toEqual({
      total: { low: 125, high: 250 },
      budget: null,
      within_budget: true,
      by_agent: [
        {
          id: 'a1',
          input: { low: 102, high: 204 },
          output: { low: 10, high: 20 },
          total: { low: 112, high: 224 },
        },
        { id: 'a2', input: { low: 12, high: 24 }, output: { low: 1, high: 2 }, total: { low: 13, high: 26 } },
      ],
    });
  });

  it('can leave upstream outputs out', () => {
    const report = check(plan, { ...policy, budget: { ...policy.budget, inject_upstream_outputs: false } });
    expect(report.estimate?.by_agent[1]?.input).toEqual({ low: 2, high: 4 });
  });

  it('uses the cap of the agent as the high end', () => {
    const capped = check([agent('a1', { role: 'web', max_output_tokens: 5 })], policy);
    expect(capped.estimate?.by_agent[0]?.output).toEqual({ low: 5, high: 5 });
  });

  it.each([
    [250, true, []],
    [249, true, ['budget/at-risk']],
    [125, true, ['budget/at-risk']],
    [124, false, ['budget/exceeded']],
  ])('budget of %i', (max_total_tokens, ok, expected) => {
    const report = check(plan, { ...policy, budget: { ...policy.budget, max_total_tokens } });
    expect(report.ok).toBe(ok);
    expect(rulesOf(report)).toEqual(expected);
  });
});
