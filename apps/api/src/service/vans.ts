import { and, asc, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { serviceVanTable, siteTable, userTable } from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { loadBins } from "../inventory/catalog";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { memberIdsWith } from "../utils/member-ids-with";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { requireServiceApp } from "./platform";
import { SERVICE_SETTINGS_EVENT } from "./types";

// The stock each technician carries: a site, and a bin on it. With "issue
// parts when the job is finished" on, a job's parts leave the van of the
// person who finishes it. Mounted at /service. Paths: /{workspaceId}/vans….

const TAGS = ["Service"];

type Variables = BaseVariables & { workspaceId: string };

export type Van = { userId: string; siteId: string; binId: string | null };

/** The van of a person, or null when they have none. */
export async function vanOf(
  executor: Executor,
  workspaceId: string,
  userId: string,
): Promise<Van | null> {
  const [van] = await executor
    .select({
      userId: serviceVanTable.userId,
      siteId: serviceVanTable.siteId,
      binId: serviceVanTable.binId,
    })
    .from(serviceVanTable)
    .where(
      and(
        eq(serviceVanTable.workspaceId, workspaceId),
        eq(serviceVanTable.userId, userId),
      ),
    )
    .limit(1);
  return van ?? null;
}

const vanSchema = z
  .object({
    user: z.object({ id: z.string(), name: z.string() }),
    site: z.object({ id: z.string(), name: z.string() }),
    bin: z.object({ id: z.string(), name: z.string() }).nullable(),
  })
  .openapi("ServiceVan");
const vanListSchema = z
  .object({ vans: z.array(vanSchema) })
  .openapi("ServiceVanList");

const param = z.object({ workspaceId: z.string() });
const userParam = param.extend({ userId: z.string() });
const vanBody = z
  .object({
    siteId: z.string().min(1).max(64),
    binId: z.string().min(1).max(64).nullable().optional().openapi({
      description: "A location on that site; the site's usual one when null.",
    }),
  })
  .openapi("SaveServiceVanRequest");

const listRoute = createRoute({
  method: "get",
  operationId: "listServiceVans",
  path: "/{workspaceId}/vans",
  tags: TAGS,
  summary: "List technicians' vans",
  description:
    "Where each technician's parts come from when a job is finished. Needs service_job:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ service_job: ["read"] }),
    requireServiceApp(),
  ],
  request: { params: param },
  responses: {
    200: jsonResponse("The vans", vanListSchema),
    403: errorResponse("Missing service_job:read, or the Service app is off"),
  },
});

const saveRoute = createRoute({
  method: "put",
  operationId: "saveServiceVan",
  path: "/{workspaceId}/vans/{userId}",
  tags: TAGS,
  summary: "Give a technician a van",
  description:
    "Sets the site and location a person's parts come from. Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
    requireServiceApp(),
  ],
  request: {
    params: userParam,
    body: {
      required: true,
      content: { "application/json": { schema: vanBody } },
    },
  },
  responses: {
    200: jsonResponse("The vans", vanListSchema),
    400: errorResponse("Unknown site or location, or not a member"),
    403: errorResponse(
      "Missing workspace:manage_settings, or the Service app is off",
    ),
  },
});

const removeRoute = createRoute({
  method: "delete",
  operationId: "removeServiceVan",
  path: "/{workspaceId}/vans/{userId}",
  tags: TAGS,
  summary: "Take a technician's van away",
  description: "Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
    requireServiceApp(),
  ],
  request: { params: userParam },
  responses: {
    200: jsonResponse("The vans", vanListSchema),
    403: errorResponse(
      "Missing workspace:manage_settings, or the Service app is off",
    ),
  },
});

async function listVans(workspaceId: string) {
  const rows = await db
    .select({
      userId: serviceVanTable.userId,
      userName: userTable.name,
      siteId: serviceVanTable.siteId,
      siteName: siteTable.name,
      binId: serviceVanTable.binId,
    })
    .from(serviceVanTable)
    .innerJoin(userTable, eq(userTable.id, serviceVanTable.userId))
    .innerJoin(siteTable, eq(siteTable.id, serviceVanTable.siteId))
    .where(eq(serviceVanTable.workspaceId, workspaceId))
    .orderBy(asc(userTable.name));
  const bins = await loadBins(
    db,
    workspaceId,
    rows.flatMap((row) => row.binId ?? []),
  );
  return {
    vans: rows.map((row) => {
      const bin = row.binId ? bins.get(row.binId) : undefined;
      return {
        user: { id: row.userId, name: row.userName },
        site: { id: row.siteId, name: row.siteName },
        bin: bin ? { id: bin.id, name: bin.name } : null,
      };
    }),
  };
}

const announce = (workspaceId: string, userId: string) =>
  publishEvent(SERVICE_SETTINGS_EVENT, {
    workspaceId,
    userId,
    changed: ["vans"],
  });

const serviceVans = apiRouter<Variables>()
  .openapi(listRoute, async (c) =>
    c.json(await listVans(c.get("workspaceId")), 200),
  )
  .openapi(saveRoute, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { userId } = c.req.valid("param");
    const { siteId, binId } = c.req.valid("json");
    const members = await memberIdsWith(workspaceId, {
      service_job: ["update"],
    });
    if (!members.includes(userId)) {
      throw new HTTPException(400, {
        message: "This person can't work on service jobs",
      });
    }
    const [site] = await db
      .select({ id: siteTable.id })
      .from(siteTable)
      .where(
        and(eq(siteTable.id, siteId), eq(siteTable.workspaceId, workspaceId)),
      )
      .limit(1);
    if (!site) throw new HTTPException(400, { message: "Site not found" });
    if (binId) {
      const bin = (await loadBins(db, workspaceId, [binId])).get(binId);
      if (!bin || bin.siteId !== siteId) {
        throw new HTTPException(400, {
          message: "This location is not on that site",
        });
      }
    }
    await db
      .insert(serviceVanTable)
      .values({
        workspaceId,
        userId,
        siteId,
        binId: binId ?? null,
        createdBy: c.get("userId"),
      })
      .onConflictDoUpdate({
        target: [serviceVanTable.workspaceId, serviceVanTable.userId],
        set: { siteId, binId: binId ?? null, updatedAt: new Date() },
      });
    await announce(workspaceId, c.get("userId"));
    return c.json(await listVans(workspaceId), 200);
  })
  .openapi(removeRoute, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { userId } = c.req.valid("param");
    await db
      .delete(serviceVanTable)
      .where(
        and(
          eq(serviceVanTable.workspaceId, workspaceId),
          eq(serviceVanTable.userId, userId),
        ),
      );
    await announce(workspaceId, c.get("userId"));
    return c.json(await listVans(workspaceId), 200);
  });

export default serviceVans;
