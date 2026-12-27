import { describe, expect, it } from 'vitest';
import { agent, check, rulesOf } from './helpers.ts';

describe('dependency graph', () => {
  it('orders a diamond in three levels', () => {
    const report = check([
      agent('a4', { depends_on: ['a2', 'a3'] }),
      agent('a2', { depends_on: ['a1'] }),
      agent('a3', { depends_on: ['a1'] }),
      agent('a1'),
    ]);
    expect(report.ok).toBe(true);
    expect(report.levels).toEqual([['a1'], ['a2', 'a3'], ['a4']]);
  });

  it('accepts disconnected agents and repeated dependencies', () => {
    const report = check([agent('a1'), agent('a2'), agent('a3', { depends_on: ['a1', 'a1'] })]);
    expect(report.ok).toBe(true);
    expect(report.levels).toEqual([['a1', 'a2'], ['a3']]);
  });

  it('shows the path of a cycle and leaves out who only waits for it', () => {
    const report = check([
      agent('a1', { depends_on: ['a2'] }),
      agent('a2', { depends_on: ['a3'] }),
      agent('a3', { depends_on: ['a2'] }),
      agent('a4'),
    ]);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      rule: 'graph/cycle',
      agent_ids: ['a2', 'a3'],
      message: 'Dependency cycle: a2 -> a3 -> a2',
    });
    expect(report.levels).toEqual([['a4']]);
  });

  it('reports separate cycles separately', () => {
    const pair = (a: string, b: string) => [agent(a, { depends_on: [b] }), agent(b, { depends_on: [a] })];
    expect(rulesOf(check([...pair('a1', 'a2'), ...pair('b1', 'b2')]))).toEqual([
      'graph/cycle',
      'graph/cycle',
    ]);
  });

  it('reports self-dependency, missing dependency and duplicate id', () => {
    expect(rulesOf(check([agent('a1', { depends_on: ['a1'] })]))).toEqual(['graph/self-dependency']);
    expect(rulesOf(check([agent('a1', { depends_on: ['zz'] })]))).toEqual(['graph/missing-dependency']);
    expect(rulesOf(check([agent('a1'), agent('a1')]))).toEqual(['graph/duplicate-id']);
  });

  it('survives a very long chain', () => {
    const chain = Array.from({ length: 5000 }, (_, i) =>
      agent(`a${i}`, { depends_on: i ? [`a${i - 1}`] : [] }),
    );
    expect(check(chain, { max_agents: 5000 }).levels).toHaveLength(5000);
  });
});
