import { describe, expect, it } from 'vitest';
import { checkPlan } from '../src/check.ts';
import { definePolicy } from '../src/policy.ts';
import { agent } from './helpers.ts';

describe('plan schema', () => {
  it.each([
    ['one agent', { agents: [agent('a1')] }],
    ['extra properties', { title: 'x', agents: [agent('a1', { nickname: 'Scout' })] }],
    ['output cap', { agents: [agent('a1', { max_output_tokens: 500 })] }],
  ])('accepts %s', (_, plan) => {
    expect(checkPlan(plan).ok).toBe(true);
  });

  it.each([
    ['not an object', 'text', '/ must be object'],
    ['null', null, '/ must be object'],
    ['no agents', { agents: [] }, '/agents must NOT have fewer than 1 items'],
    ['wrong type', { agents: [agent('a1', { depends_on: 'a2' })] }, '/agents/0/depends_on must be array'],
    ['blank mission', { agents: [agent('a1', { mission: '  ' })] }, '/agents/0/mission must not be blank'],
  ])('rejects %s and says where', (_, plan, message) => {
    const report = checkPlan(plan);
    expect(report).toMatchObject({ ok: false, levels: [], estimate: null });
    expect(report.findings.map((f) => f.message)).toContain(message);
  });

  it('reads plans that use other property names', () => {
    const policy = definePolicy({
      fields: { agents: 'tarefas', role: 'casta', mission: 'missao', depends_on: 'depende_de' },
      roles: { estudiosa: {} },
    });
    const task = { id: 'f1', casta: 'estudiosa', missao: 'Compare as opções.', depende_de: ['f1'] };
    expect(checkPlan({ tarefas: [task] }, { policy }).findings[0]?.rule).toBe('graph/self-dependency');
    expect(checkPlan({ tarefas: [{ ...task, missao: 1 }] }, { policy }).findings[0]?.message).toBe(
      '/tarefas/0/missao must be string',
    );
  });
});
