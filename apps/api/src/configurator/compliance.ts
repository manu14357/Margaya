import { roundDecimal } from "@margaya/apps";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  COMPLIANCE_REGULATIONS,
  type ComplianceRegulation,
  type ComplianceStatus,
  complianceDeclarationSubstanceTable,
  complianceDeclarationTable,
  complianceSubstanceTable,
  itemTable,
  supplierItemTable,
  supplierTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { ItemRow } from "../item/items";
import { type BomNode, explodeBom } from "../item-method/explode";
import { CSV_BOM, csvLine } from "../task-export/encoders/csv";
import {
  CONFIGURATOR_EVENTS,
  MAX_LABEL,
  MAX_SUBSTANCES,
  MAX_TEXT,
} from "./types";

// Compliance: substances of concern per regulation (RoHS, REACH, conflict
// minerals) and declarations for an item, a supplier (everything it
// supplies) or a supplier's item. The report walks the BOM of a finished
// item: each part takes its own declaration, else its suppliers' item
// declarations, else their supplier-wide ones, else "unknown"; a made part
// is never better than its worst component. Worst first: not compliant,
// unknown, exempt, compliant.

/** All of it. */
const MAX_PPM = 1_000_000;

const RANK: Record<ComplianceStatus, number> = {
  not_compliant: 3,
  unknown: 2,
  exempt: 1,
  compliant: 0,
};

export function worstStatus(
  statuses: readonly ComplianceStatus[],
): ComplianceStatus {
  let worst: ComplianceStatus = "compliant";
  for (const status of statuses) if (RANK[status] > RANK[worst]) worst = status;
  return statuses.length === 0 ? "unknown" : worst;
}

function bad(message: string): never {
  throw new HTTPException(400, { message });
}

const clean = (
  value: string | null | undefined,
  field: string,
  max = MAX_TEXT,
) => {
  const text = value?.trim() || null;
  if (text && text.length > max) bad(`${field}: at most ${max} characters`);
  return text;
};

// --- substances ---------------------------------------------------------------

export async function listSubstances(workspaceId: string) {
  return db
    .select({
      id: complianceSubstanceTable.id,
      regulation: complianceSubstanceTable.regulation,
      name: complianceSubstanceTable.name,
      casNumber: complianceSubstanceTable.casNumber,
      note: complianceSubstanceTable.note,
      archivedAt: complianceSubstanceTable.archivedAt,
    })
    .from(complianceSubstanceTable)
    .where(eq(complianceSubstanceTable.workspaceId, workspaceId))
    .orderBy(
      asc(complianceSubstanceTable.regulation),
      asc(complianceSubstanceTable.name),
    );
}

export async function saveSubstance(
  workspaceId: string,
  userId: string,
  input: {
    substanceId?: string;
    regulation: ComplianceRegulation;
    name: string;
    casNumber?: string | null;
    note?: string | null;
    archived?: boolean;
  },
) {
  const name = clean(input.name, "name", MAX_LABEL);
  if (!name) bad("name: required");
  const casNumber = clean(input.casNumber, "casNumber", 20);
  if (casNumber && !/^\d{2,7}-\d{2}-\d$/.test(casNumber)) {
    bad("casNumber: digits like 7439-92-1");
  }
  const values = {
    regulation: input.regulation,
    name,
    casNumber,
    note: clean(input.note, "note"),
    ...(input.archived === undefined
      ? {}
      : { archivedAt: input.archived ? new Date() : null }),
  };
  try {
    if (input.substanceId) {
      const [row] = await db
        .update(complianceSubstanceTable)
        .set({ ...values, updatedAt: new Date() })
        .where(
          and(
            eq(complianceSubstanceTable.id, input.substanceId),
            eq(complianceSubstanceTable.workspaceId, workspaceId),
          ),
        )
        .returning({ id: complianceSubstanceTable.id });
      if (!row)
        throw new HTTPException(404, { message: "Substance not found" });
    } else {
      const [{ n } = { n: 0 }] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(complianceSubstanceTable)
        .where(eq(complianceSubstanceTable.workspaceId, workspaceId));
      if (n >= MAX_SUBSTANCES) {
        throw new HTTPException(422, {
          message: `A workspace keeps at most ${MAX_SUBSTANCES} substances`,
        });
      }
      await db
        .insert(complianceSubstanceTable)
        .values({ workspaceId, ...values });
    }
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new HTTPException(409, {
        message: "This regulation already has a substance with that name",
      });
    }
    throw error;
  }
  await publishEvent(CONFIGURATOR_EVENTS.substancesChanged, {
    workspaceId,
    userId,
  });
}

