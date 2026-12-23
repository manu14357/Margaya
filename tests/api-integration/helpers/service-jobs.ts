import { eq } from "drizzle-orm";
import { expect } from "vitest";
import db from "../../../apps/api/src/database";
import {
  projectTable,
  recordEventTable,
  serviceJobTable,
  taskTable,
} from "../../../apps/api/src/database/schema";
import { unitScene } from "./customer-units";
import { type Json, tokenOf, type User } from "./purchasing";

/** Two customers, a project for jobs, and calls on jobs of "Acme". */
export async function jobScene(options: Parameters<typeof unitScene>[0] = {}) {
  const s = await unitScene(options);
  const { workspaceId, owner } = s;
  const base = `/service/${workspaceId}`;
  const jobs = `${base}/jobs`;
  const job = async (body: Json = {}, as: User = owner) =>
    (await s.ok(as, "POST", jobs, {
      title: "Pump is leaking",
      customerId: s.acme,
      ...body,
    })) as { id: string; number: string; taskId: string };
  const get = (id: string, as: User = owner) =>
    s.ok(as, "GET", `${jobs}/${id}`);
  /** POSTs unless the rest starts with another method. */
  const act = (id: string, rest: string, body: Json = {}, as: User = owner) => {
    const [, method = "POST", path = rest] =
      /^(GET|PUT|PATCH|DELETE) (.*)$/.exec(rest) ?? [];
    return s.request(
      as,
      method,
      `${jobs}/${id}${path && !path.startsWith("?") ? "/" : ""}${path}`,
      method === "GET" || method === "DELETE" ? undefined : body,
    );
  };
  const does = async (...args: Parameters<typeof act>): Promise<Json> => {
    const res = await act(...args);
    expect(res.status, `${args[1]}: ${res.text}`).toBeLessThan(300);
    return res.json;
  };
  const task = async (taskId: string) => {
    const [row] = await db
      .select()
      .from(taskTable)
      .where(eq(taskTable.id, taskId));
    return row;
  };
  const row = async (id: string) => {
    const [found] = await db
      .select()
      .from(serviceJobTable)
      .where(eq(serviceJobTable.id, id));
    return found;
  };
  const events = (id: string) =>
    db
      .select()
      .from(recordEventTable)
      .where(eq(recordEventTable.recordId, id))
      .orderBy(recordEventTable.createdAt);
  const hideProject = () =>
    db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.projectId));
  /** The page behind a link, as the customer opens it. */
  const open = (url: string, path: string, method = "GET", body?: unknown) =>
    s.request(null, method, `/public-customer/${path}`, body, {
      "x-share-token": tokenOf(url),
    });
  return {
    ...s,
    base,
    jobs,
    job,
    get,
    act,
    does,
    task,
    row,
    events,
    hideProject,
    open,
  };
}
export type JobScene = Awaited<ReturnType<typeof jobScene>>;
