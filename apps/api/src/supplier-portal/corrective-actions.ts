import { isQualityAppOn } from "../quality/platform";
import { listSupplierScars } from "../supplier-quality/scars";
import type { PortalScope } from "./session";

// The portal's "Corrective actions" tab: the supplier corrective action
// requests Quality sent this supplier. Drafts never show, nor internal notes,
// people or money (the SCAR list leaves them out). The portal lists them;
// the supplier answers from the SCAR's own link, as before.

export type PortalCorrectiveAction = {
  id: string;
  number: string;
  title: string;
  status: "open" | "answered" | "closed";
  /** YYYY-MM-DD, or null. */
  dueDate: string | null;
};

const TITLE_LENGTH = 140;

function portalStatus(status: string): PortalCorrectiveAction["status"] {
  // Sent, or sent back after a rejected answer: the supplier has to act.
  if (status === "sent" || status === "rejected") return "open";
  if (status === "responded") return "answered";
  return "closed";
}

function titleOf(request: string | null, issueNumber: string): string {
  const line = request?.trim().split(/\r?\n/, 1)[0]?.trim() ?? "";
  if (!line) return issueNumber;
  return line.length > TITLE_LENGTH
    ? `${line.slice(0, TITLE_LENGTH - 1)}…`
    : line;
}

/** Call only after the portal scope check: the SCAR list checks no rights. */
export async function portalCorrectiveActions(
  scope: PortalScope,
): Promise<PortalCorrectiveAction[]> {
  if (!(await isQualityAppOn(scope.workspaceId))) return [];
  const scars = await listSupplierScars(scope.workspaceId, scope.supplierId);
  return scars.map((scar) => ({
    id: scar.id,
    number: scar.number,
    title: titleOf(scar.request, scar.issueNumber),
    status: portalStatus(scar.status),
    dueDate: scar.dueDate ?? null,
  }));
}
