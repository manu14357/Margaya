import { and, asc, desc, eq, lt, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  LABEL_KINDS,
  type LabelElement,
  type LabelKind,
  labelTemplateTable,
  type PrintTrigger,
  printerTable,
  printingSettingsTable,
  printJobTable,
  siteTable,
  workCenterTable,
} from "../database/schema";
import { PRINTER_UNREACHABLE, refusedDestination } from "./destination";
import { starterLabel } from "./label-fields";
import type { LabelDesign } from "./label-render";
import { printTransport } from "./transport";
import { publishPrintingChange, publishPrintJobChange } from "./types";

// Printers, the allow-list they must be on, label designs and the print
// queue. Routes (index.ts) check the rights; everything here scopes by
// workspace itself.

export const MAX_ALLOWED_HOSTS = 50;
export const MAX_LABEL_ELEMENTS = 60;
export const PRINT_JOB_KEEP_DAYS = 30;
const DEFAULT_PORT = 9100;

function conflict(code: string, message: string, status: 404 | 409 | 422) {
  return new HTTPException(status, {
    res: new Response(JSON.stringify({ code, message }), {
      status,
      headers: { "content-type": "application/json" },
    }),
  });
}

// --- Hosts and the allow-list ------------------------------------------------

const HOST_NAME =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
const IPV6 = /^[0-9a-f:.]{2,45}$/;

/** A host as stored: lower case, IPv6 without brackets; null when invalid. */
export function normalizeHost(value: string): string | null {
  const host = value
    .trim()
    .toLowerCase()
    .replace(/^\[(.*)\]$/, "$1");
  if (HOST_NAME.test(host)) return host;
  if (host.includes(":") && IPV6.test(host)) return host;
  return null;
}

export type AllowEntry = { host: string; port: number | null };

/** "host", "host:port" or "[v6]:port"; null when invalid. */
export function parseAllowEntry(value: string): AllowEntry | null {
  const trimmed = value.trim();
  const bracketed = /^\[([^\]]+)\](?::(\d{1,5}))?$/.exec(trimmed);
  let host: string | null;
  let port: string | undefined;
  if (bracketed) {
    host = normalizeHost(bracketed[1] ?? "");
    port = bracketed[2];
  } else if ((trimmed.match(/:/g) ?? []).length === 1) {
    const [name, number] = trimmed.split(":");
    host = normalizeHost(name ?? "");
    port = number;
  } else {
    host = normalizeHost(trimmed);
  }
  if (!host) return null;
  if (port === undefined) return { host, port: null };
  const parsed = Number(port);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) return null;
  return { host, port: parsed };
}

export function formatAllowEntry(entry: AllowEntry): string {
  const host = entry.host.includes(":") ? `[${entry.host}]` : entry.host;
  return entry.port ? `${host}:${entry.port}` : host;
}

/** Refuses a destination this server never prints to (destination.ts). */
function checkDestination(host: string, port: number) {
  const refused = refusedDestination(host, port);
  if (refused === "host") {
    throw conflict(
      "HOST_REFUSED",
      "This server doesn't print to this address.",
      422,
    );
  }
  if (refused === "port") {
    throw conflict(
      "PORT_REFUSED",
      `This server doesn't print to port ${port}.`,
      422,
    );
  }
}

/**
 * Whether a printer at host:port may be reached: it is on the workspace's
 * list (no port there: 9100) and this server prints there at all.
 */
export function isHostAllowed(
  host: string,
  port: number,
  allowed: readonly string[],
): boolean {
  const normal = normalizeHost(host);
  if (!normal || refusedDestination(normal, port)) return false;
  return allowed.some((value) => {
    const entry = parseAllowEntry(value);
    return (
      entry !== null &&
      entry.host === normal &&
      (entry.port ?? DEFAULT_PORT) === port
    );
  });
}

export async function loadAllowedHosts(workspaceId: string): Promise<string[]> {
  const [row] = await db
    .select({ allowedHosts: printingSettingsTable.allowedHosts })
    .from(printingSettingsTable)
    .where(eq(printingSettingsTable.workspaceId, workspaceId))
    .limit(1);
  return row?.allowedHosts ?? [];
}

