import { describe, expect, it } from 'vitest';
import { detectPii } from '../src/pii/detectors.ts';
import { findFacts } from '../src/pii/facts.ts';
import { formatReport, toRetryMessage } from '../src/report.ts';
import type { PiiKind } from '../src/types.ts';
import { agent, check, rulesOf } from './helpers.ts';

const ALL: PiiKind[] = ['email', 'cpf', 'cnpj', 'phone_br', 'cep'];
const kinds = (text: string) => detectPii(text, ALL).map((m) => m.kind);

describe('detectors', () => {
  it.each([
    ['joao.silva@example.com.br', 'email'],
    ['529.982.247-25', 'cpf'],
    ['11.222.333/0001-81', 'cnpj'],
    ['11222333000181', 'cnpj'],
    ['12.ABC.345/01DE-35', 'cnpj'],
    ['(11) 98765-4321', 'phone_br'],
    ['+55 11 98765-4321', 'phone_br'],
    ['11987654321', 'phone_br'],
    ['(11) 3456-7890', 'phone_br'],
    ['11 3456-7890', 'phone_br'],
    ['01310-100', 'cep'],
    ['CEP: 01310100', 'cep'],
  ])('finds %s', (value, kind) => {
    const text = `Dado: ${value}, fim.`;
    const [match, ...rest] = detectPii(text, ALL);
    expect(rest).toEqual([]);
    expect(match?.kind).toBe(kind);
    expect(value).toContain(text.slice(match?.start, match?.end));
  });

  it('reports both kinds when 11 digits are a valid CPF and a valid phone', () => {
    expect(kinds('52998224725').sort()).toEqual(['cpf', 'phone_br']);
  });

  it.each([
    ['CPF with wrong check digit', '529.982.247-26'],
    ['CPF with equal digits', '111.111.111-11'],
    ['CNPJ with wrong check digit', '11.222.333/0001-82'],
    ['alphanumeric CNPJ with wrong check digit', '12.ABC.345/01DE-36'],
    ['order number', 'pedido 1234567890'],
    ['long protocol', 'protocolo 20261227529982247250001'],
    ['timestamp', '1798345172000'],
    ['ISO date', '2026-12-27T03:52:12'],
    ['8 digits without the word CEP', '20261227'],
    ['version and price', 'v22.14.0 custa R$ 1.299,90'],
    ['npm scope', '@biomejs/biome@2.6.12'],
  ])('ignores %s', (_, text) => {
    expect(kinds(text)).toEqual([]);
  });

  it('stays fast on long hostile text', () => {
    const start = performance.now();
    for (const chunk of ['a.', '1 ', '11 ', 'a@a.', '9']) kinds(chunk.repeat(50_000));
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe('known facts', () => {
  const facts = [
    { id: 'home', value: 'Rua das Acácias, 42' },
    { id: 'phone', value: '(11) 98765-4321' },
    { id: 'name', value: 'Ana' },
  ];
  const found = (text: string) => findFacts(text, facts).map((m) => [m.fact_id, text.slice(m.start, m.end)]);

  it.each([
    ['perto da RUA DAS ACACIAS 42.', 'home', 'RUA DAS ACACIAS 42'],
    ['perto da Rua das Aca\u0301cias - 42.', 'home', 'Rua das Aca\u0301cias - 42'],
    ['ligue 11987654321 hoje', 'phone', '11987654321'],
    ['ligue 11 98765 4321 hoje', 'phone', '11 98765 4321'],
    ['para a ana.', 'name', 'ana'],
  ])('finds "%s"', (text, id, value) => {
    expect(found(text)).toEqual([[id, value]]);
  });

  it.each(['uma banana', 'Rua das Acácias, 421', 'id 5119876543210'])('ignores "%s"', (text) => {
    expect(found(text)).toEqual([]);
  });
});

describe('variations of known facts', () => {
  const facts = [
    { id: 'home', value: 'Rua das Acácias, 42' },
    { id: 'work', value: 'Av. Brasil, 1500' },
    { id: 'person', kind: 'name', value: 'Maria Clara de Souza Lima' },
  ];
  const found = (text: string) => findFacts(text, facts).map((m) => [m.fact_id, text.slice(m.start, m.end)]);

  it.each([
    ['perto da R. das Acácias, 42.', 'home', 'R. das Acácias, 42'],
    ['Rua das Acácias, nº 42', 'home', 'Rua das Acácias, nº 42'],
    ['na Avenida Brasil 1500', 'work', 'Avenida Brasil 1500'],
    ['sobre Maria Souza, dev', 'person', 'Maria Souza'],
    ['sobre Maria C. Lima.', 'person', 'Maria C. Lima'],
    ['sobre maria clara de souza lima', 'person', 'maria clara de souza lima'],
    ['sobre Maria de Souza e outros', 'person', 'Maria de Souza'],
  ])('finds "%s"', (text, id, value) => {
    expect(found(text)).toEqual([[id, value]]);
  });

  it.each([
    'Maria',
    'Maria C. e Ana',
    'Maria de Fátima',
    'Maria Oliveira Souza',
    'Souza Lima',
    'Rua das Acácias, 43',
    'Rua Brasil, 1500',
  ])('ignores "%s"', (text) => {
    expect(found(text)).toEqual([]);
  });

  it('needs kind "name" to skip middle names', () => {
    expect(findFacts('Maria Lima', [{ id: 'x', value: 'Maria Clara Lima' }])).toEqual([]);
  });
});

describe('many known facts', () => {
  const web = (mission: string) => [agent('a1', { role: 'researcher', mission })];

  it('finds every one of 1000 facts in the same mission', () => {
    const facts = Array.from({ length: 1000 }, (_, i) => ({ id: `client_${i}`, value: `Cliente ${i} Ltda` }));
    const mission = facts.map((f) => f.value).join(', ');
    const found = findFacts(mission, facts);
    expect(new Set(found.map((m) => m.fact_id)).size).toBe(1000);
    expect(found).toHaveLength(1000);
  });

  it('reports only the longer of two overlapping facts, and both when apart', () => {
    const facts = [
      { id: 'short', value: 'Acme' },
      { id: 'long', value: 'Acme Digital' },
      { id: 'inner', value: 'Digital' },
    ];
    expect(findFacts('A Acme Digital cresceu.', facts).map((m) => m.fact_id)).toEqual(['long']);
    expect(findFacts('Acme e Acme Digital', facts).map((m) => m.fact_id)).toEqual(['short', 'long']);
    expect(findFacts('Acme', [...facts, { id: 'same', value: 'ACME' }]).map((m) => m.fact_id)).toEqual([
      'short',
      'same',
    ]);
  });

  it('does not let a repeated fact push the others out of the retry message', () => {
    const facts = [
      { id: 'company', value: 'Acme' },
      ...Array.from({ length: 30 }, (_, i) => ({ id: `client_${i}`, value: `Cliente ${i} Ltda` })),
    ];
    const mission = `${'Acme '.repeat(60)}${facts.map((f) => f.value).join(', ')}`;
    const report = check(web(mission), {}, facts);
    const message = toRetryMessage(report);
    for (const { id, value } of facts) {
      expect(message).toContain(`(fact_id=${id})`);
      expect(message).not.toContain(value);
    }
    expect(message).toContain('(61 times)');
    expect(message).not.toContain('more');
    expect(report.findings).toHaveLength(91);
    expect(formatReport(report)).toContain('BLOCKED: 31 error(s)');
  });
});

describe('PII rules', () => {
  const mission = 'Escreva para joao@example.com.';

  it('blocks only roles with web access, including unknown ones', () => {
    expect(rulesOf(check([agent('a1', { role: 'researcher', mission })]))).toEqual(['pii/detected']);
    expect(rulesOf(check([agent('a1', { role: 'wizard', mission })]))).toEqual([
      'role/unknown',
      'pii/detected',
    ]);
    expect(check([agent('a1', { mission })]).findings).toEqual([]);
  });

  it('warns when the output reaches the web through other agents', () => {
    const report = check([
      agent('a1', { mission }),
      agent('a2', { depends_on: ['a1'] }),
      agent('a3', { role: 'reviewer', depends_on: ['a2'] }),
    ]);
    expect(report.ok).toBe(true);
    expect(report.findings).toMatchObject([{ rule: 'pii/flows-to-web', agent_ids: ['a1', 'a3'] }]);
  });

  it('never prints the value, even when the model puts it in ids and roles', () => {
    const secrets = ['joao@example.com', '529.982.247-25', 'Rua das Acácias, 42'];
    const facts = [{ id: 'home', value: 'Rua das Acácias, 42' }];
    const everywhere = secrets.map((s, i) =>
      agent(s, { role: s, mission: s, depends_on: [s, `${s} x`, secrets[i - 1] ?? 'a'] }),
    );
    const clean = [agent('a1', { role: 'researcher', mission: secrets.join(' e ') })];

    for (const plan of [everywhere, clean]) {
      const report = check(plan, {}, facts);
      expect(report.ok).toBe(false);
      const output = [JSON.stringify(report), formatReport(report), toRetryMessage(report)].join('\n');
      for (const secret of secrets) expect(output).not.toContain(secret);
    }
  });
});
