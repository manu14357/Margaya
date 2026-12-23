import { roundDecimal } from "@margaya/apps";
import db from "../database";
import type { ItemRow } from "../item/items";
import type { ConfigurationRow } from "./configure";
import type { EngineResult } from "./engine";
import {
  componentNames,
  familyDefinition,
  loadFamily,
  methodForEngine,
} from "./family";

// What the configurator routes answer. Money is left out (null) for a
// caller without sales_price:read.

const number = (value: string | null) =>
  value === null ? null : roundDecimal(value, 6);

/**
 * An item's questions and rules. A price rule says what a change costs, so
 * without `prices` only its place is given: no name, expressions or message.
 */
export async function familyView(item: ItemRow, prices: boolean) {
  const family = await loadFamily(db, item.id);
  const method = await methodForEngine(db, item.id);
  if (!family) {
    return {
      configurable: false,
      revision: null,
      currency: null,
      method: method?.method ?? null,
      groups: [],
      parameters: [],
      rules: [],
      lines: method?.lines ?? [],
      operations: method?.operations ?? [],
    };
  }
  const definition = await familyDefinition(db, item.id);
  const names = await componentNames(
    definition.rules.flatMap((rule) => rule.componentItemId ?? []),
  );
  return {
    configurable: true,
    revision: family.revision,
    currency: family.currency,
    method: method?.method ?? null,
    groups: definition.groups.map(({ id, name, position }) => ({
      id,
      name,
      position,
    })),
    parameters: definition.parameters.map((row) => ({
      id: row.id,
      key: row.key,
      label: row.label,
      type: row.type,
      groupId: row.groupId,
      options: row.options,
      unit: row.unit,
      min: number(row.min),
      max: number(row.max),
      defaultValue: row.defaultValue,
      required: row.required,
      help: row.help,
      position: row.position,
    })),
    rules: definition.rules.map((row) => {
      const hidden = row.kind === "price" && !prices;
      const name = row.componentItemId
        ? names.get(row.componentItemId)
        : undefined;
      return {
        id: row.id,
        kind: row.kind,
        label: hidden ? null : row.label,
        componentItemId: row.componentItemId,
        componentNumber: name?.number ?? null,
        componentName: name?.name ?? null,
        operationName: row.operationName,
        parameterId: row.parameterId,
        hidden,
        expressions: Object.fromEntries(
          Object.entries(hidden ? {} : row.expressions).flatMap(
            ([key, value]) => (value ? [[key, value.text]] : []),
          ),
        ),
        options: row.options,
        message: hidden ? null : row.message,
        position: row.position,
      };
    }),
    lines: method?.lines ?? [],
    operations: method?.operations ?? [],
  };
}

export function previewView(
  evaluated: {
    family: { currency: string };
    method: { id: string; version: number } | null;
    result: EngineResult;
  },
  prices: boolean,
) {
  const { result } = evaluated;
  return {
    answers: result.answers,
    problems: result.problems.map(({ key, ruleId, message }) => ({
      key,
      ruleId,
      message,
    })),
    allowed: result.allowed,
    bom: result.bom.map(({ lineId: _, ...line }) => line),
    leftOut: result.leftOut,
    routing: result.routing,
    operationsLeftOut: result.operationsLeftOut,
    priceLines: prices ? result.priceLines : null,
    priceAdjustment: prices ? result.priceAdjustment : null,
    currency: evaluated.family.currency,
    summary: result.summary,
    unmatchedRules: result.unmatchedRules,
    method: evaluated.method,
  };
}

export function configurationView(row: ConfigurationRow, prices: boolean) {
  return {
    id: row.id,
    itemId: row.itemId,
    methodId: row.methodId,
    methodVersion: row.methodVersion,
    familyRevision: row.familyRevision,
    answers: row.answers,
    summary: row.summary,
    bom: row.bom,
    routing: row.routing,
    priceAdjustment: prices ? roundDecimal(row.priceAdjustment, 4) : null,
    priceLines: prices ? row.priceLines : null,
    currency: row.currency,
    createdAt: row.createdAt,
  };
}
