// QR codes on server PDFs, with the encoder the web app's label sheets use
// (medium error correction). The encoder is loaded on first use; when it is
// not installed the PDF prints the code as text instead of failing.

export type QrMatrix = { size: number; data: boolean[][] };

type Encoder = (
  text: string,
  options: { ecc: "M"; border: number },
) => { size: number; data: boolean[][] };

let encoder: Promise<Encoder | null> | null = null;

function loadEncoder(): Promise<Encoder | null> {
  // A variable specifier keeps the import optional for the type checker
  // and the bundler alike.
  const specifier = "uqr";
  encoder ??= import(specifier)
    .then((module: { encode?: Encoder }) => module.encode ?? null)
    .catch(() => null);
  return encoder;
}

/** The modules of a code for `text`, with no quiet zone; null when unavailable. */
export async function qrMatrix(text: string): Promise<QrMatrix | null> {
  const encode = await loadEncoder();
  if (!encode || !text) return null;
  const result = encode(text, { ecc: "M", border: 0 });
  return { size: result.size, data: result.data };
}

/** Test helper: use this encoder instead of loading one. */
export function setQrEncoderForTests(next: Encoder | null) {
  encoder = Promise.resolve(next);
}