export async function saveAllowedHosts(input: {
  workspaceId: string;
  userId: string;
  hosts: readonly string[];
}): Promise<string[]> {
  const entries: string[] = [];
  for (const value of input.hosts) {
    const entry = parseAllowEntry(value);
    if (!entry) {
      throw conflict(
        "INVALID_HOST",
        `"${value.slice(0, 80)}" is not a host name or address.`,
        422,
      );
    }
    checkDestination(entry.host, entry.port ?? DEFAULT_PORT);
    const formatted = formatAllowEntry(entry);
    if (!entries.includes(formatted)) entries.push(formatted);
  }
  if (entries.length > MAX_ALLOWED_HOSTS) {
    throw conflict("TOO_MANY_HOSTS", "At most 50 hosts.", 422);
  }
  await db
    .insert(printingSettingsTable)
    .values({
      workspaceId: input.workspaceId,
      allowedHosts: entries,
      updatedBy: input.userId,
    })
    .onConflictDoUpdate({
      target: printingSettingsTable.workspaceId,
      set: {
        allowedHosts: entries,
        updatedBy: input.userId,
        updatedAt: new Date(),
      },
    });
  publishPrintingChange({
    workspaceId: input.workspaceId,
    userId: input.userId,
    recordType: "printing_settings",
    recordId: null,
    action: "updated",
  });
  return entries;
}

// --- Printers ----------------------------------------------------------------

export type PrinterRow = typeof printerTable.$inferSelect;

export type PrinterInput = {
  name: string;
  host: string;
  port: number;
  dpi: number;
  siteId: string | null;
  workCenterId: string | null;
  labelKinds: LabelKind[];
  printOn: PrintTrigger[];
  active: boolean;
};

export async function listPrinters(workspaceId: string) {
  const rows = await db
    .select({
      printer: printerTable,
      siteName: siteTable.name,
      workCenterName: workCenterTable.name,
    })
    .from(printerTable)
    .leftJoin(siteTable, eq(siteTable.id, printerTable.siteId))
    .leftJoin(
      workCenterTable,
      eq(workCenterTable.id, printerTable.workCenterId),
    )
    .where(eq(printerTable.workspaceId, workspaceId))
    .orderBy(asc(sql`lower(${printerTable.name})`), asc(printerTable.id));
  const allowed = await loadAllowedHosts(workspaceId);
  return rows.map(({ printer, siteName, workCenterName }) => ({
    ...printer,
    siteName,
    workCenterName,
    allowed: isHostAllowed(printer.host, printer.port, allowed),
  }));
}

