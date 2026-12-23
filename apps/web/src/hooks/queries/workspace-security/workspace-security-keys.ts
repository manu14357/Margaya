// One prefix per workspace, so a realtime hint or a mutation can refresh
// the whole feature or just one part of it.
export const workspaceSecurityKeys = {
  all: (workspaceId: string) => ["workspace-security", workspaceId] as const,
  settings: (workspaceId: string) =>
    ["workspace-security", workspaceId, "settings"] as const,
  domains: (workspaceId: string) =>
    ["workspace-security", workspaceId, "domains"] as const,
  oauthApps: (workspaceId: string) =>
    ["workspace-security", workspaceId, "oauth-apps"] as const,
};
