import type { Graph } from './graph.ts';
import { detectPii } from './pii/detectors.ts';
import { findFacts } from './pii/facts.ts';
import { hasWeb, roleOf } from './roles.ts';
import type { Agent, Estimate, Fact, Plan, Policy, RawFinding } from './types.ts';

export interface Context {
  plan: Plan;
  policy: Policy;
  facts: readonly Fact[];
  graph: Graph;
  estimate: Estimate;
}

export type Rule = (ctx: Context) => RawFinding[];

const DANGLING =
  /\b(?:conforme|como|veja|ver|citad[oa]s?|mencionad[oa]s?|descrit[oa]s?|dit[oa])\s+(?:acima|anteriormente)\b|\b(?:como|conforme)\s+(?:combinad[oa]|conversamos|discutid[oa]|pedid[oa] antes)\b|\b(?:as|see|mentioned|described|discussed|listed)\s+(?:above|earlier|previously)\b|\bas\s+(?:agreed|(?:we\s+)?discussed)\b/i;

const PREVIOUS_STEP =
  /\b(?:tarefa|etapa|passo|item|agente|relat[óo]rio)\s+anterior\b|\bprevious\s+(?:task|step|item|agent|report)\b/i;

const WANTS_WEB =
  /(?<!\b(?:n[ãa]o|nunca|sem|not|never|don't|without)\s)\b(?:pesquis(?:e|ar)|busque|buscar|procure|procurar|consulte|search|browse|look\s+up)\b[^.!?\n]{0,40}\b(?:web|internet|online|google)\b/i;

const maxAgents: Rule = ({ plan, policy }) =>
  plan.agents.length > policy.max_agents
    ? [
        {
          rule: 'plan/max-agents',
          agent_ids: [],
          message: `The plan has ${plan.agents.length} agents and the limit is ${policy.max_agents}`,
          fix_hint: 'Merge or drop agents',
        },
      ]
    : [];

const duplicateIds: Rule = ({ plan }) => {
  const count = new Map<string, number>();
  for (const { id } of plan.agents) count.set(id, (count.get(id) ?? 0) + 1);
  return [...count]
    .filter(([, n]) => n > 1)
    .map(([id, n]) => ({
      rule: 'graph/duplicate-id',
      agent_ids: [id],
      message: `Id "${id}" is used by ${n} agents`,
      fix_hint: 'Give each agent a unique id',
    }));
};

const dependencies: Rule = ({ plan }) => {
  const ids = new Set(plan.agents.map((a) => a.id));
  return plan.agents.flatMap((agent) =>
    [...new Set(agent.depends_on)].flatMap((dep): RawFinding[] => {
      if (dep === agent.id) {
        return [
          {
            rule: 'graph/self-dependency',
            agent_ids: [agent.id],
            message: `"${agent.id}" depends on itself`,
            fix_hint: 'Remove its own id from its dependencies',
          },
        ];
      }
      if (ids.has(dep)) return [];
      return [
        {
          rule: 'graph/missing-dependency',
          agent_ids: [agent.id],
          message: `"${agent.id}" depends on "${dep}", which is not in the plan`,
          fix_hint: 'Point to an existing agent id or remove the dependency',
        },
      ];
    }),
  );
};

const cycles: Rule = ({ graph }) =>
  graph.cycles.map((cycle) => ({
    rule: 'graph/cycle',
    agent_ids: cycle.slice(0, -1),
    message: `Dependency cycle: ${cycle.join(' -> ')}`,
    fix_hint: 'Remove one of these dependencies',
  }));

const roles: Rule = ({ plan, policy }) =>
  plan.agents.flatMap((agent): RawFinding[] => {
    const role = roleOf(policy, agent.role);
    if (!role) {
      return [
        {
          rule: 'role/unknown',
          agent_ids: [agent.id],
          message: `"${agent.id}" has the unknown role "${agent.role}"`,
          fix_hint: `Use one of: ${Object.keys(policy.roles).join(', ')}`,
        },
      ];
    }
    const findings: RawFinding[] = [];
    if (role.requires_deps && !agent.depends_on.length) {
      findings.push({
        rule: 'role/missing-dependency',
        agent_ids: [agent.id],
        message: `"${agent.id}" has role "${agent.role}" but depends on no one, so it has nothing to work on`,
        fix_hint: 'Add the ids of the agents whose output it needs',
      });
    }
    const web = role.web ? null : WANTS_WEB.exec(agent.mission);
    if (web) {
      findings.push({
        rule: 'role/web-without-access',
        agent_ids: [agent.id],
        message: `The mission of "${agent.id}" asks for web research, but role "${agent.role}" has no web access`,
        fix_hint: 'Move the research to a role with web access and depend on it',
        span: { start: web.index, end: web.index + web[0].length },
      });
    }
    return findings;
  });

const danglingContext: Rule = ({ plan }) =>
  plan.agents.flatMap((agent) => {
    const match =
      DANGLING.exec(agent.mission) ?? (agent.depends_on.length ? null : PREVIOUS_STEP.exec(agent.mission));
    if (!match) return [];
    return [
      {
        rule: 'mission/dangling-context',
        agent_ids: [agent.id],
        message: `The mission of "${agent.id}" refers to context the subagent may not have`,
        fix_hint: 'Write the missing information in the mission itself',
        span: { start: match.index, end: match.index + match[0].length },
      },
    ];
  });

const pii: Rule = ({ plan, policy, facts, graph }) => {
  const webIds = new Set(plan.agents.filter((a) => hasWeb(policy, a.role)).map((a) => a.id));

  return plan.agents.flatMap((agent: Agent): RawFinding[] => {
    const found = [
      ...findFacts(agent.mission, facts).map((m) => ({
        rule: 'pii/known-fact' as const,
        label: `known fact (fact_id=${m.fact_id})`,
        span: { start: m.start, end: m.end },
      })),
      ...detectPii(agent.mission, policy.pii.detectors).map((m) => ({
        rule: 'pii/detected' as const,
        label: m.kind,
        span: { start: m.start, end: m.end },
      })),
    ];
    if (!found.length) return [];

    if (hasWeb(policy, agent.role)) {
      return found.map(({ rule, label, span }) => ({
        rule,
        agent_ids: [agent.id],
        message: `The mission of "${agent.id}", which has web access, contains personal data: ${label}`,
        fix_hint: 'Remove the data or describe it in general terms',
        span,
      }));
    }

    const reached = [...graph.downstream(agent.id)].filter((id) => webIds.has(id));
    if (!reached.length) return [];
    return found.map(({ label, span }) => ({
      rule: 'pii/flows-to-web',
      agent_ids: [agent.id, ...reached],
      message: `The mission of "${agent.id}" contains personal data (${label}) and its output reaches agents with web access: ${reached.join(', ')}`,
      fix_hint: 'Remove the data, or tell the agent not to repeat it in its output',
      span,
    }));
  });
};

const budget: Rule = ({ estimate }) => {
  const { total, budget: limit, within_budget } = estimate;
  if (limit === null || within_budget) return [];
  const exceeded = total.low > limit;
  return [
    {
      rule: exceeded ? 'budget/exceeded' : 'budget/at-risk',
      agent_ids: [],
      message: `The plan is estimated at ${total.low} to ${total.high} tokens and the budget is ${limit}`,
      fix_hint: 'Use fewer agents or fewer dependencies',
    },
  ];
};

export const rules: Rule[] = [
  maxAgents,
  duplicateIds,
  dependencies,
  cycles,
  roles,
  danglingContext,
  pii,
  budget,
];
