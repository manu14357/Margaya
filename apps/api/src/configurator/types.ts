// Shared names of the configurator and engineering module.
// Events carry ids only: never a price, a cost or an answer's money value.

export const CONFIGURATOR_EVENTS = {
  familyChanged: "configurator.family_changed",
  configurationApplied: "configurator.configuration_applied",
  materialsChanged: "engineering.materials_changed",
  itemMaterialChanged: "engineering.item_material_changed",
  settingsChanged: "engineering.settings_changed",
  ebomChanged: "engineering.ebom_changed",
  mbomBuilt: "engineering.mbom_built",
  mbomReviewed: "engineering.mbom_reviewed",
  imported: "engineering.imported",
  substancesChanged: "compliance.substances_changed",
  declarationChanged: "compliance.declaration_changed",
  formulaChanged: "formula.changed",
  outputReceived: "work_order_output.received",
} as const;

export type ConfiguratorEventName =
  (typeof CONFIGURATOR_EVENTS)[keyof typeof CONFIGURATOR_EVENTS];

/** The live hint every screen of this module listens to. */
export const ENGINEERING_HINT = "ENGINEERING_CHANGED";

export const ENGINEERING_RECORD_TYPES = {
  family: "configurator_family",
  configuration: "item_configuration",
  material: "material_property",
  itemMaterial: "item_material",
  ebom: "engineering_bom",
  substance: "compliance_substance",
  declaration: "compliance_declaration",
  formula: "item_formula",
  output: "work_order_output",
} as const;

export const MAX_PARAMETERS = 60;
export const MAX_GROUPS = 20;
export const MAX_RULES = 300;
export const MAX_OPTIONS = 50;
export const MAX_LABEL = 120;
export const MAX_TEXT = 2000;
export const MAX_EBOM_LINES = 500;
export const MAX_PROPERTIES = 500;
export const MAX_SUBSTANCES = 500;
export const MAX_IMPORT_ITEMS = 500;
export const MAX_IMPORT_LINES = 2000;
export const MAX_IMPORT_FILES = 50;
export const PARAMETER_KEY = /^[a-z][a-z0-9_]{0,39}$/;
