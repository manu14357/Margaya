import { HTTPException } from "hono/http-exception";
import { z } from "../openapi";

// What an import can find wrong, as codes with values. The web puts a code
// into words in the person's language (setupChecklist:import.reasons); the
// English sentence beside it is for API callers. Add a code here and its
// words there.

export const IMPORT_REASONS = {
  // The file
  quote_open: "A quoted value never closes",
  column_missing: 'The file needs a "{{name}}" column',
  no_rows: "The file has no rows",
  too_many_rows: "Import at most {{max}} rows at a time",
  row_repeated: "This row repeats row {{other}}",
  more_problems: "{{count}} more problems not shown",
  changed_since_check:
    "{{name}} was changed after the file was checked. Check the file again.",
  list_changed_since_check:
    "The list was changed after the file was checked. Check the file again.",
  name_taken_meanwhile:
    "One of these names was taken meanwhile. Check the file again.",

  // One value
  invalid: "This value can't be used",
  required: "Fill this in",
  too_long: "At most {{max}} characters",
  bad_characters: "This has characters that can't be used here",
  not_email: "Not an email address",
  not_url: "Not a web address",
  not_currency: "Not a currency code",
  not_date: "Write the date as YYYY-MM-DD",
  one_of: "One of: {{options}}",
  yes_no: "Write yes or no",
  whole_number: "A whole number from {{min}} to {{max}}",
  not_number: "Write a number with a point for decimals, like 1250.5",
  number_decimals: "A number with at most {{decimals}} decimals",
  positive_number: "Write a number above zero",
  number_range: "A number above {{min}} and at most {{max}}",
  percent: "A percentage from 0 to 100",
  too_large: "The number is too large",
  too_small: "Too small for the item's unit",
  unit_decimals:
    "A quantity in {{unit}} has at most {{decimals}} decimal places",

  // Names the file uses
  not_found: '"{{value}}" was not found',
  not_member:
    "Nobody in this workspace has the email {{value}}. Invite them first.",
  member_unknown: 'No member of this workspace is "{{value}}"',
  member_missing: "The row needs the email or the employee number of a member",
  member_ambiguous:
    'More than one member is called "{{value}}"; use their email',
  name_twice: "The file has this name twice",
  name_has_other_number:
    "{{number}} has this name; the number in the file is {{typed}}",
  number_taken: "{{name}} already has the number {{value}}",
  already_exists_locked:
    '"{{value}}" already exists, and you can\'t edit existing items',

  // Customers and suppliers
  contact_name_missing: "The contact needs a name",
  differs_change_on_page:
    "{{number}} has something else here; change it on its own page",
  supplier_new_status:
    "A new supplier is active or inactive; approval happens on its page",
  supplier_approved:
    "{{number}} is approved; changing its name or tax ID removes the approval, so do it on the supplier's page",
  supplier_waiting:
    "{{number}} is waiting for approval; its name and tax ID can't change now",

  // Items
  item_number_required:
    "A number is required (numbers are typed in this workspace)",
  kind_needed: "Several items use the number {{number}}; add the kind",
  revision_unknown: "{{number}} has no revision {{revision}}",
  revision_needed: "{{number}} has several revisions; say which one",
  revision_no_current: "{{number}} has no current revision; name one",
  revision_not_by_import:
    "This number exists without that revision; create revisions on the item page",
  status_not_by_import:
    "Status can't be changed by import; release revisions on the item page",
  tracking_needs_lots:
    "Turn the Lots app on first: batches and serial numbers need it",
  service_not_tracked: "A service item is never tracked",
  item_frozen:
    "A change request in review or approved owns this item, so it is frozen",
  active_with_change:
    "This part comes from a change request; it becomes active when the change is released",
  unit_in_boms:
    "Bills of materials use this item; change its unit on the item page",
  item_in_stock_use:
    "This item has stock movements, batches or serial numbers, or is on open stock work, so its unit and tracking can't change",
  unit_in_use:
    "Orders, minimums, kanban cards or supplier parts are typed in this item's unit; change it on the item page",
  revision_released:
    "This revision is not a draft any more; change its unit, supply or tracking on the item page",

  // Stock
  not_kept_in_stock: "{{item}} is not kept in stock",
  zero_or_more:
    "Enter a number, zero or more, with a dot for decimals, or leave it empty",
  no_conversion:
    "There is no conversion from {{from}} to {{to}}, the unit of {{item}}",
  not_whole: "{{typed}} is {{quantity}}, which is not a whole quantity",
  not_tracked: "{{item}} is not tracked by batch or serial number",
  lot_missing: "Name the batch or serial number of {{item}}",
  lot_unknown:
    "{{item}} has no batch or serial number {{lot}}. Add it while counting on the Scan page",
  serial_one_piece: "A serial number is one piece; give each its own row",
  serial_one_or_none:
    "A serial number is there once or not at all: enter 1 or 0",
  serial_repeated: "Serial number {{lot}} is on an earlier row",
  place_repeated:
    "{{item}} is in this place on an earlier row; put the total on one row",
  location_other_site: "{{location}} belongs to another site",
  location_off: "{{location}} is turned off; it takes no new stock",
  location_needed: "This count covers some bins only; choose one of them",
  not_in_count: "{{name}} is not part of this count",
  on_other_count: "{{item}} is on count {{counts}} already",
  imported_already:
    "This file was imported already, as {{documents}}. Void that first to import it again.",

  // A supplier's items and prices
  part_number_unknown:
    "No item of this supplier has the part number {{value}}; give the item_number",
  part_number_ambiguous:
    "{{count}} items of this supplier have the part number {{value}}; give the item_number",
  item_number_unknown: "No item has the number {{value}}",
  item_ambiguous:
    "Several items have the number {{number}}; add this one on the supplier's page",
  kept_in_other_unit: "{{item}} is kept in {{unit}}, not in {{typed}}",
  purchase_unit_needed:
    "Give the purchase_unit that holds {{quantity}} {{unit}}",
  units_held_needed: "Say how many {{unit}} one {{purchaseUnit}} holds",
  price_missing: "The row has a {{name}} but no unit_price",
  unit_has_prices:
    "{{item}} has saved prices per purchase unit; change the unit on the supplier's page",
  preferred_elsewhere:
    "{{supplier}} is the preferred supplier of {{item}}; leave preferred empty, or change it on the supplier's page",
  too_many_items: "There can be at most {{max}} items",
  quantity_repeated: "{{item}} has this quantity twice in {{currency}}",
  too_many_price_breaks: "{{item}} would have more than {{max}} price breaks",
  rows_disagree:
    "{{item}} has something else here in its first row; the rows of one item must agree",

  // People, skills and equipment at customers
  shift_needs_site:
    'Several sites have a shift called "{{value}}". Name the site as well.',
  manager_loop:
    "{{name}} would be their own manager, directly or through others",
  skill_level: "1 in training, 2 works alone or 3 can train others",
  future_day: "A day in the future doesn't count yet",
  before_training: "Not before the training",
  address_unknown: "{{customer}} has no address {{value}}",
  warranty_before_shipping:
    "A warranty can't end before the day it was shipped",
  unit_name_missing: "Give a name, an item or a serial number",

  // Assets, gauges and work centers
  location_not_gauge: '"{{value}}" is a location; only an asset can be a gauge',
  parent_is_asset: '"{{value}}" is an asset; only a location can hold items',
  parent_loop: "Parents form a loop",
  too_deep: "Locations nest at most {{max}} levels deep",
  holds_items: '"{{value}}" holds other items, so it must stay a location',
  asset_has_work_center:
    'The asset "{{value}}" already belongs to another work center',

  // Bills of materials and routings
  operation_unknown: 'This method has no operation called "{{value}}"',
  method_refused: "{{reason}}",
  warning_on_page:
    "{{reason}} Add this line on the item's page to accept the warning",

  // Open orders
  order_rows_disagree:
    "Order {{order}} has something else here in its first row; the rows of one order must agree",
  order_refused: "Order {{order}}: {{reason}}",
  name_ambiguous: 'More than one is called "{{value}}"; use the number',
  price_hidden: "Your role can't see prices, so it can't set them",
  project_needed:
    "Choose a project for new work orders in the Production settings first",
} as const;

