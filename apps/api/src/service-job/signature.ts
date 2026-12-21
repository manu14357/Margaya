import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { serviceJobSignatureTable, serviceJobTable } from "../database/schema";
import type { Executor } from "../inventory/catalog";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  z,
} from "../openapi";
import { requireServiceApp } from "../service/platform";
import { SERVICE_EVENTS } from "../service/types";
import { decodeAvatarUpload } from "../user/avatar";
import { plainPng } from "../utils/png";
import type { PostingContext } from "../utils/posting";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { serviceJobAccess } from "./access";
import { type JobCall, jobHistory, onJob } from "./action";
import { MAX_TEXT } from "./limits";
import { loadJobLines } from "./lines";
import { jobSignatureSchema } from "./response";
import {
  announceJob,
  jobConflict,
  loadServiceJob,
  type ServiceJobRow,
} from "./service";

// The customer's signature on a job: drawn on the technician's screen, or on
// the job's status link once the job is finished. It goes on the service
// report. A drawing, not a sign-in: who signed is the name they typed.

const TAGS = ["Service"];
/** A drawn signature is a few kilobytes; this leaves room for big screens. */
export const MAX_SIGNATURE_BYTES = 150 * 1024;
/** The pad draws at most 2 pixels per screen pixel, 320 of them high. */
const MAX_SIGNATURE_SIZE = { width: 2000, height: 1000 };

export type JobSignature = {
  name: string;
  via: "screen" | "link";
  signedAt: Date;
  contentHash: string;
};

export async function signatureOf(
  executor: Executor,
  jobId: string,
): Promise<JobSignature | null> {
  const [row] = await executor
    .select({
      name: serviceJobSignatureTable.name,
      via: serviceJobSignatureTable.via,
      signedAt: serviceJobSignatureTable.signedAt,
      contentHash: serviceJobSignatureTable.contentHash,
    })
    .from(serviceJobSignatureTable)
    .where(eq(serviceJobSignatureTable.jobId, jobId))
    .limit(1);
  return row ?? null;
}

/**
 * What the job page shows; the picture has a route of its own. Out of date:
 * the work or the parts were changed after the customer signed for them.
 */
export async function signatureView(executor: Executor, job: ServiceJobRow) {
  const signature = await signatureOf(executor, job.id);
  if (!signature) return null;
  const { contentHash, ...shown } = signature;
  return {
    ...shown,
    outOfDate: (await jobHash(executor, job, shown.name)) !== contentHash,
  };
}

export async function signatureImage(
  executor: Executor,
  jobId: string,
): Promise<Uint8Array | null> {
  const [row] = await executor
    .select({ image: serviceJobSignatureTable.image })
    .from(serviceJobSignatureTable)
    .where(eq(serviceJobSignatureTable.jobId, jobId))
    .limit(1);
  return row ? new Uint8Array(row.image) : null;
}

/** The picture for a PDF, or null when it can't be drawn. */
export async function printableSignature(
  executor: Executor,
  jobId: string,
): Promise<Uint8Array | null> {
  const image = await signatureImage(executor, jobId);
  if (!image) return null;
  try {
    return plainPng(image, MAX_SIGNATURE_SIZE);
  } catch {
    return null;
  }
}

/** A PNG, checked down to its pixels: the report hands it to the PDF writer. */
export function decodeSignature(data: string): Buffer {
  let bytes: Buffer;
  try {
    bytes = plainPng(
      decodeAvatarUpload({ contentType: "image/png", data }).bytes,
      MAX_SIGNATURE_SIZE,
    );
  } catch (error) {
    throw new HTTPException(400, {
      message: `data: ${error instanceof Error ? error.message : "not a PNG"}`,
    });
  }
  if (bytes.length > MAX_SIGNATURE_BYTES) {
    throw new HTTPException(413, { message: "The signature is too large" });
  }
  return bytes;
}

