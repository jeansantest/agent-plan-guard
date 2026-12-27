import { DEFAULT_OUTPUT } from './policy.ts';
import { hasWeb, roleOf } from './roles.ts';
import type { Agent, AgentEstimate, Estimate, Plan, Policy, Range } from './types.ts';

const add = (...ranges: Range[]): Range => ({
  low: ranges.reduce((sum, r) => sum + r.low, 0),
  high: ranges.reduce((sum, r) => sum + r.high, 0),
});

const ZERO: Range = { low: 0, high: 0 };

export function estimateTokens(text: string, { min, max }: Policy['budget']['chars_per_token']): Range {
  return { low: Math.ceil(text.length / max), high: Math.ceil(text.length / min) };
}

function outputOf(agent: Agent, policy: Policy): Range {
  const range = roleOf(policy, agent.role)?.output_tokens ?? DEFAULT_OUTPUT;
  const cap = agent.max_output_tokens;
  return cap === undefined ? range : { low: Math.min(range.low, cap), high: cap };
}

export function estimatePlan(plan: Plan, policy: Policy): Estimate {
  const { budget } = policy;
  const outputs = new Map(plan.agents.map((a) => [a.id, outputOf(a, policy)]));

  const by_agent = plan.agents.map((agent): AgentEstimate => {
    const upstream = budget.inject_upstream_outputs
      ? [...new Set(agent.depends_on)].filter((id) => id !== agent.id).map((id) => outputs.get(id) ?? ZERO)
      : [];
    const input = add(
      estimateTokens(agent.mission, budget.chars_per_token),
      hasWeb(policy, agent.role) ? budget.web_overhead_tokens : ZERO,
      ...upstream,
    );
    const output = outputOf(agent, policy);
    return { id: agent.id, input, output, total: add(input, output) };
  });

  const total = add(...by_agent.map((a) => a.total));
  const limit = budget.max_total_tokens ?? null;
  return { total, budget: limit, within_budget: limit === null || total.high <= limit, by_agent };
}
