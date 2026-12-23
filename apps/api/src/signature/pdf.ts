import type { PdfBlock, PdfSpec } from "../pdf/spec";
import { SIGNATURES_HEADING } from "../pdf/template";
import { listSignatures, signatureImages } from "./service";

// A record's signature manifest on its PDF: every signature with the
// signer's picture (when they uploaded one), name, meaning, time and the
// hash of what they signed. Registered record PDFs get it on their own
// (pdf/service.ts); a document rendered elsewhere appends it with
// withSignatureManifest().

const MEANING = {
  approved: { t: "pdf:signatures.meanings.approved" },
  reviewed: { t: "pdf:signatures.meanings.reviewed" },
  released: { t: "pdf:signatures.meanings.released" },
} as const;

/** The manifest's blocks; empty when the record has no signatures. */
export async function signatureManifestBlocks(
  workspaceId: string,
  recordType: string,
  recordId: string,
): Promise<PdfBlock[]> {
  const signatures = await listSignatures(workspaceId, recordType, recordId);
  if (signatures.length === 0) return [];
  const images = await signatureImages(
    signatures
      .map((signature) => signature.userId)
      .filter((id): id is string => Boolean(id)),
  );
  return [
    { type: "heading", text: { t: SIGNATURES_HEADING } },
    {
      type: "signatures",
      rows: signatures.map((signature) => ({
        name: signature.signerName,
        meaning: MEANING[signature.meaning] ?? { t: MEANING.approved.t },
        signedAt: signature.signedAt,
        hash: signature.contentHash,
        comment: signature.comment,
        image: signature.userId ? (images.get(signature.userId) ?? null) : null,
        method:
          signature.method === "passkey"
            ? { t: "pdf:signatures.passkey" }
            : null,
      })),
    },
  ];
}

/** The spec with the record's signature manifest at the end. */
export async function withSignatureManifest(
  spec: PdfSpec,
  record: { workspaceId: string; recordType: string; recordId: string },
): Promise<PdfSpec> {
  try {
    const blocks = await signatureManifestBlocks(
      record.workspaceId,
      record.recordType,
      record.recordId,
    );
    return blocks.length > 0
      ? { ...spec, blocks: [...spec.blocks, ...blocks] }
      : spec;
  } catch (error) {
    // The manifest never fails a print of the document itself.
    console.error(
      "Failed to add signatures to a PDF:",
      error instanceof Error ? error.message : error,
    );
    return spec;
  }
}
