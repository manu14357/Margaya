// Client-side checks of the public request form (#8). The API checks the
// same rules; these only spare a round trip.

import { safeLinkHref } from "@/lib/custom-field/values";

type FieldMode = "off" | "optional" | "required";

type FormShape = {
  fields: { description: FieldMode; email: FieldMode; name: FieldMode };
  customFields: { id: string; required: boolean; type?: string }[];
  photos?: { mode: FieldMode };
};

type FormValues = {
  title: string;
  description: string;
  email: string;
  name: string;
  custom: Record<string, string>;
  fileCount?: number;
  wantsUpdates?: boolean;
  updatesEmail?: string;
};

const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;

/** The names of required fields left empty, or an invalid email. */
export function missingRequestFields(
  form: FormShape,
  values: FormValues,
): string[] {
  const missing: string[] = [];
  if (!values.title.trim()) missing.push("title");
  if (form.fields.description === "required" && !values.description.trim()) {
    missing.push("description");
  }
  if (form.fields.name === "required" && !values.name.trim()) {
    missing.push("name");
  }
  const email = values.email.trim();
  if (
    (form.fields.email === "required" && !email) ||
    (form.fields.email !== "off" && email && !EMAIL.test(email))
  ) {
    missing.push("email");
  }
  for (const field of form.customFields) {
    const value = (values.custom[field.id] ?? "").trim();
    if (field.required && !value) {
      missing.push(field.id);
    } else if (field.type === "url" && value && !safeLinkHref(value)) {
      // Only http and https links are accepted.
      missing.push(field.id);
    }
  }
  if (form.photos?.mode === "required" && !values.fileCount) {
    missing.push("photos");
  }
  if (values.wantsUpdates) {
    const address =
      form.fields.email === "off" ? (values.updatesEmail ?? "").trim() : email;
    if (!address || !EMAIL.test(address)) missing.push("updatesEmail");
  }
  return missing;
}

/** The form's starting values: blank, or a prefilled link's values. */
export function prefilledCustomValues(
  preset: { values: Record<string, string> } | null | undefined,
): Record<string, string> {
  return { ...(preset?.values ?? {}) };
}
