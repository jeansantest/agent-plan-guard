import type { Estimate, Finding, Range, Report } from './types.ts';

const number = new Intl.NumberFormat('en-US');
const range = ({ low, high }: Range) => `${number.format(low)} to ${number.format(high)} tokens`;

export function formatEstimate({ total, budget, by_agent }: Estimate): string {
  const lines = by_agent.map((a) => `  ${a.id}: ${range(a.total)}`);
  const limit = budget === null ? '' : ` (budget: ${number.format(budget)})`;
  return [`Estimate: ${range(total)}${limit}`, ...lines].join('\n');
}

type Group = Finding & { spans: string[] };

/** Joins findings that differ only in position, so one repeated value does not hide the others. */
function groupFindings(findings: Finding[]): Group[] {
  const groups = new Map<string, Group>();
  for (const finding of findings) {
    const key = `${finding.rule} ${finding.message}`;
    const group = groups.get(key) ?? { ...finding, spans: [] };
    if (finding.span) group.spans.push(`${finding.span.start}-${finding.span.end}`);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function formatSpans(spans: string[]): string {
  if (!spans.length) return '';
  const more = spans.length > 5 ? `, +${spans.length - 5} more` : '';
  return ` [${spans.slice(0, 5).join(', ')}${more}]`;
}

export function formatReport({ ok, findings, levels, estimate }: Report): string {
  const groups = groupFindings(findings);
  const lines = groups.map(
    (g) =>
      `${g.severity.padEnd(5)} ${g.rule}${formatSpans(g.spans)}\n      ${g.message}${g.fix_hint ? `\n      fix: ${g.fix_hint}` : ''}`,
  );
  if (levels.length) lines.push(`Order: ${levels.map((l) => l.join(', ')).join(' -> ')}`);
  if (estimate) lines.push(formatEstimate(estimate));
  const errors = groups.filter((g) => g.severity === 'error').length;
  lines.push(ok ? 'OK: the plan can run' : `BLOCKED: ${errors} error(s)`);
  return lines.join('\n');
}

/** Message to send back to the model that wrote the plan. Empty when there is nothing to fix. */
export function toRetryMessage(report: Report, { maxItems = 50 } = {}): string {
  const errors = groupFindings(report.findings.filter((f) => f.severity === 'error'));
  if (!errors.length) return '';
  const items = errors.slice(0, maxItems).map((g) => {
    const times = g.spans.length > 1 ? ` (${g.spans.length} times)` : '';
    return `- [${g.rule}] ${g.message}${times}.${g.fix_hint ? ` ${g.fix_hint}.` : ''}`;
  });
  if (errors.length > maxItems) items.push(`- and ${errors.length - maxItems} more`);
  return [
    'The plan was rejected before running. Fix these problems and return the complete plan again, in the same format:',
    ...items,
    'Keep everything that is not listed here unchanged.',
  ].join('\n');
}
