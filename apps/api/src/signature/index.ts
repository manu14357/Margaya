import { HTTPException } from "hono/http-exception";
import { assertRecordAccess } from "../app-record/access";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { isRasterImage } from "../pdf/render";
import { decodeAvatarUpload } from "../user/avatar";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { requireUserSession } from "../utils/require-user-session";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { SIGNATURE_KIND_KEYS, SIGNATURE_KINDS } from "./kinds";
import { passkeyChallenge } from "./passkey";
import {
  passkeyChallengeSchema,
  signatureImageSchema,
  signatureListSchema,
  signatureSettingsSchema,
} from "./response";
import {
  recordParam,
  signatureImageBody,
  updateSettingsBody,
  workspaceParam,
} from "./schema";
import {
  deleteSignatureImage,
  listSignatures,
  loadSignatureImage,
  loadSignatureSettings,
  saveSignatureImage,
  saveSignatureSettings,
} from "./service";
import "./subscribers";

// Electronic signatures (tag "Signatures"), mounted at /signatures. Signing
// itself happens inside the route of the step being signed, through
// requireSignature() (service.ts); these routes read a record's signatures,
// keep the workspace's setting of which kinds need one, and the signer's own
// signature picture.

export type { SignatureKind } from "./kinds";
export { signatureManifestBlocks, withSignatureManifest } from "./pdf";
export { signatureBodySchema } from "./schema";
export {
  checkSignature,
  isSignatureRequired,
  requireSignature,
  saveSignature,
} from "./service";

const TAGS = ["Signatures"];

const settingsSchema = async (workspaceId: string) => {
  const { required, updatedAt } = await loadSignatureSettings(workspaceId);
  return {
    kinds: SIGNATURE_KIND_KEYS.map((kind) => ({
      kind,
      appKey: SIGNATURE_KINDS[kind].appKey,
      required: required.has(kind),
    })),
    updatedAt,
  };
};

const getSettingsRoute = createRoute({
  method: "get",
  operationId: "getSignatureSettings",
  path: "/workspace/{workspaceId}/settings",
  tags: TAGS,
  summary: "Which records need a signature",
  description:
    "Every record kind that can ask for an electronic signature, with whether this workspace asks for one. All start off. Any member can read it, so screens know when to ask for the password.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The signature settings", signatureSettingsSchema),
    403: errorResponse("No access to the workspace"),
  },
});

const updateSettingsRoute = createRoute({
  method: "put",
  operationId: "updateSignatureSettings",
  path: "/workspace/{workspaceId}/settings",
  tags: TAGS,
  summary: "Choose which records need a signature",
  description:
    "Sets the record kinds that need an electronic signature; kinds left out need none. Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
  ] as const,
  request: {
    params: workspaceParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateSettingsBody } },
    },
  },
  responses: {
    200: jsonResponse("The signature settings", signatureSettingsSchema),
    400: errorResponse("Unknown record kind"),
    403: errorResponse(
      "No workspace access, or missing workspace:manage_settings",
    ),
  },
});

const listRoute = createRoute({
  method: "get",
  operationId: "listRecordSignatures",
  path: "/workspace/{workspaceId}/records/{recordType}/{recordId}",
  tags: TAGS,
  summary: "A record's signatures",
  description:
    "Who signed the record, when, with what meaning, and the SHA-256 of its content at that moment, oldest first. Needs the record type's read permission and its app on; a record you can't see answers 404.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: recordParam },
  responses: {
    200: jsonResponse("The signatures", signatureListSchema),
    403: errorResponse(
      "No workspace access, missing the record's read permission, or its app is off",
    ),
    404: errorResponse("Unknown record type, or a record you can't see"),
  },
});

const getImageRoute = createRoute({
  method: "get",
  operationId: "getMySignatureImage",
  path: "/me/image",
  tags: TAGS,
  summary: "My signature picture",
  description:
    "Whether you uploaded a signature picture, and its type and size. It prints beside your signatures on PDFs.",
  middleware: [requireUserSession] as const,
  responses: {
    200: jsonResponse("The picture, or null", signatureImageSchema),
    403: errorResponse("A user session is required"),
  },
});

const getImageFileRoute = createRoute({
  method: "get",
  operationId: "getMySignatureImageFile",
  path: "/me/image/file",
  tags: TAGS,
  summary: "Download my signature picture",
  description: "Your signature picture itself (PNG or JPEG).",
  middleware: [requireUserSession] as const,
  responses: {
    200: {
      description: "The picture",
      content: {
        "image/png": { schema: { type: "string" as const, format: "binary" } },
        "image/jpeg": {
          schema: { type: "string" as const, format: "binary" },
        },
      },
    },
    403: errorResponse("A user session is required"),
    404: errorResponse("No picture uploaded"),
  },
});

const putImageRoute = createRoute({
  method: "put",
  operationId: "putMySignatureImage",
  path: "/me/image",
  tags: TAGS,
  summary: "Upload my signature picture",
  description:
    "Stores a PNG or JPEG of your handwritten signature (base64, up to 256 KB), replacing any earlier one.",
  middleware: [requireUserSession] as const,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: signatureImageBody } },
    },
  },
  responses: {
    200: jsonResponse("The picture", signatureImageSchema),
    400: errorResponse("Not a PNG or JPEG, or too big"),
    403: errorResponse("A user session is required"),
  },
});

