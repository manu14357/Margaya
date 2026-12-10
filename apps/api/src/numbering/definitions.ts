import type { AppKey } from "@margaya/apps";

// The sequences apps take numbers from. Each app declares its own; the
// settings page lists those of enabled apps. A sequence row is created with
// these defaults the first time a number is taken or its settings are saved,
// so enabling an app needs no seeding step.

export type SequenceDefinition = {
  key: string;
  appKey: AppKey;
  prefix: string;
  suffix: string;
  padding: number;
};

const definitions = new Map<string, SequenceDefinition>();

/** Declares a sequence. Later declarations of the same key replace it. */
export function registerSequence(
  definition: Omit<SequenceDefinition, "suffix"> & { suffix?: string },
) {
  definitions.set(definition.key, { suffix: "", ...definition });
}

// Wave-1 sequences (quality issues, gauges, maintenance orders).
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
  return definitions.get(key);
}

export function sequenceDefinitions(): SequenceDefinition[] {
  return [...definitions.values()];
}

export const SEQUENCE_KEY_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;
