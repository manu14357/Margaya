// "Is this supplier already here?" Names are compared without case, accents,
// punctuation and company forms, so "ACME Tools, Inc." meets "Acme Tools".

const COMPANY_FORMS = new Set([
  "inc",
  "incorporated",
  "corp",
  "corporation",
  "co",
  "company",
  "llc",
  "llp",
  "ltd",
  "limited",
  "plc",
  "pvt",
  "pte",
  "pty",
  "gmbh",
  "ag",
  "kg",
  "ohg",
  "ug",
  "sa",
  "sas",
  "sarl",
  "srl",
  "spa",
  "bv",
  "nv",
  "ab",
  "as",
  "oy",
  "aps",
  "sl",
  "sp",
  "zoo",
  "kk",
  "the",
]);

export function nameKey(name: string): string {
  const words = name
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    // "G.m.b.H." and "S.A." are one word each.
    .replace(/\./g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const kept = words.filter((word) => !COMPANY_FORMS.has(word));
  return (kept.length > 0 ? kept : words).join(" ");
}

/** The host of a web address without "www.", or null. */
export function websiteHost(website: string | null | undefined) {
  if (!website) return null;
  try {
    return new URL(website).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** A tax ID without spaces, dots and dashes, or null. */
export function taxKey(taxId: string | null | undefined) {
  const key = (taxId ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  return key || null;
}

export type SupplierIdentity = {
  id?: string;
  name: string;
  website?: string | null;
  email?: string | null;
  taxId?: string | null;
};

/** What two records of the same company share: name, tax ID, site, email. */
export function identityKeys(identity: SupplierIdentity): string[] {
  const keys: [string, string | null][] = [
    ["name", nameKey(identity.name) || null],
    ["tax", taxKey(identity.taxId)],
    ["site", websiteHost(identity.website)],
    ["email", identity.email?.trim().toLowerCase() || null],
  ];
  return keys.flatMap(([kind, key]) => (key ? [`${kind}:${key}`] : []));
}

/** Suppliers that look like `candidate`: they share one identity key. */
export function similarSuppliers<T extends SupplierIdentity>(
  candidate: SupplierIdentity,
  existing: readonly T[],
): T[] {
  const wanted = new Set(identityKeys(candidate));
  return existing.filter(
    (other) =>
      other.id !== candidate.id &&
      identityKeys(other).some((key) => wanted.has(key)),
  );
}
