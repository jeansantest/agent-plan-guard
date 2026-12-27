import { checkPlan } from '../src/check.ts';
import { definePolicy } from '../src/policy.ts';
import type { Fact, PolicyInput } from '../src/types.ts';

export const agent = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  role: 'analyst',
  mission: 'Compare the two options and write a table.',
  depends_on: [] as string[],
  ...over,
});

export const check = (agents: unknown[], policy: PolicyInput = {}, facts: Fact[] = []) =>
  checkPlan({ agents }, { policy: definePolicy(policy), facts });

export const rulesOf = (report: { findings: { rule: string }[] }) => report.findings.map((f) => f.rule);
