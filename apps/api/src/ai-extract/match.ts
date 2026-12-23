import {
  and,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type { Context } from "hono";
import { type InternalApi, internalApi } from "../ai-build/dispatch";
import db from "../database";
import {
  customerItemTable,
  customerTable,
  type DocumentReadingKind,
  itemTable,
  lotTable,
  supplierItemTable,
  supplierTable,
  unitTable,
} from "../database/schema";
import { stockItemLabel } from "../inventory/catalog";
import { maySeePrices } from "../purchasing/platform";
import { maySeeSalesPrices } from "../sales/platform";
import { escapeLikePattern } from "../search/like-pattern";
import { nameKey, taxKey } from "../supplier/names";
import { workspacePermissionChecker } from "../utils/require-workspace-permission";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { KINDS, type PartyType } from "./kinds";
import type { DocumentAnswer, ReadLine, ReadValue } from "./reading";
import {
  codeKey,
  mostAlike,
  nameSimilarity,
  similarity,
  words,
} from "./similar";

// Which existing records a document is about. Code matches first, by number,
// tax ID, email address and name; everything else is a short list to pick
// from. Every record comes through a right the caller holds: orders and
// quotes through their own API routes, so hidden projects stay hidden.

const MAX_CANDIDATES = 8;
const MAX_ORDERS = 50;
/** Lines whose description is searched for; the rest are picked by hand. */
const MAX_SEARCHED_LINES = 60;

/** exact: found by code. suggested: a proposal to check. */
export type MatchSource = "exact" | "suggested" | null;

export type PartyMatch = {
  id: string;
  number: string;
  name: string;
  currency: string | null;
};
export type ItemMatch = {
  id: string;
  number: string;
  name: string;
  unit: string;
};
export type OrderLineMatch = {
  id: string;
  itemId: string | null;
  itemNumber: string | null;
  description: string;
  partNumber: string | null;
  quantity: string;
  /** Still to come; null where that has no meaning. */
  outstanding: string | null;
  /** The quantities a request asks prices for. */
  quantities: string[];
  /** Null when there is none or the caller may not see it. */
  unitPrice: string | null;
  unit: string | null;
};
export type OrderMatch = {
  id: string;
  number: string;
  /** purchase_order, or supplier_quote for the answer to a request. */
  type: "purchase_order" | "supplier_quote";
  status: string;
  title: string | null;
  partyId: string;
  partyName: string;
  currency: string;
  projectId: string | null;
  lines: OrderLineMatch[];
};
export type LineMatch = {
  source: MatchSource;
  itemId: string | null;
  orderLineId: string | null;
  items: ItemMatch[];
  /** Ids of the order's lines, likeliest first. */
  orderLineIds: string[];
};
export type LotMatch = {
  id: string;
  number: string;
  supplierLot: string | null;
  itemNumber: string;
  itemName: string;
  /** The document's row that names it, or null. */
  line: number | null;
};
export type DocumentMatch = {
  party: {
    type: PartyType;
    id: string | null;
    source: MatchSource;
    candidates: PartyMatch[];
  };
  order: {
    id: string | null;
    source: MatchSource;
    candidates: Pick<
      OrderMatch,
      "id" | "number" | "type" | "status" | "title"
    >[];
    details: OrderMatch | null;
  };
  lines: LineMatch[];
  lots: LotMatch[];
  /** False: the prices of the document stay out of the review and the draft. */
  prices: boolean;
};

/** What the model picked among candidates it was given. */
export type Picks = {
  party: string | null;
  /** Row index to an item id or an order line id. */
  lines: Record<string, string>;
};
export const NO_PICKS: Picks = { party: null, lines: {} };

export type MatchCaller = {
  c: Context;
  workspaceId: string;
  api: InternalApi;
  can: (permission: Record<string, string[]>) => boolean;
};

export async function matchCaller(c: Context): Promise<MatchCaller> {
  return {
    c,
    workspaceId: c.get("workspaceId") as string,
    api: internalApi(c),
    can: await workspacePermissionChecker(c),
  };
}

/** Whether the caller may see and save the prices of this kind's drafts. */
export const seesPrices = (c: Context, kind: DocumentReadingKind) =>
  KINDS[kind].party === "customer" ? maySeeSalesPrices(c) : maySeePrices(c);

const textOf = (values: readonly ReadValue[], key: string) =>
  values.find((value) => value.key === key)?.value ?? null;

/** What the row is about, as one text to compare names with. */
export const lineText = (line: ReadLine) =>
  ["our_part_number", "part_number", "description", "revision", "note"]
    .flatMap((key) => textOf(line.cells, key) ?? [])
    .join(" ");

type PartyRow = PartyMatch & { taxId: string | null; email: string | null };

async function loadParties(
  caller: MatchCaller,
  type: PartyType,
): Promise<PartyRow[]> {
  if (
    !caller.can(
      type === "supplier" ? { supplier: ["read"] } : { customer: ["read"] },
    )
  ) {
    return [];
  }
  const table = type === "supplier" ? supplierTable : customerTable;
  return db
    .select({
      id: table.id,
      number: table.number,
      name: table.name,
      currency: table.currency,
      taxId: table.taxId,
      email: table.email,
    })
    .from(table)
    .where(eq(table.workspaceId, caller.workspaceId));
}

const single = <T>(entries: readonly T[]): T | null =>
  entries.length === 1 ? (entries[0] ?? null) : null;

/** Tax ID, then email address, then name; two that fit are a choice. */
export function matchParty(
  answer: Pick<DocumentAnswer, "fields">,
  parties: readonly PartyRow[],
): { exact: PartyRow | null; candidates: PartyRow[] } {
  const name = textOf(answer.fields, "party_name");
  const tax = taxKey(textOf(answer.fields, "party_tax_id"));
  const email = textOf(answer.fields, "party_email")?.toLowerCase() ?? null;
  const equal = [
    tax ? parties.filter((party) => taxKey(party.taxId) === tax) : [],
    email
      ? parties.filter((party) => party.email?.trim().toLowerCase() === email)
      : [],
    name && nameKey(name)
      ? parties.filter((party) => nameKey(party.name) === nameKey(name))
      : [],
  ];
  const exact = equal.reduce<PartyRow | null>(
    (found, group) => found ?? single(group),
    null,
  );
  const alike = name
    ? mostAlike(
        parties,
        (party) => nameSimilarity(name, party.name),
        MAX_CANDIDATES,
      )
    : [];
  return {
    exact,
    candidates: [...new Set([...equal.flat(), ...alike])].slice(
      0,
      MAX_CANDIDATES,
    ),
  };
}

type OrderDetail = {
  id: string;
  number: string;
  status: string;
  supplier: { id: string; name: string };
  currency: string;
  project: { id: string } | null;
  lines: {
    id: string;
    item: { id: string; number: string; name: string; unitCode: string } | null;
    description: string;
    supplierPartNumber: string | null;
    quantity: string;
    outstandingQuantity: string;
    unitCode: string | null;
    unitPrice: string | null;
  }[];
};
type QuoteDetail = {
  id: string;
  number: string;
  status: string;
  supplier: { id: string; name: string };
  rfq: { number: string; title: string } | null;
  currency: string;
  lines: {
    id: string;
    item: { id: string; number: string } | null;
    description: string;
    supplierPartNumber: string | null;
    unitCode: string | null;
    prices: { quantity: string }[];
  }[];
};

/** The statuses a document of this kind can still belong to. */
const ORDER_STATUSES: Partial<Record<DocumentReadingKind, readonly string[]>> =
  {
    supplier_bill: ["released", "partially_received", "received", "closed"],
    packing_slip: ["released", "partially_received"],
  };
const ANSWERABLE = ["draft", "requested", "submitted"];

type OrderCandidate = DocumentMatch["order"]["candidates"][number] & {
  numbers: string[];
};

async function orderCandidates(
  caller: MatchCaller,
  kind: DocumentReadingKind,
  partyId: string | null,
  printed: string | null,
): Promise<OrderCandidate[]> {
  const base = `/purchasing/${caller.workspaceId}`;
  const query = new URLSearchParams({ limit: String(MAX_ORDERS) });
  // Without a supplier, the order's number may still say whose it is.
  if (partyId) query.set("supplierId", partyId);
  else if (!printed) return [];
  if (kind === "supplier_quote") {
    if (!partyId) return [];
    query.set("status", "open");
    const listed = await caller.api<{
      quotes: {
        id: string;
        number: string;
        status: string;
        rfq: { number: string; title: string } | null;
      }[];
    }>("GET", `${base}/quotes?${query}`);
    if (!listed.ok) return [];
    return listed.data.quotes.flatMap(({ id, number, status, rfq }) =>
      rfq && ANSWERABLE.includes(status)
        ? [
            {
              id,
              number,
              status,
              type: "supplier_quote" as const,
              title: `${rfq.number} ${rfq.title}`,
              numbers: [number, rfq.number],
            },
          ]
        : [],
    );
  }
  const statuses = ORDER_STATUSES[kind];
  if (
    !statuses ||
    !(await isWorkspaceAppEnabled(caller.workspaceId, "purchasing"))
  ) {
    return [];
  }
  query.set("status", statuses.join(","));
  if (!partyId && printed) query.set("q", printed);
  const listed = await caller.api<{
    orders: { id: string; number: string; status: string }[];
  }>("GET", `${base}/orders?${query}`);
  if (!listed.ok) return [];
  return listed.data.orders.map(({ id, number, status }) => ({
    id,
    number,
    status,
    type: "purchase_order" as const,
    title: null,
    numbers: [number],
  }));
}

/** An order or request answer with its lines, or null for no access. */
export async function loadOrder(
  caller: MatchCaller,
  kind: DocumentReadingKind,
  id: string,
): Promise<OrderMatch | null> {
  const base = `/purchasing/${caller.workspaceId}`;
  const key = encodeURIComponent(id);
  if (kind === "supplier_quote") {
    const quote = await caller.api<QuoteDetail>("GET", `${base}/quotes/${key}`);
    if (!quote.ok || !quote.data.rfq) return null;
    const { data } = quote;
    return {
      id: data.id,
      number: data.number,
      type: "supplier_quote",
      status: data.status,
      title: `${quote.data.rfq.number} ${quote.data.rfq.title}`,
      partyId: data.supplier.id,
      partyName: data.supplier.name,
      currency: data.currency,
      projectId: null,
      lines: data.lines.map((line) => ({
        id: line.id,
        itemId: line.item?.id ?? null,
        itemNumber: line.item?.number ?? null,
        description: line.description,
        partNumber: line.supplierPartNumber,
        quantity: line.prices[0]?.quantity ?? "0",
        outstanding: null,
        quantities: line.prices.map((price) => price.quantity),
        unitPrice: null,
        unit: line.unitCode,
      })),
    };
  }
  if (!ORDER_STATUSES[kind]) return null;
  const order = await caller.api<OrderDetail>("GET", `${base}/orders/${key}`);
  if (!order.ok) return null;
  const { data } = order;
  return {
    id: data.id,
    number: data.number,
    type: "purchase_order",
    status: data.status,
    title: null,
    partyId: data.supplier.id,
    partyName: data.supplier.name,
    currency: data.currency,
    projectId: data.project?.id ?? null,
    lines: data.lines.map((line) => ({
      id: line.id,
      itemId: line.item?.id ?? null,
      itemNumber: line.item?.number ?? null,
      description: line.description,
      partNumber: line.supplierPartNumber,
      quantity: line.quantity,
      outstanding: line.outstandingQuantity,
      quantities: [],
      unitPrice: line.unitPrice,
      unit: line.unitCode ?? line.item?.unitCode ?? null,
    })),
  };
}

const itemFields = {
  id: itemTable.id,
  number: itemTable.number,
  revision: itemTable.revision,
  name: itemTable.name,
  unit: unitTable.code,
};
type ItemRow = {
  id: string;
  number: string;
  revision: string;
  name: string;
  unit: string;
};
const toItem = ({ revision, ...item }: ItemRow): ItemMatch => ({
  ...item,
  number: stockItemLabel({ number: item.number, revision }),
});

const usableItem = (workspaceId: string) =>
  and(
    eq(itemTable.workspaceId, workspaceId),
    eq(itemTable.active, true),
    eq(itemTable.isCurrentRevision, true),
  );

/** Equal without case and punctuation, like `codeKey`. */
const keyOf = (column: SQL.Aliased | typeof itemTable.number) =>
  sql<string>`regexp_replace(lower(${column}), '[^[:alnum:]]+', '', 'g')`;

async function itemsByNumber(workspaceId: string, keys: readonly string[]) {
  const found = new Map<string, ItemRow[]>();
  if (keys.length === 0) return found;
  const rows = await db
    .select({ ...itemFields, key: keyOf(itemTable.number) })
    .from(itemTable)
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(
      and(usableItem(workspaceId), inArray(keyOf(itemTable.number), [...keys])),
    );
  for (const { key, ...row } of rows) {
    found.set(key, [...(found.get(key) ?? []), row]);
  }
  return found;
}

/** The items a supplier or customer has a number of its own for. */
async function partyItems(
  workspaceId: string,
  type: PartyType,
  partyId: string | null,
): Promise<(ItemRow & { partNumber: string | null })[]> {
  if (!partyId) return [];
  if (type === "supplier") {
    return db
      .select({
        ...itemFields,
        partNumber: supplierItemTable.supplierPartNumber,
      })
      .from(supplierItemTable)
      .innerJoin(itemTable, eq(itemTable.id, supplierItemTable.itemId))
      .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
      .where(
        and(
          usableItem(workspaceId),
          eq(supplierItemTable.supplierId, partyId),
          eq(supplierItemTable.active, true),
        ),
      );
  }
  return db
    .select({ ...itemFields, partNumber: customerItemTable.partNumber })
    .from(customerItemTable)
    .innerJoin(itemTable, eq(itemTable.id, customerItemTable.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(
      and(
        usableItem(workspaceId),
        eq(customerItemTable.customerId, partyId),
        isNotNull(customerItemTable.partNumber),
      ),
    );
}

async function searchItems(workspaceId: string, text: string) {
  const parts = words(text)
    .filter((word) => word.length > 2)
    .sort((a, b) => b.length - a.length)
    .slice(0, 6);
  if (parts.length === 0) return [];
  const hit = (word: string) => {
    const like = `%${escapeLikePattern(word)}%`;
    return or(
      ilike(itemTable.name, like),
      ilike(itemTable.number, like),
    ) as SQL;
  };
  const hits = sql.join(
    parts.map((word) => sql`(case when ${hit(word)} then 1 else 0 end)`),
    sql` + `,
  );
  return db
    .select(itemFields)
    .from(itemTable)
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(and(usableItem(workspaceId), or(...parts.map(hit))))
    .orderBy(desc(sql`${hits}`), itemTable.number)
    .limit(40);
}

const NO_LINE: LineMatch = {
  source: null,
  itemId: null,
  orderLineId: null,
  items: [],
  orderLineIds: [],
};

/** Matches a row to one line of the order it belongs to. */
export function matchOrderLine(
  line: ReadLine,
  order: Pick<OrderMatch, "lines">,
): Pick<LineMatch, "source" | "orderLineId" | "orderLineIds"> {
  const part = codeKey(textOf(line.cells, "part_number"));
  const ours = codeKey(textOf(line.cells, "our_part_number"));
  const keys = [part, ours].filter(Boolean);
  const byNumber = order.lines.filter(
    (entry) =>
      (part && codeKey(entry.partNumber) === part) ||
      keys.includes(codeKey(entry.itemNumber) || "-"),
  );
  const description = codeKey(textOf(line.cells, "description"));
  const byText =
    description.length > 5
      ? order.lines.filter(
          (entry) => codeKey(entry.description) === description,
        )
      : [];
  const exact =
    single(byNumber) ?? (byNumber.length === 0 ? single(byText) : null);
  const text = lineText(line);
  const alike = mostAlike(
    order.lines,
    (entry) =>
      similarity(
        text,
        `${entry.itemNumber ?? ""} ${entry.partNumber ?? ""} ${entry.description}`,
      ),
    MAX_CANDIDATES,
  );
  return {
    source: exact ? "exact" : null,
    orderLineId: exact?.id ?? null,
    orderLineIds: [
      ...new Set([...byNumber, ...byText, ...alike].map((entry) => entry.id)),
    ],
  };
}

async function matchLines(
  caller: MatchCaller,
  lines: readonly ReadLine[],
  party: { type: PartyType; id: string | null },
  order: OrderMatch | null,
): Promise<LineMatch[]> {
  const results: LineMatch[] = lines.map((line) =>
    order ? { ...NO_LINE, ...matchOrderLine(line, order) } : { ...NO_LINE },
  );
  // Lines of an order bring their item with them.
  for (const [index, result] of results.entries()) {
    const own = order?.lines.find((entry) => entry.id === result.orderLineId);
    if (own) results[index] = { ...result, itemId: own.itemId };
  }
  const itemsOn =
    caller.can({ item: ["read"] }) &&
    (await isWorkspaceAppEnabled(caller.workspaceId, "items"));
  if (!itemsOn || order) return results;
  const numbersOf = (line: ReadLine) =>
    ["our_part_number", "part_number"].flatMap(
      (key) => codeKey(textOf(line.cells, key)) || [],
    );
  const [byNumber, known] = await Promise.all([
    itemsByNumber(caller.workspaceId, [...new Set(lines.flatMap(numbersOf))]),
    partyItems(caller.workspaceId, party.type, party.id),
  ]);
  const searched = new Map<string, Promise<ItemRow[]>>();
  return Promise.all(
    lines.map(async (line, index): Promise<LineMatch> => {
      const result = results[index] ?? NO_LINE;
      const part = codeKey(textOf(line.cells, "part_number"));
      const ours = codeKey(textOf(line.cells, "our_part_number"));
      const theirs = part
        ? known.filter((item) => codeKey(item.partNumber) === part)
        : [];
      const exact =
        single(theirs) ??
        single(ours ? (byNumber.get(ours) ?? []) : []) ??
        // Their number may be another part's number here: a proposal only
        // when the names have something in common, below.
        null;
      const text = lineText(line);
      let near: ItemRow[] = [];
      if (!exact && index < MAX_SEARCHED_LINES && text) {
        let search = searched.get(text);
        if (!search) {
          search = searchItems(caller.workspaceId, text);
          searched.set(text, search);
        }
        near = mostAlike(
          [...known, ...(await search)],
          (item) => similarity(text, `${item.number} ${item.name}`),
          MAX_CANDIDATES,
        );
      }
      const items = new Map(
        [
          ...(exact ? [exact] : []),
          ...theirs,
          ...(byNumber.get(ours) ?? []),
          ...(byNumber.get(part) ?? []),
          ...near,
        ].map((item) => [item.id, toItem({ ...item })]),
      );
      return {
        ...result,
        source: exact ? "exact" : null,
        itemId: exact?.id ?? null,
        items: [...items.values()].slice(0, MAX_CANDIDATES),
      };
    }),
  );
}

async function matchLots(
  caller: MatchCaller,
  lines: readonly ReadLine[],
): Promise<LotMatch[]> {
  if (!caller.can({ lot: ["read"] })) return [];
  const byKey = new Map<string, number>();
  for (const [index, line] of lines.entries()) {
    const key = codeKey(textOf(line.cells, "lot_number"));
    if (key && !byKey.has(key)) byKey.set(key, index);
  }
  if (byKey.size === 0) return [];
  const own = sql<string>`regexp_replace(lower(${lotTable.number}), '[^[:alnum:]]+', '', 'g')`;
  const theirs = sql<string>`regexp_replace(lower(coalesce(${lotTable.supplierLot}, '')), '[^[:alnum:]]+', '', 'g')`;
  const keys = [...byKey.keys()];
  const rows = await db
    .select({
      id: lotTable.id,
      number: lotTable.number,
      supplierLot: lotTable.supplierLot,
      itemNumber: itemTable.number,
      revision: itemTable.revision,
      itemName: itemTable.name,
      own,
      theirs,
    })
    .from(lotTable)
    .innerJoin(itemTable, eq(itemTable.id, lotTable.itemId))
    .where(
      and(
        eq(lotTable.workspaceId, caller.workspaceId),
        or(inArray(own, keys), inArray(theirs, keys)),
      ),
    )
    .orderBy(desc(lotTable.createdAt))
    .limit(50);
  return rows.map((row) => ({
    id: row.id,
    number: row.number,
    supplierLot: row.supplierLot,
    itemNumber: stockItemLabel({
      number: row.itemNumber,
      revision: row.revision,
    }),
    itemName: row.itemName,
    line: byKey.get(row.theirs) ?? byKey.get(row.own) ?? null,
  }));
}

/**
 * Everything the review can offer for one reading. `partyId` and `orderId`
 * are the person's own choices ("" for none); left out, the document's.
 */
export async function matchDocument(
  caller: MatchCaller,
  kind: DocumentReadingKind,
  answer: DocumentAnswer,
  chosen: { partyId?: string; orderId?: string },
  picks: Picks = NO_PICKS,
): Promise<DocumentMatch> {
  const spec = KINDS[kind];
  const printed = textOf(answer.fields, "order_number");
  const [parties, prices] = await Promise.all([
    loadParties(caller, spec.party),
    seesPrices(caller.c, kind),
  ]);
  const matched = matchParty(answer, parties);
  const partyOf = (id: string | null | undefined) =>
    parties.find((party) => party.id === id) ?? null;
  let party =
    chosen.partyId === undefined ? matched.exact : partyOf(chosen.partyId);
  let partySource: MatchSource = party ? "exact" : null;

  const candidates = await orderCandidates(
    caller,
    kind,
    party?.id ?? null,
    printed,
  );
  const printedKeys = (printed ?? "").split(/[\s,;/]+/).map(codeKey);
  const named = candidates.filter((order) =>
    order.numbers.some((number) => printedKeys.includes(codeKey(number))),
  );
  let orderId = single(named)?.id ?? null;
  let orderSource: MatchSource = orderId ? "exact" : null;
  // One request waits for this supplier: most likely this is its answer.
  if (!orderId && kind === "supplier_quote") {
    const waiting = single(candidates.filter((o) => o.status === "requested"));
    if (waiting) [orderId, orderSource] = [waiting.id, "suggested"];
  }
  if (chosen.orderId !== undefined) {
    orderId = chosen.orderId || null;
    orderSource = orderId ? "exact" : null;
  }
  const details = orderId ? await loadOrder(caller, kind, orderId) : null;
  if (!details) [orderId, orderSource] = [null, null];
  if (details && chosen.partyId === undefined && !party) {
    party = partyOf(details.partyId);
    partySource = party ? "exact" : null;
  }
  // Another supplier's order can't carry this one's lines.
  const usable =
    details && (!party || details.partyId === party.id) ? details : null;
  if (!usable) [orderId, orderSource] = [null, null];
  if (chosen.partyId === undefined && !party) {
    const pick = matched.candidates.find((entry) => entry.id === picks.party);
    if (pick) [party, partySource] = [pick, "suggested"];
  }

  const [lines, lots] = await Promise.all([
    kind === "certificate"
      ? answer.lines.map(() => ({ ...NO_LINE }))
      : matchLines(
          caller,
          answer.lines,
          { type: spec.party, id: party?.id ?? null },
          usable,
        ),
    kind === "certificate" ? matchLots(caller, answer.lines) : [],
  ]);
  for (const [index, line] of lines.entries()) {
    const pick = picks.lines[String(index)];
    if (line.source || !pick) continue;
    if (usable && line.orderLineIds.includes(pick)) {
      const own = usable.lines.find((entry) => entry.id === pick);
      lines[index] = {
        ...line,
        source: "suggested",
        orderLineId: pick,
        itemId: own?.itemId ?? null,
      };
    } else if (line.items.some((item) => item.id === pick)) {
      lines[index] = { ...line, source: "suggested", itemId: pick };
    }
  }
  const shown = party
    ? [party, ...matched.candidates.filter((entry) => entry.id !== party?.id)]
    : matched.candidates;
  return {
    party: {
      type: spec.party,
      id: party?.id ?? null,
      source: partySource,
      candidates: shown.map(({ id, number, name, currency }) => ({
        id,
        number,
        name,
        currency,
      })),
    },
    order: {
      id: orderId,
      source: orderSource,
      candidates: candidates.map(({ numbers: _numbers, ...order }) => order),
      details: usable,
    },
    lines,
    lots,
    prices,
  };
}