const deleteImageRoute = createRoute({
  method: "delete",
  operationId: "deleteMySignatureImage",
  path: "/me/image",
  tags: TAGS,
  summary: "Remove my signature picture",
  description:
    "Removes your signature picture. Signatures stay; PDFs print them without it.",
  middleware: [requireUserSession] as const,
  responses: {
    200: jsonResponse("No picture", signatureImageSchema),
    403: errorResponse("A user session is required"),
  },
});

const passkeyChallengeRoute = createRoute({
  method: "post",
  operationId: "createSignaturePasskeyChallenge",
  path: "/passkey/challenge",
  tags: TAGS,
  summary: "Start signing with a passkey",
  description:
    "WebAuthn options for one electronic signature: a challenge for you in this session, valid five minutes and used once, your passkeys, and user verification required. Pass them to navigator.credentials.get() and send the answer as signature.passkey in the step's body. A signed-in person only: API keys, connections and shared devices can't sign. Twenty a minute.",
  middleware: [requireUserSession] as const,
  responses: {
    200: jsonResponse("The WebAuthn options", passkeyChallengeSchema),
    400: errorResponse("You have no passkey (code SIGNATURE_NO_PASSKEY)"),
    403: errorResponse("A user session is required"),
    429: errorResponse("Too many challenges; wait a minute"),
  },
});

const passkeyChallengeLimiter = createRateLimiter({
  name: "signature-passkey-challenge",
  windowSeconds: 60,
  max: 20,
});

export const MAX_SIGNATURE_IMAGE_BYTES = 256 * 1024;

async function imageAnswer(userId: string) {
  const row = await loadSignatureImage(userId);
  return {
    image: row
      ? { mimeType: row.mimeType, size: row.size, updatedAt: row.updatedAt }
      : null,
  };
}

const signature = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(getSettingsRoute, async (c) =>
    c.json(await settingsSchema(c.req.valid("param").workspaceId), 200),
  )
  .openapi(updateSettingsRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    await saveSignatureSettings({
      workspaceId,
      userId: c.get("userId"),
      kinds: c.req.valid("json").kinds,
    });
    return c.json(await settingsSchema(workspaceId), 200);
  })
  .openapi(listRoute, async (c) => {
    const { workspaceId, recordType, recordId } = c.req.valid("param");
    await assertRecordAccess(c, {
      workspaceId,
      recordType,
      recordId,
      need: "read",
    });
    const rows = await listSignatures(workspaceId, recordType, recordId);
    return c.json(
      {
        signatures: rows.map((row) => ({
          id: row.id,
          kind: row.kind,
          recordType: row.recordType,
          recordId: row.recordId,
          meaning: row.meaning,
          userId: row.userId,
          signerName: row.signerName,
          method: row.method,
          contentHash: row.contentHash,
          comment: row.comment,
          signedAt: row.signedAt,
        })),
      },
      200,
    );
  })
  .openapi(passkeyChallengeRoute, async (c) => {
    const userId = c.get("userId");
    await enforceRateLimits([[passkeyChallengeLimiter, userId]]);
    const session = c.get("session") as {
      id?: string;
      impersonatedBy?: string | null;
    } | null;
    if (session?.impersonatedBy) {
      throw new HTTPException(403, {
        message: "Only the person who signed in can sign",
      });
    }
    const options = session?.id
      ? await passkeyChallenge({ userId, sessionId: session.id })
      : null;
    if (!options) {
      throw new HTTPException(400, {
        res: new Response(
          JSON.stringify({
            code: "SIGNATURE_NO_PASSKEY",
            message: "You have no passkey. Add one under Account → Security.",
          }),
          { status: 400, headers: { "content-type": "application/json" } },
        ),
      });
    }
    return c.json(options, 200);
  })
  .openapi(getImageRoute, async (c) =>
    c.json(await imageAnswer(c.get("userId")), 200),
  )
  .openapi(getImageFileRoute, async (c) => {
    const row = await loadSignatureImage(c.get("userId"));
    if (!row) throw new HTTPException(404, { message: "No picture uploaded" });
    return new Response(new Uint8Array(row.data), {
      status: 200,
      headers: {
        "Content-Type": row.mimeType,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  })
  .openapi(putImageRoute, async (c) => {
    const body = c.req.valid("json");
    let decoded: ReturnType<typeof decodeAvatarUpload>;
    try {
      decoded = decodeAvatarUpload({
        contentType: body.contentType,
        data: body.data,
      });
    } catch (error) {
      throw new HTTPException(400, {
        message: error instanceof Error ? error.message : "Invalid picture",
      });
    }
    if (
      decoded.mimeType === "image/webp" ||
      decoded.bytes.length > MAX_SIGNATURE_IMAGE_BYTES
    ) {
      throw new HTTPException(400, {
        message: "Upload a PNG or JPEG of up to 256 KB.",
      });
    }
    if (!isRasterImage(decoded.bytes)) {
      throw new HTTPException(400, {
        message: "The picture is damaged or too large to print.",
      });
    }
    await saveSignatureImage({
      userId: c.get("userId"),
      mimeType: decoded.mimeType,
      bytes: decoded.bytes,
    });
    return c.json(await imageAnswer(c.get("userId")), 200);
  })
  .openapi(deleteImageRoute, async (c) => {
    await deleteSignatureImage(c.get("userId"));
    return c.json({ image: null }, 200);
  });

export default signature;
