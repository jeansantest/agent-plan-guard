export type Severity = 'error' | 'warn' | 'info';

export interface Agent {
  id: string;
  role: string;
  mission: string;
  depends_on: string[];
  max_output_tokens?: number;
}

export interface Plan {
  agents: Agent[];
}

export interface Range {
  low: number;
  high: number;
}

export type RuleId =
  | 'schema/invalid'
  | 'plan/max-agents'
  | 'graph/duplicate-id'
  | 'graph/self-dependency'
  | 'graph/missing-dependency'
  | 'graph/cycle'
  | 'role/unknown'
  | 'role/missing-dependency'
  | 'role/web-without-access'
  | 'mission/dangling-context'
  | 'pii/detected'
  | 'pii/known-fact'
  | 'pii/flows-to-web'
  | 'budget/exceeded'
  | 'budget/at-risk';

export interface Finding {
  rule: RuleId;
  severity: Severity;
  agent_ids: string[];
  message: string;
  fix_hint?: string;
  /** Offsets into the mission of the first agent in `agent_ids`. */
  span?: { start: number; end: number };
}

/** What a rule returns. The engine fills in the severity from the policy. */
export type RawFinding = Omit<Finding, 'severity'>;

export interface AgentEstimate {
  id: string;
  input: Range;
  output: Range;
  total: Range;
}

export interface Estimate {
  total: Range;
  budget: number | null;
  within_budget: boolean;
  by_agent: AgentEstimate[];
}

export interface Report {
  ok: boolean;
  findings: Finding[];
  /** Agents grouped by when they can start. Agents stuck behind a cycle are left out. */
  levels: string[][];
  /** null when the plan does not match the schema. */
  estimate: Estimate | null;
}

export interface Role {
  web?: boolean;
  requires_deps?: boolean;
  output_tokens?: Range;
}

export type PiiKind = 'email' | 'cpf' | 'cnpj' | 'phone_br' | 'cep';

/** Name of each plan property, for orchestrators that use other names. */
export interface Fields {
  agents: string;
  id: string;
  role: string;
  mission: string;
  depends_on: string;
  max_output_tokens: string;
}

export interface Policy {
  fields: Fields;
  max_agents: number;
  roles: Record<string, Role>;
  severity: Partial<Record<RuleId, Severity | 'off'>>;
  pii: { detectors: PiiKind[]; facts_file?: string };
  budget: {
    max_total_tokens?: number;
    chars_per_token: { min: number; max: number };
    web_overhead_tokens: Range;
    inject_upstream_outputs: boolean;
  };
}

/** What people write in policy.json: everything is optional. */
export interface PolicyInput {
  $schema?: string;
  fields?: Partial<Fields>;
  max_agents?: number;
  roles?: Record<string, Role>;
  severity?: Policy['severity'];
  pii?: Partial<Policy['pii']>;
  budget?: Partial<Policy['budget']>;
}

export interface Fact {
  id: string;
  value: string;
  /** "name" also matches the name of a person without the middle names. */
  kind?: string;
}
