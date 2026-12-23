import { publishEvent, subscribeToEvent } from "../events";
import { hintRecordReaders } from "../ws/record-hints";

// The sign-in security of a workspace on the user socket. Hints name the
// workspace, a record type and an id only: never a domain, a token, a client
// id or a secret. The idle lock reaches every member (each tab arms its own
// timer from it); domains and OAuth apps reach the people who manage them.

export const SECURITY_CHANGED_EVENT = "workspace.security_changed" as const;
export const DOMAIN_CHANGED_EVENT = "workspace.domain_changed" as const;
export const OAUTH_APP_CHANGED_EVENT = "oauth_app.changed" as const;

export async function announceSecurityChanged(workspaceId: string) {
  await publishEvent("workspace.security_changed", { workspaceId });
}

export async function announceDomainChanged(
  workspaceId: string,
  domainId: string,
) {
  await publishEvent("workspace.domain_changed", { workspaceId, domainId });
}

export async function announceOAuthAppChanged(
  workspaceId: string,
  appId: string,
) {
  await publishEvent("oauth_app.changed", { workspaceId, appId });
}

const str = (value: unknown) =>
  typeof value === "string" && value ? value : null;

const MANAGERS = { workspace: ["manage_settings"] } as const;

subscribeToEvent<Record<string, unknown>>(
  SECURITY_CHANGED_EVENT,
  async (data) => {
    const workspaceId = str(data?.workspaceId);
    if (!workspaceId) return;
    await hintRecordReaders(
      { workspaceId, type: "WORKSPACE_SECURITY_UPDATED" },
      {},
    );
  },
);

subscribeToEvent<Record<string, unknown>>(
  DOMAIN_CHANGED_EVENT,
  async (data) => {
    const workspaceId = str(data?.workspaceId);
    if (!workspaceId) return;
    await hintRecordReaders(
      {
        workspaceId,
        type: "WORKSPACE_DOMAINS_UPDATED",
        recordType: "workspace_domain",
        recordId: str(data.domainId),
      },
      MANAGERS,
    );
  },
);

subscribeToEvent<Record<string, unknown>>(
  OAUTH_APP_CHANGED_EVENT,
  async (data) => {
    const workspaceId = str(data?.workspaceId);
    if (!workspaceId) return;
    await hintRecordReaders(
      {
        workspaceId,
        type: "OAUTH_APPS_UPDATED",
        recordType: "oauth_app",
        recordId: str(data.appId),
      },
      MANAGERS,
    );
  },
);
