import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { purchasingSettingsTable } from "../database/schema";
import { publishEvent } from "../events";
import { requestHiddenProjectIds } from "../project/visibility";
import { registerSharedRecord } from "../share-link/registry";
import { assertProjectPermission } from "../utils/project-permission-probe";
import {
  lockScarForLink,
  markScarSent,
  SCAR_NOT_FOUND,
  scarAndProject,
} from "./scars";
import { SCAR_EVENTS, SCAR_RECORD_TYPE } from "./types";

// A SCAR behind a supplier link (kind "scar"): who may share it, and when.
// The page has no prices. Sharing a draft sends it.

const READ = { quality_issue: ["read"] };
const SHARE = { quality_issue: ["update"] };
// SCARs a link just sent, between the link's commit and its publish.
const pendingSent = new Set<string>();

registerSharedRecord(SCAR_RECORD_TYPE, {
  read: READ,
  share: SHARE,
  showsHiddenPrices: async () => false,
  // The NCR's task project decides who sees the SCAR and its links.
  projectOf: async (c, ref, right) => {
    const row = await scarAndProject(ref.recordId);
    if (!row || row.scar.workspaceId !== ref.workspaceId) {
      throw new HTTPException(404, { message: SCAR_NOT_FOUND });
    }
    if ((await requestHiddenProjectIds(c)).includes(row.projectId)) {
      throw new HTTPException(404, { message: SCAR_NOT_FOUND });
    }
    await assertProjectPermission(
      c,
      row.projectId,
      right === "read" ? READ : SHARE,
      {
        notFound: SCAR_NOT_FOUND,
        forbidden:
          right === "read"
            ? "Missing quality_issue:read permission in the NCR's project"
            : "Missing quality_issue:update permission in the NCR's project",
      },
    );
    return row.projectId;
  },
  lockShareable: (tx, ref) => lockScarForLink(tx, ref),
  afterCreate: async (tx, { workspaceId, recordId, userId }) => {
    const sent = await markScarSent(tx, {
      workspaceId,
      scarId: recordId,
      userId,
    });
    if (sent) {
      // Announced after the commit, with the link.
      pendingSent.add(recordId);
    }
  },
  publish: async (ref) => {
    if (!pendingSent.delete(ref.recordId)) {
      // Only the links changed: the SCAR's screens refresh.
      await publishEvent("quality.scar_links_changed", {
        workspaceId: ref.workspaceId,
        scarId: ref.recordId,
        projectId: ref.projectId,
      });
      return;
    }
    const row = await scarAndProject(ref.recordId);
    if (!row) return;
    await publishEvent(SCAR_EVENTS.sent, {
      workspaceId: row.scar.workspaceId,
      scarId: row.scar.id,
      number: row.scar.number,
      issueId: row.scar.issueId,
      issueNumber: null,
      supplierId: row.scar.supplierId,
      status: row.scar.status,
      projectId: row.projectId,
      userId: row.scar.sentBy,
    });
  },
  defaultDays: async (tx, workspaceId) => {
    const [settings] = await tx
      .select({ days: purchasingSettingsTable.shareLinkDays })
      .from(purchasingSettingsTable)
      .where(eq(purchasingSettingsTable.workspaceId, workspaceId))
      .limit(1);
    return settings?.days ?? null;
  },
});
