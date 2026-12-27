import type { PiiKind } from '../types.ts';

export interface PiiMatch {
  kind: PiiKind;
  start: number;
  end: number;
}

function checkDigit(values: number[], weights: number[]): number {
  const rest = values.reduce((sum, v, i) => sum + v * (weights[i] ?? 0), 0) % 11;
  return rest < 2 ? 0 : 11 - rest;
}

const allEqual = (text: string) => new Set(text).size === 1;

export function isCpf(text: string): boolean {
  const digits = text.replace(/\D/g, '');
  if (digits.length !== 11 || allEqual(digits)) return false;
  const n = [...digits].map(Number);
  return (
    checkDigit(n.slice(0, 9), [10, 9, 8, 7, 6, 5, 4, 3, 2]) === n[9] &&
    checkDigit(n.slice(0, 10), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]) === n[10]
  );
}

/** Covers the alphanumeric CNPJ issued since July 2026: each character is worth its ASCII code minus 48. */
export function isCnpj(text: string): boolean {
  const chars = text.replace(/[^\dA-Z]/g, '');
  if (!/^[\dA-Z]{12}\d{2}$/.test(chars) || allEqual(chars)) return false;
  const n = [...chars].map((c) => c.charCodeAt(0) - 48);
  const weights = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  return (
    checkDigit(n.slice(0, 12), weights.slice(1)) === n[12] && checkDigit(n.slice(0, 13), weights) === n[13]
  );
}

const DETECTORS: Record<PiiKind, { pattern: RegExp; valid?: (text: string) => boolean }> = {
  email: { pattern: /[\p{L}\d._%+-]{1,64}@(?:[\p{L}\d-]{1,63}\.){1,8}\p{L}{2,24}/gu },
  cpf: { pattern: /(?<!\d)\d{3}[.\s]?\d{3}[.\s]?\d{3}[-\s]?\d{2}(?!\d)/g, valid: isCpf },
  cnpj: {
    pattern: /(?<![\dA-Za-z])[\dA-Z]{2}\.?[\dA-Z]{3}\.?[\dA-Z]{3}\/?[\dA-Z]{4}-?\d{2}(?![\dA-Za-z])/g,
    valid: isCnpj,
  },
  // Without +55 or parentheses, a landline needs the hyphen, or any 10-digit order number would match.
  phone_br: {
    pattern:
      /(?<!\d)(?:(?:\+?55[\s-]?)?(?:\(0?[1-9]{2}\)|0?[1-9]{2})[\s-]?9\d{4}[\s-]?\d{4}|(?:\+55[\s-]?\(?[1-9]{2}\)?|\(0?[1-9]{2}\))[\s-]?[2-5]\d{3}[\s-]?\d{4}|[1-9]{2}\s[2-5]\d{3}-\d{4})(?!\d)/g,
  },
  cep: { pattern: /(?<!\d)\d{5}-\d{3}(?!\d)|(?<=\bCEP\D{0,3})\d{8}(?!\d)/gi },
};

export function detectPii(text: string, kinds: readonly PiiKind[]): PiiMatch[] {
  return kinds
    .flatMap((kind) => {
      const { pattern, valid } = DETECTORS[kind];
      return [...text.matchAll(pattern)]
        .filter(([match]) => !valid || valid(match))
        .map((m) => ({ kind, start: m.index, end: m.index + m[0].length }));
    })
    .sort((a, b) => a.start - b.start);
}
