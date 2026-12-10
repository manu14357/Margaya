/**
 * A Content-Disposition for a stored file name: quotes and line breaks
 * removed, an ASCII fallback plus the UTF-8 name (RFC 6266 / 5987).
 */
export function contentDisposition(fileName: string, inline: boolean): string {
  const safe =
    fileName
      .normalize("NFC")
      .replace(/[\r\n"]/g, "")
      .trim() || "file";
  const ascii =
    safe
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[\\/]/g, "-")
      .replace(/[^\x20-\x7E]+/g, "_")
      .replace(/\s+/g, " ")
      .trim() || "file";
  const encoded = encodeURIComponent(safe).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
