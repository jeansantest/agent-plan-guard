import type { Policy, Role } from './types.ts';

// hasOwn matters: the role comes from a model, and "constructor" must not pass as a known role.
export const roleOf = (policy: Policy, role: string): Role | undefined =>
  Object.hasOwn(policy.roles, role) ? policy.roles[role] : undefined;

/** Unknown roles count as having web access, so a typo never turns the PII checks off. */
export function hasWeb(policy: Policy, role: string): boolean {
  const known = roleOf(policy, role);
  return known ? known.web === true : true;
}
