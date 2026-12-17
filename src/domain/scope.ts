/**
 * Scopes are slash paths (`engineering/api`, `sales`). A caller is granted a list of
 * scope roots; it can read and write a scope when one of its roots is that scope or
 * an ancestor of it. `*` grants everything.
 */
const SCOPE_RE = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)*$/;

export class ScopeError extends Error {}

export function assertScope(scope: string): string {
  if (!SCOPE_RE.test(scope)) throw new ScopeError(`invalid scope "${scope}": use lowercase slash paths like team/project`);
  return scope;
}

export function isWithin(scope: string, root: string): boolean {
  return root === '*' || scope === root || scope.startsWith(`${root}/`);
}

export function canAccess(scope: string, grants: readonly string[]): boolean {
  return grants.some((root) => isWithin(scope, root));
}

export function assertAccess(scope: string, grants: readonly string[]): string {
  assertScope(scope);
  if (!canAccess(scope, grants)) throw new ScopeError(`no access to scope "${scope}"`);
  return scope;
}
