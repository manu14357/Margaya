import { addDecimal, compareDecimal, roundDecimal } from "@margaya/apps";
import { and, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  serviceJobLineTable,
  serviceJobTable,
  taskTable,
} from "../database/schema";
import { registerDocumentSource } from "../inventory-document/post-source";
import { SERVICE_JOB_RECORD_TYPE } from "../service/types";
import { jobHistory } from "./action";
import { announceJob, lockServiceJob } from "./service";
import { standingInvoice } from "./work";

// What a voided or corrected stock document gives back to its job: the
// quantities used. The document is locked first and the job here, so a void
// takes turns with a new part.

registerDocumentSource(SERVICE_JOB_RECORD_TYPE, {
  read: { service_job: ["read"] },
  async onReversed(context, input) {
    const { tx } = context;
    const job = await lockServiceJob(
      context,
      input.workspaceId,
      input.sourceId,
    );
    if (await standingInvoice(tx, job)) {
      throw new HTTPException(409, {
        // Neutral: the job may be in a project the caller can't see.
        message:
          "The service job of this document was billed, so its parts can't change any more. Void the invoice first.",
      });
    }
    const documentLines = new Map(
      (
        await tx
          .select({
            id: inventoryDocumentLineTable.id,
            direction: inventoryDocumentLineTable.direction,
          })
          .from(inventoryDocumentLineTable)
          .where(eq(inventoryDocumentLineTable.documentId, input.documentId))
      ).map((line) => [line.id, line.direction]),
    );
    // Taking back an issue leaves less on the job; taking back a return,
    // more.
    const change = new Map<string, string>();
    for (const line of input.lines) {
      const back =
        documentLines.get(line.lineId) === "in"
          ? line.quantity
          : `-${line.quantity}`;
      change.set(
        line.sourceLineId,
        addDecimal(change.get(line.sourceLineId) ?? "0", back),
      );
    }
    const [document] = await tx
      .select({ number: inventoryDocumentTable.number })
      .from(inventoryDocumentTable)
      .where(eq(inventoryDocumentTable.id, input.documentId))
      .limit(1);
    const used = await tx
      .select()
      .from(serviceJobLineTable)
      .where(
        and(
          eq(serviceJobLineTable.jobId, job.id),
          inArray(serviceJobLineTable.id, [...change.keys()]),
        ),
      )
      .orderBy(serviceJobLineTable.id)
      .for("update");
    for (const line of used) {
      const by = change.get(line.id) ?? "0";
      const quantity = addDecimal(line.quantity, by);
      if (compareDecimal(quantity, "0") < 0) {
        throw new HTTPException(409, {
          message:
            "Some of these parts were brought back since. Void that document first.",
        });
      }
      await tx
        .update(serviceJobLineTable)
        .set({ quantity })
        .where(eq(serviceJobLineTable.id, line.id));
      await jobHistory(context, job, input.userId, "part_document_voided", {
        part: line.description,
        quantity: roundDecimal(quantity),
        document: document?.number ?? null,
      });
    }
    await announceJob(context, job, null, input.userId);
  },
  async label(workspaceId, sourceIds) {
    if (sourceIds.length === 0) return new Map();
    const rows = await db
      .select({
        id: serviceJobTable.id,
        number: serviceJobTable.number,
        projectId: taskTable.projectId,
      })
      .from(serviceJobTable)
      .innerJoin(taskTable, eq(taskTable.id, serviceJobTable.taskId))
      .where(
        and(
          eq(serviceJobTable.workspaceId, workspaceId),
          inArray(serviceJobTable.id, sourceIds),
        ),
      );
    return new Map(rows.map(({ id, ...label }) => [id, label]));
  },
});