/** A hash of what the job said when it was signed. */
async function jobHash(
  executor: Executor,
  job: ServiceJobRow,
  name: string,
): Promise<string> {
  const used = (await loadJobLines(executor, job.id))
    .filter((line) => line.stage === "used")
    .map((line) => [line.description, line.quantity]);
  return createHash("sha256")
    .update(
      JSON.stringify({
        number: job.number,
        findings: job.findings,
        resolution: job.resolution,
        used,
        name,
      }),
    )
    .digest("hex");
}

/** Writes the signature and the name of who signed on the job. */
export async function writeSignature(
  context: PostingContext,
  job: ServiceJobRow,
  input: {
    name: string;
    image: Buffer;
    via: "screen" | "link";
    userId: string | null;
  },
) {
  const { tx } = context;
  const values = {
    name: input.name,
    image: input.image,
    via: input.via,
    contentHash: await jobHash(tx, job, input.name),
    capturedBy: input.userId,
    signedAt: new Date(),
  };
  await tx
    .insert(serviceJobSignatureTable)
    .values({ jobId: job.id, workspaceId: job.workspaceId, ...values })
    .onConflictDoUpdate({
      target: serviceJobSignatureTable.jobId,
      set: values,
    });
  await tx
    .update(serviceJobTable)
    .set({ signedByName: input.name })
    .where(eq(serviceJobTable.id, job.id));
  await jobHistory(context, job, input.userId, "signed", {
    name: input.name,
    via: input.via,
  });
  await announceJob(context, job, SERVICE_EVENTS.jobSigned, input.userId);
}

/**
 * The name on the job is the one the customer signed with, so nobody else
 * changes it while the signature stands.
 */
export async function assertSignedNameKept(
  executor: Executor,
  job: ServiceJobRow,
  name: string | null,
  action: string,
) {
  const signature = await signatureOf(executor, job.id);
  if (signature && signature.name !== name) {
    throw jobConflict(
      job,
      action,
      `${signature.name} signed this job. Remove the signature before you change the name.`,
    );
  }
}

/** What the customer signed on their own link is not ours to change. */
async function assertNotSignedByLink(
  executor: Executor,
  job: ServiceJobRow,
  action: string,
) {
  if ((await signatureOf(executor, job.id))?.via !== "link") return;
  throw jobConflict(
    job,
    action,
    "The customer signed this job on their own link. Reopen the job to get a new signature.",
  );
}

/** Takes the signature and the name of who signed off the job. */
export async function clearSignature(
  context: PostingContext,
  job: ServiceJobRow,
  userId: string | null,
): Promise<boolean> {
  const { tx } = context;
  const [removed] = await tx
    .delete(serviceJobSignatureTable)
    .where(eq(serviceJobSignatureTable.jobId, job.id))
    .returning({ name: serviceJobSignatureTable.name });
  if (!removed) return false;
  await tx
    .update(serviceJobTable)
    .set({ signedByName: null })
    .where(eq(serviceJobTable.id, job.id));
  await jobHistory(context, job, userId, "signature_removed", {
    name: removed.name,
  });
  return true;
}

export function signJob(
  call: JobCall & { name: string; data: string },
): Promise<null> {
  const image = decodeSignature(call.data);
  return onJob(call, "job_sign", async (job, context) => {
    if (job.status === "cancelled") {
      throw new HTTPException(409, {
        message: "The job is cancelled: there is nothing to sign",
      });
    }
    await assertNotSignedByLink(context.tx, job, "sign");
    await writeSignature(context, job, {
      name: call.name,
      image,
      via: "screen",
      userId: call.userId,
    });
    return null;
  });
}

export function removeSignature(call: JobCall): Promise<null> {
  return onJob(call, "job_unsign", async (job, context) => {
    await assertNotSignedByLink(context.tx, job, "unsign");
    if (await clearSignature(context, job, call.userId)) {
      await announceJob(context, job, null, call.userId);
    }
    return null;
  });
}

