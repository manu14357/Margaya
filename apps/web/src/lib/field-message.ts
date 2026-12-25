const FIELD = /^([a-z]\w*(?:\.\w+|\[\d+\])*): (?=\S)/;

/**
 * The API names the field a refusal is about as it is written in the
 * request: "lines.0.unitPrice: a number". On a screen that reads as code, so
 * the field becomes words: "Unit price: a number".
 */
export function plainFieldMessage(message: string): string {
  const path = FIELD.exec(message);
  const field = path?.[1]
    ?.split(/[.[\]]+/)
    .filter((part) => part && !/^\d+$/.test(part))
    .at(-1);
  if (!path || !field) return message;
  const words = field
    .replace(/(?<=[a-z])Ids?$/, "")
    .replace(/_/g, " ")
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .toLowerCase();
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}: ${message.slice(path[0].length)}`;
}
