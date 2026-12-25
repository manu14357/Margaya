// Accounts, the workspace and who may do what in it.

import { DOMAIN, PASSWORD, PEOPLE, WORKSPACE } from "../company.mjs";
import { ApiError, rowsOf, Session } from "./client.mjs";

const BUILT_IN_ROLES = new Set(["owner", "admin", "member", "viewer", "guest"]);

/** Signs a demo person in, making the account the first time if `mayMake`. */
export async function signIn(target, person, mayMake = true) {
  const session = new Session(target, person);
  const credentials = { email: person.email, password: PASSWORD };
  const known = await session.raw("POST", "/auth/sign-in/email", credentials);
  if (known.ok) {
    session.id = JSON.parse(known.text).user.id;
    return session;
  }
  if (known.status !== 401) {
    throw new ApiError("POST", "/auth/sign-in/email", known.status, known.text);
  }
  if (!mayMake) {
    throw new Error(
      `${person.email} cannot sign in here. Run "pnpm db:seed" first.`,
    );
  }
  const made = await session.raw("POST", "/auth/sign-up/email", {
    ...credentials,
    name: person.name,
  });
  if (made.status === 422) {
    throw new Error(
      `${person.email} exists on this server with another password, so the demo cannot use it. Delete that account, or use another server.`,
    );
  }
  if (!made.ok) {
    throw new ApiError("POST", "/auth/sign-up/email", made.status, made.text);
  }
  session.id = JSON.parse(made.text).user.id;
  // The demo talks to nobody: no notification emails for these accounts.
  await session.raw("PUT", "/notification-preferences", {
    emailEnabled: false,
    digestFrequency: "off",
  });
  return session;
}

/** Written on the workspace when it is made: only a marked one is ours. */
const MARK = "margaya-demo-seed";

function isMarked(workspace) {
  let { metadata } = workspace;
  if (typeof metadata === "string") {
    try {
      metadata = JSON.parse(metadata);
    } catch {
      return false;
    }
  }
  return metadata?.madeBy === MARK;
}

/**
 * The workspace an earlier run made, or null. A workspace that merely has
 * the same name is not ours: this command neither fills nor retires it.
 */
export async function findWorkspace(owner, knownId) {
  const list = await owner.get("/auth/organization/list");
  for (const workspace of list) {
    if (workspace.name !== WORKSPACE.name) continue;
    if (!isMarked(workspace) && workspace.id !== knownId) continue;
    const deletion = await owner.get(`/workspace/${workspace.id}/deletion`);
    if (!deletion.pending) return workspace;
  }
  return null;
}

export async function createWorkspace(owner) {
  let slug = WORKSPACE.slug;
  for (let attempt = 0; ; attempt += 1) {
    const answer = await owner.raw("POST", "/auth/organization/create", {
      name: WORKSPACE.name,
      slug,
      metadata: { madeBy: MARK },
    });
    if (answer.ok) return JSON.parse(answer.text);
    if (attempt >= 4 || !/slug|exists/i.test(answer.text)) {
      throw new ApiError(
        "POST",
        "/auth/organization/create",
        answer.status,
        answer.text,
      );
    }
    slug = `${WORKSPACE.slug}-${Math.random().toString(36).slice(2, 7)}`;
  }
}

/**
 * Retires the demo workspace: renamed, the demo people taken out, and
 * scheduled for deletion, which is what its owner could do in Settings. The
 * server deletes it when the waiting time is over. Refuses a workspace that
 * is not the demo's own.
 */
export async function retireWorkspace(owner, workspace, knownId) {
  if (
    workspace.name !== WORKSPACE.name ||
    (!isMarked(workspace) && workspace.id !== knownId)
  ) {
    throw new Error("Refused: that is not the demo workspace");
  }
  const members = await listMembers(owner, workspace.id);
  if (!members.some((m) => m.userId === owner.id && m.role === "owner")) {
    throw new Error("Refused: the demo owner does not own that workspace");
  }
  for (const member of members) {
    if (member.userId === owner.id) continue;
    if (!member.user?.email?.endsWith(`@${DOMAIN}`)) continue;
    await owner.raw("POST", "/auth/organization/remove-member", {
      memberIdOrEmail: member.id,
      organizationId: workspace.id,
    });
  }
  await owner.call("POST", "/auth/organization/update", {
    organizationId: workspace.id,
    data: { name: `${WORKSPACE.name} (old demo)` },
  });
  return owner.call("POST", `/workspace/${workspace.id}/deletion`);
}

async function listMembers(owner, workspaceId) {
  return rowsOf(
    await owner.get("/auth/organization/list-members", {
      organizationId: workspaceId,
      limit: 1000,
    }),
    "members",
  );
}

async function roleTemplates() {
  const sources = [
    "../../../packages/permissions/dist/index.js",
    "../../../packages/permissions/src/index.ts",
  ];
  let last;
  for (const source of sources) {
    try {
      return (await import(new URL(source, import.meta.url).href))
        .roleTemplates;
    } catch (error) {
      last = error;
    }
  }
  throw new Error(
    `The role templates could not be read (${last.message}). Run "pnpm install" first.`,
  );
}

/** The custom roles the demo people hold, from the built-in templates. */
export async function ensureRoles(owner, workspaceId) {
  const wanted = new Set(
    Object.values(PEOPLE)
      .map((person) => person.role)
      .filter((role) => !BUILT_IN_ROLES.has(role)),
  );
  const existing = rowsOf(
    await owner.get("/auth/organization/list-roles", {
      organizationId: workspaceId,
    }),
  ).map((row) => row.role);
  for (const template of await roleTemplates()) {
    if (!wanted.has(template.roleName) || existing.includes(template.roleName))
      continue;
    await owner.call("POST", "/auth/organization/create-role", {
      organizationId: workspaceId,
      role: template.roleName,
      permission: template.permissions,
    });
  }
}

export async function ensureMembers(owner, people, workspaceId) {
  const members = await listMembers(owner, workspaceId);
  const pending = rowsOf(
    await owner.get("/auth/organization/list-invitations", {
      organizationId: workspaceId,
    }),
  ).filter(
    (row) =>
      row.status === "pending" &&
      new Date(row.expiresAt).getTime() > Date.now(),
  );
  for (const session of Object.values(people)) {
    if (session === owner) continue;
    if (members.some((member) => member.userId === session.id)) continue;
    const { email, role } = session.person;
    const invitation =
      pending.find((row) => row.email.toLowerCase() === email) ??
      (await owner.call("POST", "/auth/organization/invite-member", {
        email,
        role,
        organizationId: workspaceId,
      }));
    await session.call("POST", "/auth/organization/accept-invitation", {
      invitationId: invitation.id,
    });
  }
}
