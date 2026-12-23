import { client } from "@margaya/libs";
import { HttpError } from "@/lib/http-error";

// Workspace sign-in security: the idle lock, proven email domains and
// OAuth apps (apps/api/src/workspace-security).

async function ensureOk(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

const ws = client.workspace[":workspaceId"];

export async function getWorkspaceSecurity(workspaceId: string) {
  const response = await ws.security.$get({ param: { workspaceId } });
  await ensureOk(response);
  return response.json();
}

export async function updateWorkspaceSecurity(
  workspaceId: string,
  idleLockMinutes: number | null,
) {
  const response = await ws.security.$patch({
    param: { workspaceId },
    json: { idleLockMinutes },
  });
  await ensureOk(response);
  return response.json();
}

export async function getWorkspaceDomains(workspaceId: string) {
  const response = await ws.domains.$get({ param: { workspaceId } });
  await ensureOk(response);
  return (await response.json()).domains;
}

export async function addWorkspaceDomain(workspaceId: string, domain: string) {
  const response = await ws.domains.$post({
    param: { workspaceId },
    json: { domain },
  });
  await ensureOk(response);
  return response.json();
}

export async function verifyWorkspaceDomain(
  workspaceId: string,
  domainId: string,
) {
  const response = await ws.domains[":domainId"].verify.$post({
    param: { workspaceId, domainId },
  });
  await ensureOk(response);
  return response.json();
}

export async function updateWorkspaceDomain(
  workspaceId: string,
  domainId: string,
  json: { autoJoin?: boolean; joinRole?: "member" | "viewer" },
) {
  const response = await ws.domains[":domainId"].$patch({
    param: { workspaceId, domainId },
    json,
  });
  await ensureOk(response);
  return response.json();
}

export async function removeWorkspaceDomain(
  workspaceId: string,
  domainId: string,
) {
  const response = await ws.domains[":domainId"].$delete({
    param: { workspaceId, domainId },
  });
  await ensureOk(response);
  return response.json();
}

export async function getOAuthApps(workspaceId: string) {
  const response = await ws["oauth-apps"].$get({ param: { workspaceId } });
  await ensureOk(response);
  return (await response.json()).apps;
}

export async function createOAuthApp(
  workspaceId: string,
  json: { name: string; redirectUris: string[]; allowWrite: boolean },
) {
  const response = await ws["oauth-apps"].$post({
    param: { workspaceId },
    json,
  });
  await ensureOk(response);
  return response.json();
}

export async function updateOAuthApp(
  workspaceId: string,
  appId: string,
  json: {
    name?: string;
    redirectUris?: string[];
    allowWrite?: boolean;
    enabled?: boolean;
  },
) {
  const response = await ws["oauth-apps"][":appId"].$patch({
    param: { workspaceId, appId },
    json,
  });
  await ensureOk(response);
  return response.json();
}

export async function rotateOAuthAppSecret(workspaceId: string, appId: string) {
  const response = await ws["oauth-apps"][":appId"]["rotate-secret"].$post({
    param: { workspaceId, appId },
  });
  await ensureOk(response);
  return response.json();
}

export async function deleteOAuthApp(workspaceId: string, appId: string) {
  const response = await ws["oauth-apps"][":appId"].$delete({
    param: { workspaceId, appId },
  });
  await ensureOk(response);
  return response.json();
}

export type WorkspaceSecurity = Awaited<
  ReturnType<typeof getWorkspaceSecurity>
>;
export type WorkspaceDomain = Awaited<
  ReturnType<typeof getWorkspaceDomains>
>[number];
export type OAuthApp = Awaited<ReturnType<typeof getOAuthApps>>[number];