export async function loadPrinter(workspaceId: string, printerId: string) {
  const [row] = await db
    .select()
    .from(printerTable)
    .where(
      and(
        eq(printerTable.id, printerId),
        eq(printerTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** The site and work center must be this workspace's. */
async function checkPlace(workspaceId: string, input: PrinterInput) {
  if (input.siteId) {
    const [site] = await db
      .select({ id: siteTable.id })
      .from(siteTable)
      .where(
        and(
          eq(siteTable.id, input.siteId),
          eq(siteTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!site) throw conflict("UNKNOWN_SITE", "Unknown site.", 422);
  }
  if (input.workCenterId) {
    const [center] = await db
      .select({ id: workCenterTable.id, siteId: workCenterTable.siteId })
      .from(workCenterTable)
      .where(
        and(
          eq(workCenterTable.id, input.workCenterId),
          eq(workCenterTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!center)
      throw conflict("UNKNOWN_WORK_CENTER", "Unknown work center.", 422);
  }
}

async function checkHost(workspaceId: string, host: string, port: number) {
  const normal = normalizeHost(host);
  if (!normal)
    throw conflict("INVALID_HOST", "Not a host name or address.", 422);
  checkDestination(normal, port);
  if (!isHostAllowed(normal, port, await loadAllowedHosts(workspaceId))) {
    throw conflict(
      "HOST_NOT_ALLOWED",
      "Add this host to the allowed printer hosts first.",
      422,
    );
  }
  return normal;
}

export async function createPrinter(
  workspaceId: string,
  userId: string,
  input: PrinterInput,
) {
  await checkPlace(workspaceId, input);
  const host = await checkHost(workspaceId, input.host, input.port);
  const [row] = await db
    .insert(printerTable)
    .values({ ...input, host, workspaceId, createdBy: userId })
    .returning();
  if (!row) throw new Error("Failed to add the printer");
  publishPrintingChange({
    workspaceId,
    userId,
    recordType: "printer",
    recordId: row.id,
    action: "created",
    name: row.name,
  });
  return row;
}

export async function updatePrinter(
  workspaceId: string,
  userId: string,
  printerId: string,
  input: PrinterInput,
) {
  const existing = await loadPrinter(workspaceId, printerId);
  if (!existing) throw conflict("NOT_FOUND", "Unknown printer.", 404);
  await checkPlace(workspaceId, input);
  const host = await checkHost(workspaceId, input.host, input.port);
  const [row] = await db
    .update(printerTable)
    .set({ ...input, host })
    .where(eq(printerTable.id, printerId))
    .returning();
  publishPrintingChange({
    workspaceId,
    userId,
    recordType: "printer",
    recordId: printerId,
    action: "updated",
    name: row?.name ?? existing.name,
  });
  return row ?? existing;
}

export async function deletePrinter(
  workspaceId: string,
  userId: string,
  printerId: string,
) {
  const existing = await loadPrinter(workspaceId, printerId);
  if (!existing) throw conflict("NOT_FOUND", "Unknown printer.", 404);
  await db.delete(printerTable).where(eq(printerTable.id, printerId));
  publishPrintingChange({
    workspaceId,
    userId,
    recordType: "printer",
    recordId: printerId,
    action: "deleted",
    name: existing.name,
  });
}

/** A printer with no kinds ticked prints every kind. */
export function printsKind(
  printer: Pick<PrinterRow, "labelKinds">,
  kind: LabelKind,
): boolean {
  return printer.labelKinds.length === 0 || printer.labelKinds.includes(kind);
}

/**
 * The printer for a label kind where the print happens: one at the work
 * center, else one at the site with no work center, else one for the whole
 * workspace. Inactive printers and printers off the allow-list are skipped.
 */
export function pickPrinter(
  printers: readonly PrinterRow[],
  kind: LabelKind,
  place: { siteId?: string | null; workCenterId?: string | null },
  allowed: readonly string[],
): PrinterRow | null {
  const usable = printers.filter(
    (printer) =>
      printer.active &&
      printsKind(printer, kind) &&
      isHostAllowed(printer.host, printer.port, allowed),
  );
  const atCenter = place.workCenterId
    ? usable.find((printer) => printer.workCenterId === place.workCenterId)
    : undefined;
  const atSite = place.siteId
    ? usable.find(
        (printer) => printer.siteId === place.siteId && !printer.workCenterId,
      )
    : undefined;
  const anywhere = usable.find(
    (printer) => !printer.siteId && !printer.workCenterId,
  );
  return atCenter ?? atSite ?? anywhere ?? null;
}

export async function routePrinter(
  workspaceId: string,
  kind: LabelKind,
  place: { siteId?: string | null; workCenterId?: string | null },
) {
  const printers = await db
    .select()
    .from(printerTable)
    .where(eq(printerTable.workspaceId, workspaceId))
    .orderBy(asc(sql`lower(${printerTable.name})`), asc(printerTable.id));
  return pickPrinter(
    printers,
    kind,
    place,
    await loadAllowedHosts(workspaceId),
  );
}

// --- Label designs -------------------------------------------------------------

export type LabelTemplateRow = typeof labelTemplateTable.$inferSelect;

export type LabelTemplateInput = {
  name: string;
  kind: LabelKind;
  widthMm: number;
  heightMm: number;
  elements: LabelElement[];
};

const round = (value: number) => Math.round(value * 10) / 10;

/** Elements kept inside the label, rounded to a tenth of a millimetre. */
export function cleanElements(
  elements: readonly LabelElement[],
  widthMm: number,
  heightMm: number,
): LabelElement[] {
  if (elements.length > MAX_LABEL_ELEMENTS) {
    throw conflict("TOO_MANY_ELEMENTS", "At most 60 elements.", 422);
  }
  const ids = new Set<string>();
  return elements.map((element) => {
    if (ids.has(element.id)) {
      throw conflict("DUPLICATE_ELEMENT", "Two elements share an id.", 422);
    }
    ids.add(element.id);
    const x = Math.min(Math.max(0, round(element.x)), widthMm);
    const y = Math.min(Math.max(0, round(element.y)), heightMm);
    return {
      ...element,
      x,
      y,
      w: Math.min(Math.max(0.1, round(element.w)), widthMm - x || 0.1),
      h: Math.min(Math.max(0.1, round(element.h)), heightMm - y || 0.1),
    };
  });
}

export async function listLabelTemplates(workspaceId: string) {
  return db
    .select()
    .from(labelTemplateTable)
    .where(eq(labelTemplateTable.workspaceId, workspaceId))
    .orderBy(
      asc(labelTemplateTable.kind),
      desc(labelTemplateTable.isDefault),
      asc(sql`lower(${labelTemplateTable.name})`),
    );
}

export async function loadLabelTemplate(
  workspaceId: string,
  templateId: string,
) {
  const [row] = await db
    .select()
    .from(labelTemplateTable)
    .where(
      and(
        eq(labelTemplateTable.id, templateId),
        eq(labelTemplateTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** The design a print uses: the one asked for, the kind's default, or the standard one. */
export async function labelDesignFor(
  workspaceId: string,
  kind: LabelKind,
  templateId?: string | null,
): Promise<{ design: LabelDesign; templateId: string | null }> {
  if (templateId) {
    const row = await loadLabelTemplate(workspaceId, templateId);
    if (!row || row.kind !== kind) {
      throw conflict("NOT_FOUND", "Unknown label design.", 404);
    }
    return { design: row, templateId: row.id };
  }
  const [row] = await db
    .select()
    .from(labelTemplateTable)
    .where(
      and(
        eq(labelTemplateTable.workspaceId, workspaceId),
        eq(labelTemplateTable.kind, kind),
        eq(labelTemplateTable.isDefault, true),
      ),
    )
    .limit(1);
  return row
    ? { design: row, templateId: row.id }
    : { design: starterLabel(kind), templateId: null };
}

export async function createLabelTemplate(
  workspaceId: string,
  userId: string,
  input: Omit<LabelTemplateInput, "elements" | "widthMm" | "heightMm"> &
    Partial<Pick<LabelTemplateInput, "elements" | "widthMm" | "heightMm">>,
) {
  const starter = starterLabel(input.kind);
  const widthMm = input.widthMm ?? starter.widthMm;
  const heightMm = input.heightMm ?? starter.heightMm;
  const elements = cleanElements(
    input.elements ?? starter.elements,
    widthMm,
    heightMm,
  );
  const row = await db.transaction(async (tx) => {
    // The first design of a kind becomes its default.
    const [existing] = await tx
      .select({ id: labelTemplateTable.id })
      .from(labelTemplateTable)
      .where(
        and(
          eq(labelTemplateTable.workspaceId, workspaceId),
          eq(labelTemplateTable.kind, input.kind),
        ),
      )
      .limit(1);
    const [inserted] = await tx
      .insert(labelTemplateTable)
      .values({
        workspaceId,
        name: input.name,
        kind: input.kind,
        widthMm,
        heightMm,
        elements,
        isDefault: !existing,
        createdBy: userId,
        updatedBy: userId,
      })
      .returning();
    return inserted;
  });
  if (!row) throw new Error("Failed to add the label design");
  publishPrintingChange({
    workspaceId,
    userId,
    recordType: "label_template",
    recordId: row.id,
    action: "created",
    name: row.name,
  });
  return row;
}

export async function updateLabelTemplate(
  workspaceId: string,
  userId: string,
  templateId: string,
  input: Partial<Omit<LabelTemplateInput, "kind">> & { isDefault?: boolean },
) {
  const existing = await loadLabelTemplate(workspaceId, templateId);
  if (!existing) throw conflict("NOT_FOUND", "Unknown label design.", 404);
  const widthMm = input.widthMm ?? existing.widthMm;
  const heightMm = input.heightMm ?? existing.heightMm;
  const elements = cleanElements(
    input.elements ?? existing.elements,
    widthMm,
    heightMm,
  );
  const row = await db.transaction(async (tx) => {
    if (input.isDefault) {
      await tx
        .update(labelTemplateTable)
        .set({ isDefault: false })
        .where(
          and(
            eq(labelTemplateTable.workspaceId, workspaceId),
            eq(labelTemplateTable.kind, existing.kind),
            ne(labelTemplateTable.id, templateId),
          ),
        );
    }
    const [updated] = await tx
      .update(labelTemplateTable)
      .set({
        name: input.name ?? existing.name,
        widthMm,
        heightMm,
        elements,
        ...(input.isDefault !== undefined
          ? { isDefault: input.isDefault }
          : {}),
        updatedBy: userId,
      })
      .where(eq(labelTemplateTable.id, templateId))
      .returning();
    return updated;
  });
  publishPrintingChange({
    workspaceId,
    userId,
    recordType: "label_template",
    recordId: templateId,
    action: "updated",
    name: row?.name ?? existing.name,
  });
  return row ?? existing;
}

export async function deleteLabelTemplate(
  workspaceId: string,
  userId: string,
  templateId: string,
) {
  const existing = await loadLabelTemplate(workspaceId, templateId);
  if (!existing) throw conflict("NOT_FOUND", "Unknown label design.", 404);
  await db
    .delete(labelTemplateTable)
    .where(eq(labelTemplateTable.id, templateId));
  publishPrintingChange({
    workspaceId,
    userId,
    recordType: "label_template",
    recordId: templateId,
    action: "deleted",
    name: existing.name,
  });
}

export function isLabelKind(value: string): value is LabelKind {
  return (LABEL_KINDS as readonly string[]).includes(value);
}

// --- The print queue -----------------------------------------------------------

export type PrintJobRow = typeof printJobTable.$inferSelect;

async function send(job: PrintJobRow, printer: PrinterRow | null) {
  const allowed = printer ? await loadAllowedHosts(job.workspaceId) : [];
  let status: "printed" | "failed" = "printed";
  let error: string | null = null;
  if (!printer?.active) {
    status = "failed";
    error = "PRINTER_UNAVAILABLE";
  } else if (!isHostAllowed(printer.host, printer.port, allowed)) {
    status = "failed";
    error = "HOST_NOT_ALLOWED";
  } else {
    try {
      await printTransport.send({
        host: printer.host,
        port: printer.port,
        payload: job.payload,
      });
    } catch {
      // One answer for every network failure, so printing can't be used to
      // find out what else runs on the server's network.
      status = "failed";
      error = PRINTER_UNREACHABLE;
    }
  }
  const [row] = await db
    .update(printJobTable)
    .set({ status, error, finishedAt: new Date() })
    .where(eq(printJobTable.id, job.id))
    .returning();
  publishPrintJobChange({
    workspaceId: job.workspaceId,
    jobId: job.id,
    status,
    userId: job.createdBy,
  });
  return row ?? { ...job, status, error };
}

type QueueInput = {
  workspaceId: string;
  userId: string | null;
  printer: PrinterRow;
  labelTemplateId: string | null;
  labelKind: LabelKind;
  recordId: string;
  recordLabel: string | null;
  copies: number;
  payload: string;
};

/** Queues a print and sends it at once; failures stay listed for a retry. */
export async function queuePrint(
  input: QueueInput & { userId: string },
): Promise<PrintJobRow> {
  const job = await insertJob(input, null);
  if (!job) throw new Error("Failed to queue the print");
  return send(job, input.printer);
}

/**
 * Queues and sends a print the server makes by itself, once per key: null
 * when a job with this key exists already (the event was heard before).
 */
export async function queueAutoPrint(
  input: QueueInput & { autoKey: string },
): Promise<PrintJobRow | null> {
  const job = await insertJob(input, input.autoKey);
  return job ? send(job, input.printer) : null;
}

async function insertJob(input: QueueInput, autoKey: string | null) {
  await db
    .delete(printJobTable)
    .where(
      and(
        eq(printJobTable.workspaceId, input.workspaceId),
        lt(
          printJobTable.createdAt,
          new Date(Date.now() - PRINT_JOB_KEEP_DAYS * 24 * 60 * 60 * 1000),
        ),
      ),
    );
  const [job] = await db
    .insert(printJobTable)
    .values({
      workspaceId: input.workspaceId,
      printerId: input.printer.id,
      printerName: input.printer.name,
      labelTemplateId: input.labelTemplateId,
      labelKind: input.labelKind,
      recordId: input.recordId,
      recordLabel: input.recordLabel,
      copies: input.copies,
      status: "sending",
      attempts: 1,
      payload: input.payload,
      createdBy: input.userId,
      autoKey,
    })
    // Only the auto-print key is unique besides the id.
    .onConflictDoNothing()
    .returning();
  if (!job) return null;
  publishPrintJobChange({
    workspaceId: input.workspaceId,
    jobId: job.id,
    status: "sending",
    userId: input.userId,
  });
  return job;
}

export async function loadPrintJob(workspaceId: string, jobId: string) {
  const [row] = await db
    .select()
    .from(printJobTable)
    .where(
      and(
        eq(printJobTable.id, jobId),
        eq(printJobTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Sends a failed job again, exactly as it was, to the same printer. */
export async function retryPrintJob(workspaceId: string, jobId: string) {
  const job = await loadPrintJob(workspaceId, jobId);
  if (!job) throw conflict("NOT_FOUND", "Unknown print job.", 404);
  // Only a failed job is sent again, and only once at a time.
  const [claimed] = await db
    .update(printJobTable)
    .set({
      status: "sending",
      attempts: sql`${printJobTable.attempts} + 1`,
      error: null,
      finishedAt: null,
    })
    .where(and(eq(printJobTable.id, jobId), eq(printJobTable.status, "failed")))
    .returning();
  if (!claimed) {
    throw conflict("NOT_FAILED", "Only a failed print can be sent again.", 409);
  }
  publishPrintJobChange({
    workspaceId,
    jobId,
    status: "sending",
    userId: job.createdBy,
  });
  const printer = claimed.printerId
    ? await loadPrinter(workspaceId, claimed.printerId)
    : null;
  return send(claimed, printer);
}

const JOBS_SHOWN = 50;
/** How far back a list looks past jobs that are left out. */
const JOB_PAGES = 10;

/**
 * The newest jobs that `keep` lets through; only `userId`'s own when one is
 * given.
 */
export async function listPrintJobs(
  workspaceId: string,
  userId: string | null,
  keep: (jobs: readonly PrintJobRow[]) => Promise<PrintJobRow[]>,
) {
  const shown: PrintJobRow[] = [];
  for (let page = 0; page < JOB_PAGES; page += 1) {
    const jobs = await db
      .select()
      .from(printJobTable)
      .where(
        and(
          eq(printJobTable.workspaceId, workspaceId),
          userId ? eq(printJobTable.createdBy, userId) : undefined,
        ),
      )
      .orderBy(desc(printJobTable.createdAt), desc(printJobTable.id))
      .limit(JOBS_SHOWN)
      .offset(page * JOBS_SHOWN);
    shown.push(...(await keep(jobs)));
    if (jobs.length < JOBS_SHOWN || shown.length >= JOBS_SHOWN) break;
  }
  return shown.slice(0, JOBS_SHOWN);
}
