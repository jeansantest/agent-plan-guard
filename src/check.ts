import { estimatePlan } from './estimate.ts';
import { buildGraph } from './graph.ts';
import { redact } from './pii/redact.ts';
import { defaultPolicy } from './policy.ts';
import { rules } from './rules.ts';
import { parsePlan } from './schema.ts';
import type { Fact, Finding, Policy, RawFinding, Report, RuleId, Severity } from './types.ts';

const DEFAULT_SEVERITY: Record<RuleId, Severity> = {
  'schema/invalid': 'error',
  'plan/max-agents': 'error',
  'graph/duplicate-id': 'error',
  'graph/self-dependency': 'error',
  'graph/missing-dependency': 'error',
  'graph/cycle': 'error',
  'role/unknown': 'error',
  'role/missing-dependency': 'warn',
  'role/web-without-access': 'warn',
  'mission/dangling-context': 'warn',
  'pii/detected': 'error',
  'pii/known-fact': 'error',
  'pii/flows-to-web': 'warn',
  'budget/exceeded': 'error',
  'budget/at-risk': 'warn',
};

const ORDER: Severity[] = ['error', 'warn', 'info'];

export interface CheckOptions {
  policy?: Policy;
  facts?: readonly Fact[];
}

export function checkPlan(input: unknown, { policy = defaultPolicy, facts = [] }: CheckOptions = {}): Report {
  const safe = (text: string) => redact(text, policy.pii.detectors, facts);

  const grade = (found: RawFinding[]): Finding[] =>
    found
      .flatMap((f): Finding[] => {
        const severity = policy.severity[f.rule] ?? DEFAULT_SEVERITY[f.rule];
        if (severity === 'off') return [];
        return [{ ...f, severity, agent_ids: f.agent_ids.map(safe), message: safe(f.message) }];
      })
      .sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity));

  const parsed = parsePlan(input, policy.fields);
  if (!parsed.ok) return { ok: false, findings: grade(parsed.findings), levels: [], estimate: null };

  const { plan } = parsed;
  const graph = buildGraph(plan.agents);
  const estimate = estimatePlan(plan, policy);
  const findings = grade(rules.flatMap((rule) => rule({ plan, policy, facts, graph, estimate })));

  return {
    ok: findings.every((f) => f.severity !== 'error'),
    findings,
    levels: graph.levels.map((level) => level.map(safe)),
    estimate: { ...estimate, by_agent: estimate.by_agent.map((a) => ({ ...a, id: safe(a.id) })) },
  };
}
