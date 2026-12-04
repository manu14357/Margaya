import { generateLink } from "@/lib/generate-link";
import type { QrLabel } from "@/lib/qr/targets";

// Prefilled request-form links (QR labels): which fields a preset can fill,
// and the labels a sheet prints. The API checks every value again.

export type PresetField = {
  id: string;
  name: string;
  type: string;
  options: string[] | null;
};

function optionList(options: unknown): string[] | null {
  let list = options;
  if (typeof options === "string") {
    try {
      list = JSON.parse(options);
    } catch {
      return null;
    }
  }
  return Array.isArray(list)
    ? list.filter((value): value is string => typeof value === "string")
    : null;
}

/** The form's custom fields, in the form's order, that a preset can fill. */
export function presetFieldsOf(
  projectFields: readonly {
    id: string;
    name: string;
    type: string;
    options?: unknown;
  }[],
  formFieldIds: readonly string[],
): PresetField[] {
  const byId = new Map(projectFields.map((field) => [field.id, field]));
  return formFieldIds.flatMap((id) => {
    const field = byId.get(id);
    if (!field) return [];
    return [
      {
        id: field.id,
        name: field.name,
        type: field.type,
        options: field.type === "dropdown" ? optionList(field.options) : null,
      },
    ];
  });
}

/** Labels for a sheet: the plain form first, then one per preset. */
export function presetLabels(
  formPath: string,
  plainTitle: string,
  presets: readonly { id: string; name: string; path: string }[],
): QrLabel[] {
  return [
    { id: "form", url: generateLink(formPath), title: plainTitle },
    ...presets.map((preset) => ({
      id: preset.id,
      url: generateLink(preset.path),
      title: preset.name,
    })),
  ];
}
