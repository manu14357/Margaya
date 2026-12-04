/** The most of an error body kept by default: enough for a reason line. */
export const DEFAULT_BODY_HEAD_BYTES = 4 * 1024;

/**
 * The first `maxBytes` of a response body as text. Stops reading there and
 * cancels the rest, so a huge or endless body from a remote service cannot
 * hold memory or the connection.
 */
export async function readBodyHead(
  response: Response,
  maxBytes: number = DEFAULT_BODY_HEAD_BYTES,
): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
    }
  } catch {
    // A body that breaks off still leaves what arrived.
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(
    bytes.subarray(0, maxBytes),
  );
}
