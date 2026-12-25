import { HTTPException } from "hono/http-exception";
import { z } from "../openapi";

/** The `code` of the 409 a save gets when somebody else saved first. */
export const CHANGED_SINCE_READ = "CHANGED_SINCE_READ";

export const readAtField = z.iso
  .datetime()
  .optional()
  .openapi({
    description: `The record's \`updatedAt\` when you read it. When somebody changed it since, nothing is saved and the answer is 409 with code ${CHANGED_SINCE_READ}. Left out, the last save wins.`,
  });

/** 409 when the locked row is newer than what the caller read. */
export function assertReadAt(
  row: { updatedAt: Date },
  readAt: string | null | undefined,
): void {
  if (!readAt || row.updatedAt.getTime() === Date.parse(readAt)) return;
  const message = "Somebody changed this since you read it. Read it again.";
  throw new HTTPException(409, {
    message,
    res: new Response(JSON.stringify({ code: CHANGED_SINCE_READ, message }), {
      status: 409,
      headers: { "Content-Type": "application/json" },
    }),
  });
}
