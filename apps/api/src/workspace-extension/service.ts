import { randomBytes } from "node:crypto";
import { statement } from "@margaya/permissions";
import { and, asc, count, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { recordAudit } from "../audit-log/record";
import db from "../database";
import { workspaceExtensionTable } from "../database/schema";
import { publishEvent } from "../events";
import { publicApiUrl, publicWebUrl } from "../utils/desktop-config";
import { openSecret, sealSecret } from "../utils/secret-box";
import { type ExtensionPlacement, MAX_EXTENSIONS } from "./schema";
import { signExtensionToken } from "./token";

// Extensions: a workspace's own small apps, added as a project tab or a task
// button. Margaya never fetches the page: the person's browser opens it in a
// sandboxed frame and Margaya posts it a signed context token (token.ts).
// The URL is checked so a frame can never be this Margaya itself, and a
// secret is sealed at rest and shown once.

export const EXTENSION_SECRET_PURPOSE = "extension-secret";
export const EXTENSION_NOT_FOUND = "Extension not found";
export const EXTENSION_LIMIT = `A workspace can have at most ${MAX_EXTENSIONS} extensions`;

type Row = typeof workspaceExtensionTable.$inferSelect;

export function toExtensionResponse(row: Row) {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    placement: row.placement,
    permission: row.permission,
    enabled: row.enabled,
    secretLast4: row.secretLast4,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function ownOrigins(): Set<string> {
  const origins = new Set<string>();
  const configured = [
    publicWebUrl(),
    publicApiUrl(),
    ...(process.env.CORS_ORIGINS ?? "").split(","),
  ];
  for (const raw of configured) {
    try {
      origins.add(new URL(raw.trim()).origin);
    } catch {
      // Not a URL.
    }
  }
  return origins;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The URL as stored, or a 400: https (http only on this computer), no user
 * name or password, and never this Margaya's own web or API origin, so a
 * frame can't load the app inside itself with its own rights.
 */
export function checkExtensionUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new HTTPException(400, { message: "Enter a full web address" });
  }
  const secure =
    url.protocol === "https:" ||
    (url.protocol === "http:" && LOOPBACK.has(url.hostname));
  if (!secure) {
    throw new HTTPException(400, {
      message: "Use an https address (http only for localhost)",
    });
  }
  if (url.username || url.password) {
    throw new HTTPException(400, {
      message: "Leave the user name and password out of the address",
    });
  }
  if (ownOrigins().has(url.origin)) {
    throw new HTTPException(400, {
      message: "An extension can't open this Margaya itself",
    });
  }
  return url.href;
}

/** A known resource:action, or a 400. */
export function checkExtensionPermission(
  permission: string | null | undefined,
): string | null {
  if (!permission) return null;
  const [resource, action] = permission.split(":");
  const actions = (statement as Record<string, readonly string[]>)[
    resource ?? ""
  ];
  if (!actions?.includes(action ?? "")) {
    throw new HTTPException(400, { message: "Unknown permission" });
  }
  return permission;
}

function newSecret() {
  const secret = `mgyx_${randomBytes(32).toString("base64url")}`;
  return {
    secret,
    columns: {
      secretCiphertext: sealSecret(EXTENSION_SECRET_PURPOSE, secret),
      secretLast4: secret.slice(-4),
    },
  };
}

async function row(workspaceId: string, extensionId: string) {
  const [found] = await db
    .select()
    .from(workspaceExtensionTable)
    .where(
      and(
        eq(workspaceExtensionTable.id, extensionId),
        eq(workspaceExtensionTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!found) throw new HTTPException(404, { message: EXTENSION_NOT_FOUND });
  return found;
}

const originOf = (url: string) => new URL(url).origin;

async function announce(
  event: "created" | "updated" | "deleted" | "secret_rotated",
  extension: Row,
  userId: string,
  metadata: Record<string, unknown> = {},
) {
  await publishEvent(`extension.${event}`, {
    workspaceId: extension.workspaceId,
    extensionId: extension.id,
    userId,
  });
  await recordAudit({
    workspaceId: extension.workspaceId,
    action: `extension.${event}`,
    target: { type: "extension", id: extension.id, label: extension.name },
    // The origin only: a full address may carry a key in its query.
    metadata: {
      placement: extension.placement,
      origin: originOf(extension.url),
      ...metadata,
    },
  });
}

export async function listExtensions(workspaceId: string) {
  const rows = await db
    .select()
    .from(workspaceExtensionTable)
    .where(eq(workspaceExtensionTable.workspaceId, workspaceId))
    .orderBy(asc(workspaceExtensionTable.createdAt));
  return rows.map(toExtensionResponse);
}

export async function createExtension(input: {
  workspaceId: string;
  userId: string;
  name: string;
  url: string;
  placement: ExtensionPlacement;
  permission?: string | null;
}) {
  const url = checkExtensionUrl(input.url);
  const permission = checkExtensionPermission(input.permission);
  const [total] = await db
    .select({ value: count() })
    .from(workspaceExtensionTable)
    .where(eq(workspaceExtensionTable.workspaceId, input.workspaceId));
  if ((total?.value ?? 0) >= MAX_EXTENSIONS) {
    throw new HTTPException(422, { message: EXTENSION_LIMIT });
  }
  const { secret, columns } = newSecret();
  const [created] = await db
    .insert(workspaceExtensionTable)
    .values({
      workspaceId: input.workspaceId,
      name: input.name.trim(),
      url,
      placement: input.placement,
      permission,
      ...columns,
      createdBy: input.userId,
      updatedBy: input.userId,
    })
    .returning();
  if (!created) throw new Error("extension insert returned nothing");
  await announce("created", created, input.userId);
  return { extension: toExtensionResponse(created), secret };
}

export async function updateExtension(input: {
  workspaceId: string;
  extensionId: string;
  userId: string;
  patch: {
    name?: string;
    url?: string;
    placement?: ExtensionPlacement;
    permission?: string | null;
    enabled?: boolean;
  };
}) {
  const before = await row(input.workspaceId, input.extensionId);
  const { patch } = input;
  const values: Partial<typeof workspaceExtensionTable.$inferInsert> = {
    updatedBy: input.userId,
  };
  if (patch.name !== undefined) values.name = patch.name.trim();
  if (patch.url !== undefined) values.url = checkExtensionUrl(patch.url);
  if (patch.placement !== undefined) values.placement = patch.placement;
  if (patch.permission !== undefined) {
    values.permission = checkExtensionPermission(patch.permission);
  }
  if (patch.enabled !== undefined) values.enabled = patch.enabled;
  const [updated] = await db
    .update(workspaceExtensionTable)
    .set(values)
    .where(eq(workspaceExtensionTable.id, before.id))
    .returning();
  if (!updated) throw new HTTPException(404, { message: EXTENSION_NOT_FOUND });
  const changed = (
    ["name", "url", "placement", "permission", "enabled"] as const
  ).filter((key) => before[key] !== updated[key]);
  if (changed.length > 0) {
    await announce("updated", updated, input.userId, { changed });
  }
  return toExtensionResponse(updated);
}

export async function rotateExtensionSecret(input: {
  workspaceId: string;
  extensionId: string;
  userId: string;
}) {
  const before = await row(input.workspaceId, input.extensionId);
  const { secret, columns } = newSecret();
  const [updated] = await db
    .update(workspaceExtensionTable)
    .set({ ...columns, updatedBy: input.userId })
    .where(eq(workspaceExtensionTable.id, before.id))
    .returning();
  if (!updated) throw new HTTPException(404, { message: EXTENSION_NOT_FOUND });
  await announce("secret_rotated", updated, input.userId);
  return { extension: toExtensionResponse(updated), secret };
}

export async function deleteExtension(input: {
  workspaceId: string;
  extensionId: string;
  userId: string;
}) {
  const before = await row(input.workspaceId, input.extensionId);
  await db
    .delete(workspaceExtensionTable)
    .where(eq(workspaceExtensionTable.id, before.id));
  await announce("deleted", before, input.userId);
  return { id: before.id, deleted: true as const };
}

type May = (permission: Record<string, string[]>) => Promise<boolean>;

async function mayUse(extension: Row, may: May) {
  if (!extension.permission) return true;
  const [resource, action] = extension.permission.split(":");
  if (!resource || !action) return false;
  return may({ [resource]: [action] });
}

/** The enabled extensions of a placement this person may see. */
export async function availableExtensions(
  workspaceId: string,
  placement: ExtensionPlacement,
  may: May,
) {
  const rows = await db
    .select()
    .from(workspaceExtensionTable)
    .where(
      and(
        eq(workspaceExtensionTable.workspaceId, workspaceId),
        eq(workspaceExtensionTable.placement, placement),
        eq(workspaceExtensionTable.enabled, true),
      ),
    )
    .orderBy(asc(workspaceExtensionTable.createdAt));
  const visible: typeof rows = [];
  for (const extension of rows) {
    if (await mayUse(extension, may)) visible.push(extension);
  }
  return visible.map((extension) => ({
    id: extension.id,
    name: extension.name,
    url: extension.url,
    placement: extension.placement,
  }));
}

/**
 * The frame's address and a fresh context token. The caller has already
 * checked the project or task (404 when hidden). A turned-off extension, or
 * one this person may not see, answers 404 too: it does not exist for them.
 */
export async function launchExtension(input: {
  workspaceId: string;
  extensionId: string;
  userId: string;
  projectId: string | null;
  taskId: string | null;
  may: May;
}) {
  const extension = await row(input.workspaceId, input.extensionId);
  if (!extension.enabled || !(await mayUse(extension, input.may))) {
    throw new HTTPException(404, { message: EXTENSION_NOT_FOUND });
  }
  const secret = openSecret(
    EXTENSION_SECRET_PURPOSE,
    extension.secretCiphertext,
  );
  const { token, claims } = signExtensionToken(
    {
      iss: publicApiUrl(),
      aud: `margaya-extension:${extension.id}`,
      sub: input.userId,
      workspace_id: input.workspaceId,
      project_id: input.projectId,
      task_id: input.taskId,
      placement: extension.placement,
    },
    secret,
  );
  return {
    url: extension.url,
    origin: originOf(extension.url),
    token,
    expiresAt: new Date(claims.exp * 1000),
  };
}

/**
 * The placement of an extension this person may open now; 404 when it is
 * missing, off or not for them, before anything else is checked.
 */
export async function launchablePlacement(
  workspaceId: string,
  extensionId: string,
  may: May,
): Promise<ExtensionPlacement> {
  const extension = await row(workspaceId, extensionId);
  if (!extension.enabled || !(await mayUse(extension, may))) {
    throw new HTTPException(404, { message: EXTENSION_NOT_FOUND });
  }
  return extension.placement;
}
