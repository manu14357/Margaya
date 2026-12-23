import { and, eq, sql } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { loadCompanyProfile } from "../company-profile/service";
import {
  announceCustomer,
  cleanCustomerFields,
  duplicateProblems,
  insertCustomer,
  lockCustomer,
} from "../customer/customers";
import { insertContact } from "../customer/parts";
import type { CustomerRow } from "../customer/service";
import { CUSTOMER_EVENTS } from "../customer/types";
import db from "../database";
import { customerContactTable, intakeItemTable } from "../database/schema";
import { acceptIntakeItem } from "../intake/controllers/accept-intake-item";
import { createSalesQuote } from "../sales-quote/service";
import { bad, cleanEmail, cleanLine } from "../supplier/clean";
import { landingColumns, openToNewTasks } from "../task/landing";
import { entryColumn, PLANNED_STATUS } from "../task/scope";
import { assertPreflight } from "../utils/posting";
import { writablePipeline, writeOpportunity } from "./pipeline";
import { publishSalesChange } from "./platform";
import { SALES_OPPORTUNITY_RECORD_TYPE } from "./types";

// A request that came in by form or email becomes a deal: the request is
// accepted into the pipeline, its sender becomes a customer (or the contact of
// one), and a draft quote can start right away. All of it or nothing.

const REQUEST_GONE = "Request not found";

export type FromRequestInput = {
  taskId: string;
  /** An existing customer, or a new one by name. */
  customerId?: string | null;
  newCustomer?: { name: string; email?: string | null; phone?: string | null };
  /** The sender's name, for the contact. */
  contactName?: string | null;
  createQuote?: boolean;
  acknowledgedWarnings?: string[];
};

/**
 * The route checked intake:triage in the workspace, sales_quote:create, and
 * customer:create (new customer) or customer:update (a new contact).
 */
export async function opportunityFromRequest(
  c: Context,
  input: {
    workspaceId: string;
    userId: string;
    hidden: readonly string[];
    /** Whether a new contact may be saved at a known customer. */
    mayAddContact: boolean;
  },
  body: FromRequestInput,
): Promise<{ taskId: string; customerId: string; quoteId: string | null }> {
  const { workspaceId, userId } = input;
  if (Boolean(body.customerId) === Boolean(body.newCustomer)) {
    bad("Choose a customer, or name a new one");
  }
  const project = await writablePipeline(c, workspaceId, input.hidden, {
    intake: ["triage"],
  });
  const [item] = await db
    .select({
      id: intakeItemTable.id,
      taskId: intakeItemTable.taskId,
      email: sql<
        string | null
      >`coalesce(${intakeItemTable.submitterEmail}, ${intakeItemTable.reporterEmail})`,
      name: intakeItemTable.submitterName,
    })
    .from(intakeItemTable)
    .where(
      and(
        eq(intakeItemTable.taskId, body.taskId),
        eq(intakeItemTable.projectId, project.id),
      ),
    )
    .limit(1);
  if (!item) throw new HTTPException(404, { message: REQUEST_GONE });

  const columns = await landingColumns(db, project.id);
  const stage = entryColumn(columns.filter(openToNewTasks));
  const steps: Array<() => unknown> = [];
  let made: CustomerRow | null = null;
  let customerId = "";
  let quoteId: string | null = null;

  await acceptIntakeItem({
    itemId: item.id,
    projectId: project.id,
    workspaceId,
    userId,
    status: stage?.slug ?? PLANNED_STATUS,
    within: async (tx, task) => {
      const email = cleanEmail(body.newCustomer?.email ?? item.email, "email");
      const contactName =
        cleanLine(body.contactName ?? item.name, "contactName", 200) ?? null;
      let customer: CustomerRow;
      let contactId: string | null = null;
      if (body.newCustomer) {
        const fields = cleanCustomerFields({
          name: body.newCustomer.name,
          email,
          phone: body.newCustomer.phone ?? null,
        });
        const name = fields.name ?? bad("newCustomer.name: required");
        assertPreflight(
          await duplicateProblems(tx, workspaceId, { ...fields, name }),
          body.acknowledgedWarnings,
        );
        customer = await insertCustomer(tx, {
          workspaceId,
          userId,
          fields: {
            ...fields,
            name,
            currency: (await loadCompanyProfile(tx, workspaceId)).currency,
          },
          status: "prospect",
          source: "request",
        });
        made = customer;
      } else {
        customer = await lockCustomer(tx, workspaceId, body.customerId ?? "");
        const [known] = email
          ? await tx
              .select({ id: customerContactTable.id })
              .from(customerContactTable)
              .where(
                and(
                  eq(customerContactTable.customerId, customer.id),
                  sql`lower(${customerContactTable.email}) = ${email.toLowerCase()}`,
                ),
              )
              .limit(1)
          : [];
        contactId = known?.id ?? null;
      }
      if (!contactId && contactName && (made || input.mayAddContact)) {
        const contact = await insertContact(tx, customer, {
          name: contactName,
          email,
        });
        contactId = contact.id;
      }
      await writeOpportunity(tx, {
        workspaceId,
        taskId: task.id,
        userId,
        facts: { customerId: customer.id, contactId },
      });
      if (body.createQuote) {
        const quote = await createSalesQuote(
          { tx, afterCommit: (step) => steps.push(step) },
          {
            workspaceId,
            userId,
            customerId: customer.id,
            ...(contactId ? { contactId } : {}),
            opportunityTaskId: task.id,
            requestTaskId: task.id,
            acknowledgedWarnings: body.acknowledgedWarnings,
          },
        );
        quoteId = quote.id;
      }
      customerId = customer.id;
    },
  });

  if (made) await announceCustomer(CUSTOMER_EVENTS.created, made, userId);
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      console.error("After a request became an opportunity:", error);
    }
  }
  await publishSalesChange({
    workspaceId,
    recordType: SALES_OPPORTUNITY_RECORD_TYPE,
    recordId: body.taskId,
    projectId: project.id,
  });
  return { taskId: body.taskId, customerId, quoteId };
}
