import type { Estimate, Range, Report } from './types.ts';

const number = new Intl.NumberFormat('en-US');
const range = ({ low, high }: Range) => `${number.format(low)} to ${number.format(high)} tokens`;

export function formatEstimate({ total, budget, by_agent }: Estimate): string {
  const lines = by_agent.map((a) => `  ${a.id}: ${range(a.total)}`);
  const limit = budget === null ? '' : ` (budget: ${number.format(budget)})`;
  return [`Estimate: ${range(total)}${limit}`, ...lines].join('\n');
}

export function formatReport({ ok, findings, levels, estimate }: Report): string {
  const lines = findings.map((f) => {
    const at = f.span ? ` [${f.span.start}-${f.span.end}]` : '';
    return `${f.severity.padEnd(5)} ${f.rule}${at}\n      ${f.message}${f.fix_hint ? `\n      fix: ${f.fix_hint}` : ''}`;
  });
  if (levels.length) lines.push(`Order: ${levels.map((l) => l.join(', ')).join(' -> ')}`);
  if (estimate) lines.push(formatEstimate(estimate));
  const errors = findings.filter((f) => f.severity === 'error').length;
  lines.push(ok ? 'OK: the plan can run' : `BLOCKED: ${errors} error(s)`);
  return lines.join('\n');
}

/** Message to send back to the model that wrote the plan. Empty when there is nothing to fix. */
export function toRetryMessage(report: Report, { maxItems = 10 } = {}): string {
  const errors = report.findings.filter((f) => f.severity === 'error');
  if (!errors.length) return '';
  const items = errors
    .slice(0, maxItems)
    .map((f) => `- [${f.rule}] ${f.message}.${f.fix_hint ? ` ${f.fix_hint}.` : ''}`);
  if (errors.length > maxItems) items.push(`- and ${errors.length - maxItems} more`);
  return [
    'The plan was rejected before running. Fix these problems and return the complete plan again, in the same format:',
    ...items,
    'Keep everything that is not listed here unchanged.',
  ].join('\n');
}