export type ImportCode = keyof typeof IMPORT_REASONS;
export type ImportValues = Record<string, string | number | boolean | null>;

/** One thing that is wrong with a row. */
export type CellProblem = {
  column: string | null;
  code: string;
  values: ImportValues;
  message: string;
};

export type ImportProblem = CellProblem & {
  /** 1-based file row (the header is row 1); 0 is the file as a whole. */
  row: number;
};

export function importMessage(code: ImportCode, values: ImportValues = {}) {
  return IMPORT_REASONS[code].replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
    String(values[name] ?? ""),
  );
}

export function cellProblem(
  column: string | null,
  code: ImportCode,
  values: ImportValues = {},
): CellProblem {
  return { column, code, values, message: importMessage(code, values) };
}

/**
 * A refused value. Callers of a single edit read the message; an import
 * reports the code and its values as well.
 */
export class CodedError extends HTTPException {
  constructor(
    readonly code: ImportCode,
    readonly values: ImportValues = {},
    message = importMessage(code, values),
    status: 400 | 409 | 422 = 400,
  ) {
    super(status, { message });
  }
}

/** What a check that throws has to say about its column. */
export function thrownProblem(
  column: string | null,
  error: unknown,
): CellProblem {
  if (error instanceof CodedError) {
    return cellProblem(column, error.code, error.values);
  }
  const problem = cellProblem(column, "invalid");
  return error instanceof HTTPException && error.message
    ? { ...problem, message: error.message }
    : problem;
}

/** A write refused because of one row of the file. */
export class ImportRowError extends HTTPException {
  constructor(
    readonly row: number,
    readonly reason: HTTPException,
  ) {
    super(reason.status, { message: `Row ${row}: ${reason.message}` });
  }
}

export const importProblemFields = {
  row: z.number().int().openapi({
    description: "The row in the file; the header is 1, the whole file is 0.",
  }),
  code: z.string().openapi({
    description: 'A stable code, such as "not_found" or "too_long".',
  }),
  values: z
    .record(
      z.string(),
      z.union([z.string(), z.number(), z.boolean(), z.null()]),
    )
    .openapi({
      description: "What the message names, such as the value or a limit.",
    }),
  message: z.string(),
};
