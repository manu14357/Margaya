import { decodeScope, encodeScope } from "../api-key/scope";

// What a connection may do. Two scopes, mapped onto the API key scope
// mechanism (api-key/scope.ts) so there is one set of rules: `margaya:read`
// is a read-only key, `margaya:write` a full one. Either way the person's
// role and restricted projects still decide what is reachable.

export const MCP_SCOPE_READ = "margaya:read";
export const MCP_SCOPE_WRITE = "margaya:write";
export const MCP_SCOPES = [MCP_SCOPE_READ, MCP_SCOPE_WRITE] as const;

/** The scope a challenge asks for when a read-only token tried to write. */
export const MCP_WRITE_SCOPE_STRING = `${MCP_SCOPE_READ} ${MCP_SCOPE_WRITE}`;

/** The stored and returned form: write always includes read. */
export function scopeString(write: boolean): string {
  return write ? MCP_WRITE_SCOPE_STRING : MCP_SCOPE_READ;
}

/** Whether a scope string (stored or requested) includes write. */
export function scopeAllowsWrite(scope: string | null | undefined): boolean {
  return Boolean(scope?.split(/\s+/).includes(MCP_SCOPE_WRITE));
}

/** The permission statements of a read-only connection, as for a read-only key. */
export const MCP_READ_ONLY_PERMISSIONS = decodeScope(
  encodeScope({ access: "read" }),
).permissions;
