import type { SalesInvoiceStatus } from "../database/schema";
import { allowedActions, defineStatusMachine } from "../utils/posting";

// draft → sent → paid, or voided. Only a draft can be changed or deleted; a
// paid invoice is marked unpaid before it can be voided. Copying is always
// possible and has a route of its own.

const write = { sales_invoice: ["update"] };
const send = { sales_invoice: ["send"] };

export const invoiceMachine = defineStatusMachine<
  SalesInvoiceStatus,
  "edit" | "delete" | "send" | "email" | "pay" | "unpay" | "void"
>({
  name: "sales_invoice",
  states: ["draft", "sent", "paid", "voided"],
  groups: { open: ["sent"], done: ["paid", "voided"] },
  actions: {
    edit: { from: ["draft"], to: "draft", permission: write },
    delete: { from: ["draft"], to: "draft", permission: write },
    // Marks it as sent, however it got there.
    send: { from: ["draft"], to: "sent", permission: send },
    email: { from: ["draft", "sent", "paid"], to: "sent", permission: send },
    pay: { from: ["sent"], to: "paid", permission: send },
    unpay: { from: ["paid"], to: "sent", permission: send },
    void: { from: ["sent"], to: "voided", permission: send },
  },
});
export type InvoiceAction = keyof typeof invoiceMachine.actions;

export function invoiceActions(
  status: SalesInvoiceStatus,
  can: (permission: Record<string, string[]>) => boolean,
): InvoiceAction[] {
  return allowedActions(invoiceMachine, status, can);
}

/** Sent, not paid, and its day has passed in the workspace. A credit note is never late. */
export function isOverdue(
  invoice: { status: SalesInvoiceStatus; dueDate: string; kind?: string },
  today: string,
): boolean {
  return (
    invoice.kind !== "credit_note" &&
    invoice.status === "sent" &&
    invoice.dueDate < today
  );
}