export async function deleteSubstance(
  workspaceId: string,
  userId: string,
  substanceId: string,
) {
  const [used] = await db
    .select({ id: complianceDeclarationSubstanceTable.declarationId })
    .from(complianceDeclarationSubstanceTable)
    .where(eq(complianceDeclarationSubstanceTable.substanceId, substanceId))
    .limit(1);
  if (used) {
    throw new HTTPException(409, {
      message: "Declarations name this substance. Archive it instead.",
    });
  }
  const [row] = await db
    .delete(complianceSubstanceTable)
    .where(
      and(
        eq(complianceSubstanceTable.id, substanceId),
        eq(complianceSubstanceTable.workspaceId, workspaceId),
      ),
    )
    .returning({ id: complianceSubstanceTable.id });
  if (!row) throw new HTTPException(404, { message: "Substance not found" });
  await publishEvent(CONFIGURATOR_EVENTS.substancesChanged, {
    workspaceId,
    userId,
  });
}

// --- declarations -------------------------------------------------------------

export type DeclarationInput = {
  regulation: ComplianceRegulation;
  itemId?: string | null;
  supplierId?: string | null;
  status: ComplianceStatus;
  exemption?: string | null;
  validUntil?: string | null;
  documentUrl?: string | null;
  note?: string | null;
  substances?: { substanceId: string; ppm?: string | null }[];
};

const declarationColumns = {
  id: complianceDeclarationTable.id,
  regulation: complianceDeclarationTable.regulation,
  itemId: complianceDeclarationTable.itemId,
  supplierId: complianceDeclarationTable.supplierId,
  supplierName: supplierTable.name,
  status: complianceDeclarationTable.status,
  exemption: complianceDeclarationTable.exemption,
  validUntil: complianceDeclarationTable.validUntil,
  documentUrl: complianceDeclarationTable.documentUrl,
  note: complianceDeclarationTable.note,
  updatedAt: complianceDeclarationTable.updatedAt,
};

