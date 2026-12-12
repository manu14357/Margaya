import { and, eq, ne } from "drizzle-orm";
import {
  memberStatements,
  type PermissionMap,
  satisfies,
} from "../ai-agent/rights";
import db from "../database";
import { customerTable } from "../database/schema";
import { hiddenProjectIds } from "../project/visibility";
import { isSalesAppOn } from "../sales/platform";
import { SERVICE_APP_KEY } from "../service/types";
import { type ShareLinkRow, shareLinkUnavailable } from "../share-link/service";
import { projectsCappedForUser } from "../utils/require-workspace-permission";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";

const JOB_READ: PermissionMap = { service_job: ["read"] };

/** The records a portal can show, each read with its own permission. */
const PORTAL_READS: Record<string, PermissionMap> = {
  customer: { customer: ["read"] },
  sales_quote: { sales_quote: ["read"] },
  sales_order: { sales_order: ["read"] },
  sales_invoice: { sales_invoice: ["read"] },
  service_job: JOB_READ,
  service_unit: { service_unit: ["read"] },
  service_return: { service_return: ["read"] },
};

/** Whose portal a link opens, and which parts of it there are. */
export type PortalScope = {
  workspaceId: string;
  customerId: string;
  customerName: string;
  /** The link says whether the page has prices. */
  prices: boolean;
  sales: boolean;
  service: boolean;
  /**
   * The portal's own link only: what the person who made it may read now.
   * A link never shows more than its maker could, and shows less as soon as
   * they may see less. Pages of one record leave it out; their links follow
   * their own rules.
   */
  maker?: {
    reads: ReadonlySet<string>;
    /** Projects whose jobs the maker can't see or read. */
    projectsOut: readonly string[];
  };
};

/** Whether the scope may show records of this type. */
export function portalReads(scope: PortalScope, recordType: string): boolean {
  return !scope.maker || scope.maker.reads.has(recordType);
}

/** The maker's reach now; null once they may no longer share this customer. */
async function makerReach(link: ShareLinkRow) {
  const { workspaceId, createdBy } = link;
  if (!createdBy) return null;
  const statements = await memberStatements(workspaceId, createdBy);
  if (!statements || !satisfies(statements, { customer: ["read", "share"] })) {
    return null;
  }
  const reads = new Set(
    Object.entries(PORTAL_READS)
      .filter(([, required]) => satisfies(statements, required))
      .map(([type]) => type),
  );
  const [hidden, capped] = reads.has("service_job")
    ? await Promise.all([
        hiddenProjectIds(createdBy, workspaceId),
        projectsCappedForUser(createdBy, workspaceId, [JOB_READ]),
      ])
    : [[], []];
  return {
    reads,
    projectsOut: [...new Set([...hidden, ...capped])],
    prices: satisfies(statements, { sales_price: ["read"] }),
  };
}

/**
 * The same 404 as an unknown link when the customer is gone or inactive, or
 * the person who made the link may no longer share it.
 */
export async function portalScope(link: ShareLinkRow): Promise<PortalScope> {
  const { workspaceId, recordId } = link;
  const [[customer], sales, service, maker] = await Promise.all([
    db
      .select({ id: customerTable.id, name: customerTable.name })
      .from(customerTable)
      .where(
        and(
          eq(customerTable.id, recordId),
          eq(customerTable.workspaceId, workspaceId),
          ne(customerTable.status, "inactive"),
        ),
      )
      .limit(1),
    isSalesAppOn(workspaceId),
    isWorkspaceAppEnabled(workspaceId, SERVICE_APP_KEY),
    makerReach(link),
  ]);
  if (!customer || !maker) throw shareLinkUnavailable();
  return {
    workspaceId,
    customerId: customer.id,
    customerName: customer.name,
    prices: link.showPrices && maker.prices,
    sales,
    service,
    maker: { reads: maker.reads, projectsOut: maker.projectsOut },
  };
}

/**
 * A link to one order or one job, opened again: may the person who made it
 * still do what making it needed? Their rights are read now, every time, so
 * a link stops (the neutral 404) as soon as they leave, lose the right, or
 * the job's project goes out of their sight. A link nobody made opens
 * nothing.
 */
export async function makerStillMay(
  link: Pick<ShareLinkRow, "workspaceId" | "createdBy">,
  needed: PermissionMap,
  projectId?: string | null,
): Promise<boolean> {
  const { workspaceId, createdBy } = link;
  if (!createdBy) return false;
  const statements = await memberStatements(workspaceId, createdBy);
  if (!statements || !satisfies(statements, needed)) return false;
  if (!projectId) return true;
  const [hidden, capped] = await Promise.all([
    hiddenProjectIds(createdBy, workspaceId),
    projectsCappedForUser(createdBy, workspaceId, [needed]),
  ]);
  return !hidden.includes(projectId) && !capped.includes(projectId);
}

/** Prices on a single record's link: the link says so, and its maker still sees them. */
export async function makerShowsPrices(
  link: Pick<ShareLinkRow, "workspaceId" | "createdBy" | "showPrices">,
): Promise<boolean> {
  return (
    link.showPrices && (await makerStillMay(link, { sales_price: ["read"] }))
  );
}
