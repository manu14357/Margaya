import type { AppKey } from "@margaya/apps";
import {
  HEADER_ALIASES as ASSET_ALIASES,
  CSV_COLUMNS as ASSET_COLUMNS,
} from "../asset-register/csv";
import {
  REGISTER_ITEM_KINDS,
  REGISTER_ITEM_STATUSES,
} from "../asset-register/types";
import { COLUMNS as CUSTOMER_COLUMNS } from "../customer/csv";
import db from "../database";
import {
  CUSTOMER_STATUSES,
  ITEM_KINDS,
  ITEM_REVISION_STATUSES,
  ITEM_SUPPLIES,
  ITEM_TRACKINGS,
} from "../database/schema";
import { IMPORT_COLUMNS as COUNT_COLUMNS } from "../inventory-count/csv";
import { COLUMNS as OPENING_COLUMNS } from "../inventory-stock/opening-stock";
import { COLUMNS as ITEM_COLUMNS } from "../item/csv";
import { COLUMNS as FAILURE_MODE_COLUMNS } from "../maintenance/failure-mode-import";
import { FAILURE_MODE_TYPES } from "../maintenance/types";
import {
  ALIASES as WORK_CENTER_ALIASES,
  CSV_COLUMNS as WORK_CENTER_COLUMNS,
} from "../maintenance/work-center-csv";
import {
  ALIASES as PEOPLE_ALIASES,
  COLUMNS as PEOPLE_COLUMNS,
} from "../people/csv";
import { listMemberFields } from "../people/fields";
import { COLUMNS as GAUGE_COLUMNS } from "../quality/gauge-import";
import { GAUGE_ROLES } from "../quality/types";
import type { ImportColumn } from "../record-import";
import { COLUMNS as UNIT_COLUMNS } from "../service-unit/csv";
import { IMPORT_COLUMNS as SKILL_COLUMNS } from "../skill/csv";
import { COLUMNS as SUPPLIER_COLUMNS } from "../supplier/csv";
import { COLUMNS as SUPPLIER_ITEM_COLUMNS } from "../supplier/supplier-item-csv";
import type { Target } from "./import-match";

// Every import file the manufacturing modules take, with the columns its own
// importer reads: they are the importer's constants, so the two can't drift.

export const IMPORT_KINDS = [
  "items",
  "assets",
  "work_centers",
  "failure_modes",
  "gauges",
  "suppliers",
  "supplier_items",
  "customers",
  "service_units",
  "people",
  "skills",
  "opening_stock",
  "stock_count",
  "demand_forecast",
] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

type Column = ImportColumn<string>;
type Extra = {
  options?: readonly string[];
  accepted?: Record<string, string>;
  hint?: string;
};

export type ImportKindInfo = {
  /** The apps the file belongs to; any one being on is enough. Empty: none. */
  apps: readonly AppKey[];
  /** What the import itself asks for. */
  permission: Record<string, string[]>;
  /** Cells about people: the model sees header names only. */
  namesOnly?: boolean;
  columns: readonly Column[];
  extras?: Record<string, Extra>;
};

const DAY = { hint: "a date" };
const fromAliases = (
  keys: readonly string[],
  aliases: Readonly<Record<string, string>>,
  required: readonly string[],
  yesNo: readonly string[] = [],
): Column[] =>
  keys.map((key) => ({
    key,
    aliases: Object.keys(aliases).filter(
      (name) => aliases[name] === key && name !== key,
    ),
    required: required.includes(key),
    yesNo: yesNo.includes(key),
  }));

