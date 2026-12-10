import type { TFunction } from "i18next";

// The glossary's terms by module, in reading order, with static keys so
// the i18n checks see every one.

export const GLOSSARY_CATEGORIES = [
  "quality",
  "maintenance",
  "costing",
  "items",
] as const;
export type GlossaryCategory = (typeof GLOSSARY_CATEGORIES)[number];

export type GlossaryEntry = {
  key: string;
  category: GlossaryCategory;
  term: string;
  definition: string;
};

export function isGlossaryCategory(value: unknown): value is GlossaryCategory {
  return (GLOSSARY_CATEGORIES as readonly unknown[]).includes(value);
}

/** Every term, grouped by module in GLOSSARY_CATEGORIES order. */
export function glossaryEntries(t: TFunction): GlossaryEntry[] {
  const entry = (
    key: string,
    category: GlossaryCategory,
    term: string,
    definition: string,
  ): GlossaryEntry => ({ key, category, term, definition });
  return [
    entry(
      "ncr",
      "quality",
      t("glossary:terms.ncr.term"),
      t("glossary:terms.ncr.definition"),
    ),
    entry(
      "containment",
      "quality",
      t("glossary:terms.containment.term"),
      t("glossary:terms.containment.definition"),
    ),
    entry(
      "disposition",
      "quality",
      t("glossary:terms.disposition.term"),
      t("glossary:terms.disposition.definition"),
    ),
    entry(
      "rootCause",
      "quality",
      t("glossary:terms.rootCause.term"),
      t("glossary:terms.rootCause.definition"),
    ),
    entry(
      "capa",
      "quality",
      t("glossary:terms.capa.term"),
      t("glossary:terms.capa.definition"),
    ),
    entry(
      "severity",
      "quality",
      t("glossary:terms.severity.term"),
      t("glossary:terms.severity.definition"),
    ),
    entry(
      "issueType",
      "quality",
      t("glossary:terms.issueType.term"),
      t("glossary:terms.issueType.definition"),
    ),
    entry(
      "gauge",
      "quality",
      t("glossary:terms.gauge.term"),
      t("glossary:terms.gauge.definition"),
    ),
    entry(
      "calibration",
      "quality",
      t("glossary:terms.calibration.term"),
      t("glossary:terms.calibration.definition"),
    ),
    entry(
      "calibrationInterval",
      "quality",
      t("glossary:terms.calibrationInterval.term"),
      t("glossary:terms.calibrationInterval.definition"),
    ),
    entry(
      "masterGauge",
      "quality",
      t("glossary:terms.masterGauge.term"),
      t("glossary:terms.masterGauge.definition"),
    ),
    entry(
      "workCenter",
      "maintenance",
      t("glossary:terms.workCenter.term"),
      t("glossary:terms.workCenter.definition"),
    ),
    entry(
      "maintenanceOrder",
      "maintenance",
      t("glossary:terms.maintenanceOrder.term"),
      t("glossary:terms.maintenanceOrder.definition"),
    ),
    entry(
      "preventive",
      "maintenance",
      t("glossary:terms.preventive.term"),
      t("glossary:terms.preventive.definition"),
    ),
    entry(
      "reactive",
      "maintenance",
      t("glossary:terms.reactive.term"),
      t("glossary:terms.reactive.definition"),
    ),
    entry(
      "failureMode",
      "maintenance",
      t("glossary:terms.failureMode.term"),
      t("glossary:terms.failureMode.definition"),
    ),
    entry(
      "downtime",
      "maintenance",
      t("glossary:terms.downtime.term"),
      t("glossary:terms.downtime.definition"),
    ),
    entry(
      "mttr",
      "maintenance",
      t("glossary:terms.mttr.term"),
      t("glossary:terms.mttr.definition"),
    ),
    entry(
      "mtbf",
      "maintenance",
      t("glossary:terms.mtbf.term"),
      t("glossary:terms.mtbf.definition"),
    ),
    entry(
      "rate",
      "costing",
      t("glossary:terms.rate.term"),
      t("glossary:terms.rate.definition"),
    ),
    entry(
      "budget",
      "costing",
      t("glossary:terms.budget.term"),
      t("glossary:terms.budget.definition"),
    ),
    entry(
      "billable",
      "costing",
      t("glossary:terms.billable.term"),
      t("glossary:terms.billable.definition"),
    ),
    entry(
      "expense",
      "costing",
      t("glossary:terms.expense.term"),
      t("glossary:terms.expense.definition"),
    ),
    entry(
      "lockDate",
      "costing",
      t("glossary:terms.lockDate.term"),
      t("glossary:terms.lockDate.definition"),
    ),
    entry(
      "item",
      "items",
      t("glossary:terms.item.term"),
      t("glossary:terms.item.definition"),
    ),
    entry(
      "itemCategory",
      "items",
      t("glossary:terms.itemCategory.term"),
      t("glossary:terms.itemCategory.definition"),
    ),
    entry(
      "revision",
      "items",
      t("glossary:terms.revision.term"),
      t("glossary:terms.revision.definition"),
    ),
    entry(
      "method",
      "items",
      t("glossary:terms.method.term"),
      t("glossary:terms.method.definition"),
    ),
    entry(
      "billOfMaterials",
      "items",
      t("glossary:terms.billOfMaterials.term"),
      t("glossary:terms.billOfMaterials.definition"),
    ),
    entry(
      "whereUsed",
      "items",
      t("glossary:terms.whereUsed.term"),
      t("glossary:terms.whereUsed.definition"),
    ),
    entry(
      "unitOfMeasure",
      "items",
      t("glossary:terms.unitOfMeasure.term"),
      t("glossary:terms.unitOfMeasure.definition"),
    ),
  ];
}
