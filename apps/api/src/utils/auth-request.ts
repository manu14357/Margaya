import { eq, lt } from "drizzle-orm";
import { auth } from "../auth";
import db from "../database";
import { verificationTable, workspaceTable } from "../database/schema";
import { memberMay } from "./role-ceiling";

// What Better Auth leaves to the caller: it looks for an existing role,
// invitation or workspace and then writes, so two requests at the same moment
// both write. Each of these makes a thing that must be one of its kind, and
// holds a short lease on it while it runs. Only someone who may make the thing
// takes one, so nobody else writes here or gets in their way.

const LEASE_MS = 30_000;

type UniqueWrite = {
  /** What must be one of its kind, from the request's body. */
  subject: (body: Record<string, unknown>) => unknown;
  /** Better Auth's code for "there is one already". */
  code: string;
  message: string;
  /** What the workspace role must grant; none for a new workspace. */
  right?: Record<string, string[]>;
};

const UNIQUE_WRITES: Record<string, UniqueWrite> = {
  "/api/auth/organization/create-role": {
    subject: (body) => body.role,
    code: "ROLE_NAME_IS_ALREADY_TAKEN",
    message: "This workspace already has a role with this name.",
    right: { ac: ["create"] },
  },
  "/api/auth/organization/invite-member": {
    subject: (body) => body.email,
    code: "USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION",
    message:
      "This person already has an open invitation. Send it again or cancel it first.",
    right: { invitation: ["create"] },
  },
  "/api/auth/organization/create": {
    subject: (body) => body.slug,
    code: "ORGANIZATION_ALREADY_EXISTS",
    message: "A workspace with this short name already exists.",
  },
};

const OAUTH_START_PATHS = new Set([
  "/api/auth/sign-in/oauth2",
  "/api/auth/oauth2/link",
]);

function answer(status: number, code: string, message: string) {
  return Response.json({ code, message }, { status });
}

async function readBody(source: Request | Response) {
  const body: unknown = await source
    .clone()
    .json()
    .catch(() => null);
  return body && typeof body === "object"
    ? (body as Record<string, unknown>)
    : {};
}

/** Takes the lease, or answers false while another request holds it. */
async function takeLease(id: string): Promise<boolean> {
  const now = new Date();
  const lease = {
    value: "lease",
    expiresAt: new Date(now.getTime() + LEASE_MS),
    updatedAt: now,
  };
  const rows = await db
    .insert(verificationTable)
    .values({ id, identifier: id, createdAt: now, ...lease })
    .onConflictDoUpdate({
      target: verificationTable.id,
      set: lease,
      // Left behind by a server that stopped.
      setWhere: lt(verificationTable.expiresAt, now),
    })
    .returning({ id: verificationTable.id });
  return rows.length > 0;
}

/**
 * Whose lease it is: the workspace, for someone whose role there makes such
 * things, or the person for a new workspace. Null for everyone else, whom
 * Better Auth refuses.
 */
async function leaseOwner(
  request: Request,
  rule: UniqueWrite,
  organizationId: unknown,
): Promise<string | null> {
  const signedIn = await auth.api
    .getSession({
      headers: request.headers,
      query: { disableRefresh: true },
    })
    .catch(() => null);
  if (!signedIn) return null;
  const userId = signedIn.user.id;
  if (!rule.right) return userId;
  const { activeOrganizationId } = signedIn.session as {
    activeOrganizationId?: string | null;
  };
  const workspaceId = organizationId ?? activeOrganizationId ?? null;
  return typeof workspaceId === "string" &&
    (await memberMay(userId, workspaceId, rule.right))
    ? workspaceId
    : null;
}

async function slugTaken(slug: string) {
  const [row] = await db
    .select({ id: workspaceTable.id })
    .from(workspaceTable)
    .where(eq(workspaceTable.slug, slug))
    .limit(1);
  return Boolean(row);
}

async function writeOnce(
  request: Request,
  path: string,
  rule: UniqueWrite,
): Promise<Response> {
  const body = await readBody(request);
  const subject = rule.subject(body);
  if (typeof subject !== "string" || subject.length > 320) {
    return auth.handler(request);
  }
  const owner = await leaseOwner(request, rule, body.organizationId);
  if (!owner) return auth.handler(request);
  const id = `once:${path}:${owner}:${subject.trim().toLowerCase()}`;
  if (!(await takeLease(id))) {
    return answer(409, rule.code, rule.message);
  }
  try {
    const response = await auth.handler(request);
    // Two people who want one short name at once: the database refuses the
    // second, which is a crash to Better Auth.
    return response.status >= 500 && !rule.right && (await slugTaken(subject))
      ? answer(409, rule.code, rule.message)
      : response;
  } finally {
    await db
      .delete(verificationTable)
      .where(eq(verificationTable.id, id))
      .catch((error) => console.error("Failed to release a lease", error));
  }
}

/**
 * The custom provider's address is read when someone starts to sign in. One
 * that doesn't answer is a crash with an empty body to Better Auth, one that
 * answers something else a word about configuration.
 */
async function startOAuth(request: Request): Promise<Response> {
  const response = await auth.handler(request);
  if (response.ok) return response;
  const { code } = await readBody(response);
  if (response.status < 500 && code !== "INVALID_OAUTH_CONFIGURATION") {
    return response;
  }
  return answer(
    502,
    "SIGN_IN_PROVIDER_UNAVAILABLE",
    "The sign-in provider can't be reached or isn't set up correctly. Try again later, or ask the person who runs this server.",
  );
}

/** Hands a request to Better Auth, with the gaps above filled. */
export async function handleAuthRequest(request: Request): Promise<Response> {
  if (request.method === "POST") {
    const path = new URL(request.url).pathname.replace(/\/$/, "");
    const rule = UNIQUE_WRITES[path];
    if (rule) return writeOnce(request, path, rule);
    if (OAUTH_START_PATHS.has(path)) return startOAuth(request);
  }
  return auth.handler(request);
}