export const IMPORT_KIND_INFO: Record<ImportKind, ImportKindInfo> = {
  items: {
    apps: ["items"],
    permission: { item: ["create", "update"] },
    columns: ITEM_COLUMNS,
    extras: {
      kind: {
        options: ITEM_KINDS,
        accepted: { raw_material: "material" },
      },
      supply: {
        options: ITEM_SUPPLIES,
        accepted: {
          made: "make",
          bought: "buy",
          purchase: "buy",
          from_stock: "stock",
        },
        hint: "how the item is supplied",
      },
      tracking: {
        options: ITEM_TRACKINGS,
        accepted: { untracked: "none", inventory: "quantity", lot: "batch" },
        hint: "how stock of the item is tracked",
      },
      status: { options: ITEM_REVISION_STATUSES },
      unit: { hint: "the unit of measure, like PCS or KG" },
      external_ref: { hint: "the item's number in another system" },
    },
  },
  assets: {
    apps: [],
    permission: { asset: ["create"] },
    columns: fromAliases(ASSET_COLUMNS, ASSET_ALIASES, ["code", "name"]),
    extras: {
      kind: { options: REGISTER_ITEM_KINDS },
      status: { options: REGISTER_ITEM_STATUSES },
      parent_code: { hint: "the code of the location or asset it belongs to" },
      external_ref: { hint: "its number in another system" },
    },
  },
  work_centers: {
    apps: ["maintenance"],
    permission: { work_center: ["manage"] },
    columns: fromAliases(
      WORK_CENTER_COLUMNS,
      WORK_CENTER_ALIASES,
      ["name"],
      ["always_on", "active"],
    ),
    extras: {
      default_time_unit: { options: ["minutes", "hours"] },
      always_on: { hint: "runs around the clock" },
      processes: { hint: "the processes it can do" },
    },
  },
  failure_modes: {
    apps: ["maintenance"],
    permission: { maintenance: ["delete"] },
    columns: FAILURE_MODE_COLUMNS,
    extras: { type: { options: FAILURE_MODE_TYPES } },
  },
  gauges: {
    apps: ["quality"],
    permission: { gauge: ["update"] },
    columns: GAUGE_COLUMNS,
    extras: {
      role: { options: GAUGE_ROLES },
      code: { hint: "the code of the measuring tool" },
    },
  },
  suppliers: {
    apps: ["purchasing"],
    permission: { supplier: ["create", "update"] },
    columns: SUPPLIER_COLUMNS,
    extras: {
      status: { options: ["active", "inactive"] },
      account_number: { hint: "our customer number at the supplier" },
    },
  },
  supplier_items: {
    apps: ["purchasing"],
    permission: { supplier: ["update"], item: ["read"] },
    columns: SUPPLIER_ITEM_COLUMNS,
    extras: {
      supplier_part_number: { hint: "the supplier's own number for the item" },
      from_quantity: { hint: "the quantity a price starts at" },
      min_order_quantity: { hint: "the least that can be ordered" },
      order_multiple: { hint: "ordered only in multiples of this" },
      valid_from: DAY,
    },
  },
  customers: {
    apps: ["sales", "service"],
    permission: { customer: ["create", "update"] },
    columns: CUSTOMER_COLUMNS,
    extras: { status: { options: CUSTOMER_STATUSES } },
  },
  service_units: {
    apps: ["service"],
    permission: { service_unit: ["create"] },
    columns: UNIT_COLUMNS,
    extras: {
      name: { hint: "what the unit is" },
      shipped_on: DAY,
      labour_warranty_ends: DAY,
      parts_warranty_ends: DAY,
    },
  },
  people: {
    apps: ["people"],
    permission: { people: ["update"] },
    namesOnly: true,
    columns: PEOPLE_COLUMNS.map((key) => ({
      key,
      aliases: PEOPLE_ALIASES[key],
    })),
    extras: { title: { hint: "the job title" }, started_on: DAY },
  },
  skills: {
    apps: ["people"],
    permission: { skill: ["update"] },
    namesOnly: true,
    columns: SKILL_COLUMNS,
    extras: {
      level: { options: ["1", "2", "3"], hint: "3 is the highest" },
      trained_on: DAY,
      expires_on: DAY,
    },
  },
  opening_stock: {
    apps: ["inventory"],
    permission: { stock: ["read", "adjust"] },
    columns: OPENING_COLUMNS,
    extras: {
      kind: { options: ITEM_KINDS },
      location: { hint: "the bin" },
      expires_on: DAY,
    },
  },
  stock_count: {
    apps: ["inventory"],
    permission: { stock: ["count"] },
    columns: COUNT_COLUMNS,
    extras: { counted: { hint: "the quantity that was counted" } },
  },
  demand_forecast: {
    apps: ["planning"],
    permission: { planning: ["update"] },
    columns: [
      { key: "item", aliases: ["item_number"], required: true },
      { key: "site", aliases: ["site_code"] },
      { key: "week", aliases: ["date"], required: true },
      { key: "quantity", required: true },
    ],
    extras: { week: { hint: "a date or a week like 2026-W51" } },
  },
};

/** The columns of an import here; People adds the workspace's own fields. */
export async function importTargets(
  workspaceId: string,
  kind: ImportKind,
): Promise<Target[]> {
  const info = IMPORT_KIND_INFO[kind];
  const fields =
    kind === "people" ? await listMemberFields(db, workspaceId) : [];
  const columns: Column[] = [
    ...info.columns,
    ...fields.map((field) => ({
      key: `field_${field.id}`,
      aliases: [field.label],
      yesNo: field.type === "boolean",
    })),
  ];
  return columns.map((column) => {
    const extra = info.extras?.[column.key];
    return {
      key: column.key,
      aliases: column.aliases ?? [],
      required: column.required === true,
      options: extra?.options ?? null,
      accepted: extra?.accepted ?? {},
      yesNo: column.yesNo === true,
      hint: extra?.hint ?? null,
    };
  });
}
