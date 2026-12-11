import type {
  InventoryDocumentKind,
  InventoryDocumentStatus,
} from "../database/schema";
import {
  allowedActions,
  defineStatusMachine,
} from "../utils/posting/status-machine";

// The life of a stock document.
//
// draft -> posted, for most. An adjustment an approval policy covers goes
// draft -> in_approval -> posted. `in_transit` is a transfer that started
// and is not finished: between sites, stock that left the first one and has
// not all arrived; inside a site, a list of moves of which some are done.
// A posted or started document is never edited or deleted: it is voided, or
// one of its lines is corrected.

export const documentMachine = defineStatusMachine<
  InventoryDocumentStatus,
  DocumentStatusAction
>({
  name: "inventory_document",
  states: ["draft", "in_approval", "in_transit", "posted", "voided"],
  groups: {
    open: ["draft", "in_approval", "in_transit"],
    done: ["posted", "voided"],
  },
  actions: {
    edit: { from: ["draft"], to: "draft" },
    delete: { from: ["draft"], to: "draft" },
    submit: { from: ["draft"], to: "in_approval" },
    withdraw: { from: ["in_approval"], to: "draft" },
    post: { from: ["draft", "in_approval", "in_transit"], to: "posted" },
    ship: { from: ["draft"], to: "in_transit" },
    receive: { from: ["in_transit"], to: "posted" },
    close_transit: { from: ["in_transit"], to: "posted" },
    pick: { from: ["draft", "in_transit"], to: "in_transit" },
    undo_line: { from: ["in_transit", "posted"], to: "in_transit" },
    finish: { from: ["in_transit"], to: "posted" },
    correct: { from: ["posted"], to: "posted" },
    put_away: { from: ["posted"], to: "posted" },
    void: { from: ["in_transit", "posted"], to: "voided" },
  },
});

export type DocumentStatusAction =
  | "edit"
  | "delete"
  | "submit"
  | "withdraw"
  | "post"
  | "ship"
  | "receive"
  | "close_transit"
  | "pick"
  | "undo_line"
  | "finish"
  | "correct"
  | "put_away"
  | "void";

export type DocumentRights = { move: boolean; adjust: boolean };

export type DocumentFacts = {
  kind: InventoryDocumentKind;
  status: InventoryDocumentStatus;
  siteTransfer: boolean;
  lineCount: number;
  /** An active approval policy covers the document. */
  needsApproval: boolean;
  approval: "pending" | "approved" | "other" | null;
  /** Lines of a started transfer not moved yet, and those moved. */
  openLines: number;
  movedLines: number;
  /**
   * Only a void takes it back: a put-away, or a site transfer closed with
   * stock sent back or written off.
   */
  wholeOnly: boolean;
  /** A line of a receipt still has passed stock to put away. */
  canPutAway: boolean;
};

/** Who may write a document of this kind at all. */
export function mayWrite(
  kind: InventoryDocumentKind,
  rights: DocumentRights,
): boolean {
  return kind === "adjustment" ? rights.adjust : rights.move;
}

/**
 * The moves the caller may make now. The controllers check the same things
 * again under the document's lock; this only decides which buttons show.
 */
export function documentActions(
  facts: DocumentFacts,
  rights: DocumentRights,
): DocumentStatusAction[] {
  const { kind, status, siteTransfer } = facts;
  const write = mayWrite(kind, rights);
  const inSite = kind === "transfer" && !siteTransfer;
  return allowedActions(documentMachine, status).filter((action) => {
    switch (action) {
      case "edit":
      case "delete":
        return write;
      case "submit":
        return write && facts.needsApproval && facts.lineCount > 0;
      case "withdraw":
        return write;
      case "post":
        if (!write || siteTransfer || facts.lineCount === 0) return false;
        if (status === "in_transit") return facts.openLines > 0;
        return !facts.needsApproval || facts.approval === "approved";
      case "ship":
        return write && siteTransfer && facts.lineCount > 0;
      case "receive":
      case "close_transit":
        return write && siteTransfer;
      case "pick":
        return write && inSite && facts.openLines > 0;
      case "undo_line":
        return (
          write &&
          kind === "transfer" &&
          facts.movedLines > 0 &&
          !facts.wholeOnly
        );
      case "finish":
        return write && inSite && facts.openLines > 0 && facts.movedLines > 0;
      case "correct":
        return rights.adjust && kind !== "transfer";
      case "put_away":
        return rights.move && facts.canPutAway;
      case "void":
        return rights.adjust;
      default:
        return false;
    }
  });
}