const jobParam = z.object({ workspaceId: z.string(), jobId: z.string() });
const signBody = z
  .object({
    name: z
      .string()
      .trim()
      .transform((value) => value.replace(/\s+/g, " "))
      .pipe(z.string().min(1).max(MAX_TEXT))
      .openapi({ type: "string", description: "Who signs, as they type it" }),
    data: z
      .string()
      .min(1)
      .max(Math.ceil((MAX_SIGNATURE_BYTES * 4) / 3) + 64)
      .openapi({
        description:
          "The drawing as a PNG, base64 encoded (a data URL is fine): 8 bits per channel, no palette, not interlaced, at most 2000 by 1000 pixels.",
      }),
    idempotencyKey: z.string().min(8).max(200).optional(),
  })
  .openapi("SignServiceJobRequest");

const onJobWith = (permission: Record<string, string[]>) => [
  serviceJobAccess(),
  requireWorkspacePermission(permission),
  requireServiceApp(),
];
const denied = (permission: string) =>
  errorResponse(
    `Missing ${permission}, or the Service app is off in this workspace`,
  );
const gone = errorResponse(
  "Unknown service job, or one in a project you can't see",
);

const imageRoute = createRoute({
  method: "get",
  operationId: "getServiceJobSignature",
  path: "/{workspaceId}/jobs/{jobId}/signature",
  tags: TAGS,
  summary: "Get the customer's signature on a service job",
  description: "The drawing, as a PNG. Needs service_job:read.",
  middleware: onJobWith({ service_job: ["read"] }),
  request: { params: jobParam },
  responses: {
    200: {
      description: "The signature",
      content: {
        "image/png": { schema: { type: "string" as const, format: "binary" } },
      },
    },
    403: denied("service_job:read"),
    404: errorResponse("Unknown job, or it is not signed"),
  },
});

const signRoute = createRoute({
  method: "put",
  operationId: "signServiceJob",
  path: "/{workspaceId}/jobs/{jobId}/signature",
  tags: TAGS,
  summary: "Capture the customer's signature on a service job",
  description:
    "The customer draws it on your screen and types their name, which becomes the job's 'Received by'. A new signature replaces one drawn here before, never one from the customer's link. Not on a cancelled job. Needs service_job:update.",
  middleware: onJobWith({ service_job: ["update"] }),
  request: {
    params: jobParam,
    body: {
      required: true,
      content: { "application/json": { schema: signBody } },
    },
  },
  responses: {
    200: {
      description: "The signature",
      content: { "application/json": { schema: jobSignatureSchema } },
    },
    400: errorResponse("Not a PNG, or an invalid field"),
    403: denied("service_job:update"),
    404: gone,
    409: errorResponse(
      "The job is cancelled, or the customer signed it on their link",
    ),
    413: errorResponse("The signature is too large"),
  },
});

const removeRoute = createRoute({
  method: "delete",
  operationId: "removeServiceJobSignature",
  path: "/{workspaceId}/jobs/{jobId}/signature",
  tags: TAGS,
  summary: "Remove the customer's signature from a service job",
  description:
    "For a signature captured by mistake; the name goes too. One from the customer's link stays until the job is reopened. Needs service_job:update.",
  middleware: onJobWith({ service_job: ["update"] }),
  request: { params: jobParam },
  responses: {
    204: { description: "Removed, or there was none" },
    403: denied("service_job:update"),
    404: gone,
    409: errorResponse("The customer signed it on their link"),
  },
});

type Variables = BaseVariables & { workspaceId: string };

export const serviceJobSignature = apiRouter<Variables>()
  .openapi(imageRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    const image = await signatureImage(db, jobId);
    if (!image) throw new HTTPException(404, { message: "Not signed" });
    return new Response(image as Uint8Array<ArrayBuffer>, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  })
  .openapi(signRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    const body = c.req.valid("json");
    await signJob({
      workspaceId: c.get("workspaceId"),
      userId: c.get("userId"),
      jobId,
      ...body,
    });
    const signature = await signatureView(
      db,
      await loadServiceJob(db, c.get("workspaceId"), jobId),
    );
    if (!signature) throw new Error("The signature was not written");
    return c.json(signature, 200);
  })
  .openapi(removeRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    await removeSignature({
      workspaceId: c.get("workspaceId"),
      userId: c.get("userId"),
      jobId,
    });
    return c.body(null, 204);
  });