async function withSubstances<T extends { id: string }>(rows: T[]) {
  if (rows.length === 0) return [];
  const links = await db
    .select({
      declarationId: complianceDeclarationSubstanceTable.declarationId,
      substanceId: complianceDeclarationSubstanceTable.substanceId,
      name: complianceSubstanceTable.name,
      casNumber: complianceSubstanceTable.casNumber,
      ppm: complianceDeclarationSubstanceTable.ppm,
    })
    .from(complianceDeclarationSubstanceTable)
    .innerJoin(
      complianceSubstanceTable,
      eq(
        complianceSubstanceTable.id,
        complianceDeclarationSubstanceTable.substanceId,
      ),
    )
    .where(
      inArray(
        complianceDeclarationSubstanceTable.declarationId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(complianceSubstanceTable.name));
  return rows.map((row) => ({
    ...row,
    substances: links
      .filter((link) => link.declarationId === row.id)
      .map(({ declarationId: _, ppm, ...link }) => ({
        ...link,
        ppm: ppm === null ? null : roundDecimal(ppm, 3),
      })),
  }));
}

/** An item's own declarations and its suppliers' declarations for it. */
export async function itemDeclarations(item: ItemRow) {
  const rows = await db
    .select(declarationColumns)
    .from(complianceDeclarationTable)
    .leftJoin(
      supplierTable,
      eq(supplierTable.id, complianceDeclarationTable.supplierId),
    )
    .where(eq(complianceDeclarationTable.itemId, item.id))
    .orderBy(
      asc(complianceDeclarationTable.regulation),
      asc(supplierTable.name),
    );
  return withSubstances(rows);
}

/** A supplier's declarations: supplier-wide and per item. */
export async function supplierDeclarations(
  workspaceId: string,
  supplierId: string,
) {
  const rows = await db
    .select({
      ...declarationColumns,
      itemNumber: itemTable.number,
      itemName: itemTable.name,
    })
    .from(complianceDeclarationTable)
    .innerJoin(
      supplierTable,
      eq(supplierTable.id, complianceDeclarationTable.supplierId),
    )
    .leftJoin(itemTable, eq(itemTable.id, complianceDeclarationTable.itemId))
    .where(
      and(
        eq(complianceDeclarationTable.workspaceId, workspaceId),
        eq(complianceDeclarationTable.supplierId, supplierId),
      ),
    )
    .orderBy(asc(complianceDeclarationTable.regulation), asc(itemTable.number));
  return withSubstances(rows);
}

export async function loadDeclaration(
  workspaceId: string,
  declarationId: string,
) {
  const [row] = await db
    .select()
    .from(complianceDeclarationTable)
    .where(
      and(
        eq(complianceDeclarationTable.id, declarationId),
        eq(complianceDeclarationTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** One declaration per regulation and subject: saving again replaces it. */
export async function saveDeclaration(
  workspaceId: string,
  userId: string,
  input: DeclarationInput,
) {
  const itemId = input.itemId || null;
  const supplierId = input.supplierId || null;
  if (!itemId && !supplierId) bad("Name an item, a supplier or both");
  if (itemId) {
    const [item] = await db
      .select({ id: itemTable.id })
      .from(itemTable)
      .where(
        and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
      )
      .limit(1);
    if (!item) throw new HTTPException(404, { message: "Item not found" });
  }
  if (supplierId) {
    const [supplier] = await db
      .select({ id: supplierTable.id })
      .from(supplierTable)
      .where(
        and(
          eq(supplierTable.id, supplierId),
          eq(supplierTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!supplier)
      throw new HTTPException(404, { message: "Supplier not found" });
  }
  const documentUrl = clean(input.documentUrl, "documentUrl", 2000);
  if (documentUrl && !/^https?:\/\//i.test(documentUrl)) {
    bad("documentUrl: a web address starting with http:// or https://");
  }
  if (input.validUntil && !/^\d{4}-\d{2}-\d{2}$/.test(input.validUntil)) {
    bad("validUntil: a date like 2027-06-30");
  }
  const substances = input.substances ?? [];
  if (substances.length > 200) bad("substances: at most 200");
  if (
    new Set(substances.map((entry) => entry.substanceId)).size !==
    substances.length
  ) {
    bad("substances: each substance once");
  }
  for (const entry of substances) {
    if (
      entry.ppm != null &&
      (!/^\d{1,7}(\.\d{1,3})?$/.test(entry.ppm) || Number(entry.ppm) > MAX_PPM)
    ) {
      bad(`ppm: a number from 0 to ${MAX_PPM}, at most 3 decimals`);
    }
  }
  if (substances.length) {
    const known = await db
      .select({ id: complianceSubstanceTable.id })
      .from(complianceSubstanceTable)
      .where(
        and(
          eq(complianceSubstanceTable.workspaceId, workspaceId),
          eq(complianceSubstanceTable.regulation, input.regulation),
          inArray(
            complianceSubstanceTable.id,
            substances.map((entry) => entry.substanceId),
          ),
        ),
      );
    if (known.length !== substances.length) {
      bad("substances: each must be a substance of this regulation");
    }
  }
  const values = {
    status: input.status,
    exemption:
      input.status === "exempt"
        ? clean(input.exemption, "exemption", MAX_LABEL)
        : null,
    validUntil: input.validUntil || null,
    documentUrl,
    note: clean(input.note, "note"),
    declaredBy: userId,
    updatedAt: new Date(),
  };
  const id = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: complianceDeclarationTable.id })
      .from(complianceDeclarationTable)
      .where(
        and(
          eq(complianceDeclarationTable.workspaceId, workspaceId),
          eq(complianceDeclarationTable.regulation, input.regulation),
          itemId
            ? eq(complianceDeclarationTable.itemId, itemId)
            : isNull(complianceDeclarationTable.itemId),
          supplierId
            ? eq(complianceDeclarationTable.supplierId, supplierId)
            : isNull(complianceDeclarationTable.supplierId),
        ),
      )
      .limit(1)
      .for("update");
    let declarationId: string;
    if (existing) {
      declarationId = existing.id;
      await tx
        .update(complianceDeclarationTable)
        .set(values)
        .where(eq(complianceDeclarationTable.id, declarationId));
      await tx
        .delete(complianceDeclarationSubstanceTable)
        .where(
          eq(complianceDeclarationSubstanceTable.declarationId, declarationId),
        );
    } else {
      const [row] = await tx
        .insert(complianceDeclarationTable)
        .values({
          workspaceId,
          regulation: input.regulation,
          itemId,
          supplierId,
          ...values,
        })
        .returning({ id: complianceDeclarationTable.id });
      if (!row) throw new Error("The declaration was not saved");
      declarationId = row.id;
    }
    if (substances.length) {
      await tx.insert(complianceDeclarationSubstanceTable).values(
        substances.map((entry) => ({
          declarationId,
          substanceId: entry.substanceId,
          workspaceId,
          ppm: entry.ppm ?? null,
        })),
      );
    }
    return declarationId;
  });
  await publishEvent(CONFIGURATOR_EVENTS.declarationChanged, {
    workspaceId,
    userId,
    declarationId: id,
    itemId,
    supplierId,
    regulation: input.regulation,
  });
  return id;
}

export async function deleteDeclaration(
  workspaceId: string,
  userId: string,
  declaration: {
    id: string;
    itemId: string | null;
    supplierId: string | null;
    regulation: ComplianceRegulation;
  },
) {
  await db
    .delete(complianceDeclarationTable)
    .where(
      and(
        eq(complianceDeclarationTable.id, declaration.id),
        eq(complianceDeclarationTable.workspaceId, workspaceId),
      ),
    );
  await publishEvent(CONFIGURATOR_EVENTS.declarationChanged, {
    workspaceId,
    userId,
    declarationId: declaration.id,
    itemId: declaration.itemId,
    supplierId: declaration.supplierId,
    regulation: declaration.regulation,
  });
}

// --- the report -----------------------------------------------------------------

export type DeclarationSource =
  | "item"
  | "supplier_item"
  | "supplier"
  | "components"
  | "none";

type Found = {
  status: ComplianceStatus;
  source: DeclarationSource;
  substances: string[];
};

/**
 * Pure: what each part's own declarations say, by the order above. Expired
 * declarations (valid until a day before today) count as unknown.
 */
export function partDeclaration(
  declarations: readonly {
    itemId: string | null;
    supplierId: string | null;
    status: ComplianceStatus;
    validUntil: string | null;
    substances: string[];
  }[],
  itemId: string,
  supplierIds: readonly string[],
  today: string,
): Found {
  const live = (
    status: ComplianceStatus,
    validUntil: string | null,
  ): ComplianceStatus =>
    validUntil && validUntil < today ? "unknown" : status;
  const pick = (
    rows: typeof declarations,
    source: DeclarationSource,
  ): Found | null => {
    if (rows.length === 0) return null;
    return {
      status: worstStatus(rows.map((row) => live(row.status, row.validUntil))),
      source,
      substances: [...new Set(rows.flatMap((row) => row.substances))].sort(),
    };
  };
  return (
    pick(
      declarations.filter((row) => row.itemId === itemId && !row.supplierId),
      "item",
    ) ??
    pick(
      declarations.filter(
        (row) =>
          row.itemId === itemId &&
          row.supplierId &&
          supplierIds.includes(row.supplierId),
      ),
      "supplier_item",
    ) ??
    pick(
      declarations.filter(
        (row) =>
          !row.itemId && row.supplierId && supplierIds.includes(row.supplierId),
      ),
      "supplier",
    ) ?? { status: "unknown", source: "none", substances: [] }
  );
}

export type ReportNode = Pick<
  BomNode,
  | "key"
  | "parentKey"
  | "level"
  | "itemId"
  | "number"
  | "revision"
  | "name"
  | "hasChildren"
> & {
  status: ComplianceStatus;
  source: DeclarationSource;
  substances: string[];
};

/**
 * Pure: rolls statuses up from the leaves. A node with children is its own
 * declaration (if any) and its children, the worst of them.
 */
export function rollUp(
  nodes: readonly (Omit<ReportNode, "status" | "source" | "substances"> & {
    own: Found;
  })[],
): ReportNode[] {
  const children = new Map<string | null, typeof nodes>();
  for (const node of nodes) {
    const list = children.get(node.parentKey) ?? [];
    children.set(node.parentKey, [...list, node]);
  }
  const done = new Map<string, ReportNode>();
  const visit = (node: (typeof nodes)[number]): ReportNode => {
    const known = done.get(node.key);
    if (known) return known;
    const kids = (children.get(node.key) ?? []).map(visit);
    const { own, ...rest } = node;
    let result: ReportNode;
    if (kids.length === 0) {
      result = { ...rest, ...own };
    } else {
      const statuses = kids.map((kid) => kid.status);
      if (own.source !== "none") statuses.push(own.status);
      result = {
        ...rest,
        status: worstStatus(statuses),
        source: own.source === "none" ? "components" : own.source,
        substances: [
          ...new Set([
            ...own.substances,
            ...kids.flatMap((kid) => kid.substances),
          ]),
        ].sort(),
      };
    }
    done.set(node.key, result);
    return result;
  };
  return nodes.map(visit);
}

export async function complianceReport(item: ItemRow, today: string) {
  const explosion = await explodeBom(item.workspaceId, item.id, {
    depth: 20,
    maxNodes: 2000,
  });
  const itemIds = [
    item.id,
    ...new Set(explosion.nodes.map((node) => node.itemId)),
  ];
  const supplierRows = await db
    .select({
      itemId: supplierItemTable.itemId,
      supplierId: supplierItemTable.supplierId,
    })
    .from(supplierItemTable)
    .where(
      and(
        inArray(supplierItemTable.itemId, itemIds),
        eq(supplierItemTable.active, true),
      ),
    );
  const suppliersOf = new Map<string, string[]>();
  for (const row of supplierRows) {
    suppliersOf.set(row.itemId, [
      ...(suppliersOf.get(row.itemId) ?? []),
      row.supplierId,
    ]);
  }
  const supplierIds = [...new Set(supplierRows.map((row) => row.supplierId))];
  const declarationRows = await db
    .select({
      id: complianceDeclarationTable.id,
      regulation: complianceDeclarationTable.regulation,
      itemId: complianceDeclarationTable.itemId,
      supplierId: complianceDeclarationTable.supplierId,
      status: complianceDeclarationTable.status,
      validUntil: complianceDeclarationTable.validUntil,
    })
    .from(complianceDeclarationTable)
    .where(
      and(
        eq(complianceDeclarationTable.workspaceId, item.workspaceId),
        supplierIds.length
          ? sql`(${inArray(complianceDeclarationTable.itemId, itemIds)} or (${complianceDeclarationTable.itemId} is null and ${inArray(complianceDeclarationTable.supplierId, supplierIds)}))`
          : inArray(complianceDeclarationTable.itemId, itemIds),
      ),
    );
  const substanceRows = declarationRows.length
    ? await db
        .select({
          declarationId: complianceDeclarationSubstanceTable.declarationId,
          name: complianceSubstanceTable.name,
        })
        .from(complianceDeclarationSubstanceTable)
        .innerJoin(
          complianceSubstanceTable,
          eq(
            complianceSubstanceTable.id,
            complianceDeclarationSubstanceTable.substanceId,
          ),
        )
        .where(
          inArray(
            complianceDeclarationSubstanceTable.declarationId,
            declarationRows.map((row) => row.id),
          ),
        )
    : [];
  const namesOf = new Map<string, string[]>();
  for (const row of substanceRows) {
    namesOf.set(row.declarationId, [
      ...(namesOf.get(row.declarationId) ?? []),
      row.name,
    ]);
  }
  const root = {
    key: "root",
    parentKey: null,
    level: 0,
    itemId: item.id,
    number: item.number,
    revision: item.revision,
    name: item.name,
    hasChildren: explosion.nodes.length > 0,
  };
  const regulations = COMPLIANCE_REGULATIONS.map((regulation) => {
    const declarations = declarationRows
      .filter((row) => row.regulation === regulation)
      .map((row) => ({ ...row, substances: namesOf.get(row.id) ?? [] }));
    const own = (itemId: string) =>
      partDeclaration(
        declarations,
        itemId,
        suppliersOf.get(itemId) ?? [],
        today,
      );
    const nodes = rollUp([
      { ...root, own: own(item.id) },
      ...explosion.nodes.map((node) => ({
        key: node.key,
        parentKey: node.parentKey ?? "root",
        level: node.level,
        itemId: node.itemId,
        number: node.number,
        revision: node.revision,
        name: node.name,
        hasChildren: node.hasChildren && !node.cycle,
        own: own(node.itemId),
      })),
    ]);
    const parts = nodes.slice(1);
    return {
      regulation,
      status: nodes[0]?.status ?? ("unknown" as const),
      counts: {
        compliant: parts.filter((node) => node.status === "compliant").length,
        exempt: parts.filter((node) => node.status === "exempt").length,
        notCompliant: parts.filter((node) => node.status === "not_compliant")
          .length,
        unknown: parts.filter((node) => node.status === "unknown").length,
      },
      nodes,
    };
  });
  return {
    itemId: item.id,
    today,
    truncated: explosion.truncated,
    regulations,
  };
}

export const COMPLIANCE_CSV_COLUMNS = [
  "regulation",
  "level",
  "number",
  "revision",
  "name",
  "status",
  "source",
  "substances",
] as const;

export function complianceCsv(
  report: Awaited<ReturnType<typeof complianceReport>>,
) {
  const lines = [csvLine([...COMPLIANCE_CSV_COLUMNS])];
  for (const entry of report.regulations) {
    for (const node of entry.nodes) {
      lines.push(
        csvLine([
          entry.regulation,
          node.level,
          node.number,
          node.revision,
          node.name,
          node.status,
          node.source,
          node.substances.join("; "),
        ]),
      );
    }
  }
  return CSV_BOM + lines.join("");
}
