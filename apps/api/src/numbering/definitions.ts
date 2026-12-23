import type { AppKey } from "@margaya/apps";

// The sequences apps take numbers from. Each app declares its own; the
// settings page lists those of enabled apps. A sequence row is created with
// these defaults the first time a number is taken or its settings are saved,
// so enabling an app needs no seeding step.

export type SequenceDefinition = {
  key: string;
  appKey: AppKey;
  /** Other apps that take these numbers too. */
  otherAppKeys?: readonly AppKey[];
  prefix: string;
  suffix: string;
  padding: number;
};

const definitions = new Map<string, SequenceDefinition>();
const families: SequenceDefinition[] = [];

/** Declares a sequence. Later declarations of the same key replace it. */
export function registerSequence(
  definition: Omit<SequenceDefinition, "suffix"> & { suffix?: string },
) {
  definitions.set(definition.key, { suffix: "", ...definition });
}

/**
 * Declares one sequence per record: every key that starts with `key`
 * ("lot_item_" + the item's id). Not on the settings page and not on its
 * routes; the record's own settings show and change them.
 */
export function registerSequenceFamily(
  definition: Omit<SequenceDefinition, "suffix"> & { suffix?: string },
) {
  families.push({ suffix: "", ...definition });
}

/** Whether a key belongs to one record rather than to the workspace. */
export function isRecordSequence(key: string): boolean {
  return (
    !definitions.has(key) &&
    families.some((family) => key.startsWith(family.key))
  );
}

// Quality and Maintenance sequences (quality issues, gauges, maintenance
// orders).
registerSequence({
  key: "quality_issue",
  appKey: "quality",
  prefix: "QI-",
  padding: 4,
});
registerSequence({
  key: "gauge",
  appKey: "quality",
  prefix: "GA-",
  padding: 4,
});
registerSequence({
  key: "maintenance_order",
  appKey: "maintenance",
  prefix: "MO-",
  padding: 4,
});

export function sequenceDefinition(
  key: string,
): SequenceDefinition | undefined {
  const declared = definitions.get(key);
  if (declared) return declared;
  const family = families.find((entry) => key.startsWith(entry.key));
  return family ? { ...family, key } : undefined;
}

export function sequenceDefinitions(): SequenceDefinition[] {
  return [...definitions.values()];
}

export const SEQUENCE_KEY_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;
