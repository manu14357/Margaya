import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";
import { FMEA_NOT_FOUND, findFmea, findRisk, RISK_NOT_FOUND } from "./service";

/** 404 for anyone outside the workspace, or who can't see `projectId`. */
async function admit(
  c: Context,
  workspaceId: string,
  projectId: string | null,
  notFound: string,
) {
  try {
    await validateWorkspaceAccess(
      c.get("userId"),
      workspaceId,
      c.get("apiKey")?.id,
      projectId ?? undefined,
    );
  } catch (error) {
    if (
      error instanceof HTTPException &&
      (error.status === 403 || error.status === 404)
    ) {
      throw new HTTPException(404, { message: notFound });
    }
    throw error;
  }
  c.set("workspaceId", workspaceId);
  if (projectId) c.set("projectId", projectId);
}

/**
 * Resolves `{riskId}`. A risk about a project the caller can't see answers
 * 404, and that project's role ceiling applies to the check that follows.
 * Reads the raw param: route middleware runs before the validators.
 */
export function riskAccess(idKey = "riskId") {
  return async (c: Context, next: Next) => {
    if (!c.get("userId"))
      throw new HTTPException(401, { message: "Unauthorized" });
    const id = c.req.param(idKey);
    const risk = id ? await findRisk(id) : null;
    if (!risk) throw new HTTPException(404, { message: RISK_NOT_FOUND });
    await admit(c, risk.workspaceId, risk.projectId, RISK_NOT_FOUND);
    c.set("risk", risk);
    return next();
  };
}

/** Resolves `{fmeaId}`, like riskAccess (an FMEA has no project). */
export function fmeaAccess(idKey = "fmeaId") {
  return async (c: Context, next: Next) => {
    if (!c.get("userId"))
      throw new HTTPException(401, { message: "Unauthorized" });
    const id = c.req.param(idKey);
    const fmea = id ? await findFmea(id) : null;
    if (!fmea) throw new HTTPException(404, { message: FMEA_NOT_FOUND });
    await admit(c, fmea.workspaceId, null, FMEA_NOT_FOUND);
    c.set("fmea", fmea);
    return next();
  };
}
