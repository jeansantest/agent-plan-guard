import { describe, expect, it } from 'vitest';
import { ConfigError } from '../src/errors.ts';
import { definePolicy, parseFacts } from '../src/policy.ts';
import { agent, check, rulesOf } from './helpers.ts';

describe('role and mission rules', () => {
  it('limits the number of agents', () => {
    const agents = Array.from({ length: 7 }, (_, i) => agent(`a${i}`));
    expect(rulesOf(check(agents))).toEqual(['plan/max-agents']);
    expect(check(agents, { max_agents: 7 }).ok).toBe(true);
  });

  it.each(['wizard', 'constructor', '__proto__'])('rejects the unknown role %s', (role) => {
    expect(rulesOf(check([agent('a1', { role })]))).toEqual(['role/unknown']);
  });

  it('warns about a reviewer with nothing to review', () => {
    const report = check([agent('a1', { role: 'reviewer' })]);
    expect(report.ok).toBe(true);
    expect(rulesOf(report)).toEqual(['role/missing-dependency']);
    expect(rulesOf(check([agent('a1'), agent('a2', { role: 'reviewer', depends_on: ['a1'] })]))).toEqual([]);
  });

  it.each([
    ['Pesquise na web os preços.', true],
    ['Search the web for prices.', true],
    ['Não pesquise na web, use só o relatório.', false],
    ['Do not search the web.', false],
    ['Compare web frameworks.', false],
  ])('role without web access: "%s"', (mission, warns) => {
    expect(rulesOf(check([agent('a1', { mission })]))).toEqual(warns ? ['role/web-without-access'] : []);
    expect(rulesOf(check([agent('a1', { mission, role: 'researcher' })]))).toEqual([]);
  });

  it.each([
    ['Faça a tabela conforme acima.', true],
    ['Siga o formato como combinado.', true],
    ['Compare the options as discussed above.', true],
    ['Compare prices above 100 dollars.', false],
    ['Considere valores acima de 100 reais.', false],
  ])('dangling context: "%s"', (mission, warns) => {
    expect(rulesOf(check([agent('a1', { mission })]))).toEqual(warns ? ['mission/dangling-context'] : []);
  });

  it('allows "previous report" only when there is a dependency to provide it', () => {
    const mission = 'Resuma o relatório anterior.';
    expect(rulesOf(check([agent('a1', { mission })]))).toEqual(['mission/dangling-context']);
    expect(rulesOf(check([agent('a1'), agent('a2', { mission, depends_on: ['a1'] })]))).toEqual([]);
  });

  it('lets the policy change or silence a severity', () => {
    const agents = [agent('a1', { role: 'reviewer' })];
    expect(check(agents, { severity: { 'role/missing-dependency': 'error' } }).ok).toBe(false);
    expect(check(agents, { severity: { 'role/missing-dependency': 'off' } }).findings).toEqual([]);
  });
});

describe('policy', () => {
  it.each([
    ['unknown property', { max_agent: 3 }],
    ['unknown rule', { severity: { 'graph/cycles': 'off' } }],
    ['inverted range', { roles: { a: { output_tokens: { low: 2, high: 1 } } } }],
    ['two fields on one property', { fields: { role: 'id' } }],
  ])('rejects %s', (_, policy) => {
    expect(() => definePolicy(policy)).toThrow(ConfigError);
  });

  it('keeps the other defaults when one budget value changes', () => {
    expect(definePolicy({ budget: { max_total_tokens: 1 } }).budget.inject_upstream_outputs).toBe(true);
  });

  it('rejects a fact too short to be useful without printing it', () => {
    expect(() => parseFacts([{ id: 'x', value: 'Zé' }])).toThrow('facts/0/value needs at least 3');
  });
});
