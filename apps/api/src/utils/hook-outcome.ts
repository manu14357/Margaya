/**
 * What Better Auth leaves on an after hook's context: the endpoint's answer and
 * the headers it set. The hook middleware's own type has them, but helpers that
 * take the plain endpoint context lost them from its type in 1.6.35; they are
 * still set at runtime.
 */
export type HookOutcome = {
  returned?: unknown;
  responseHeaders?: Headers;
};

export function hookOutcome(ctx: { context: object }): HookOutcome {
  return ctx.context as HookOutcome;
}
