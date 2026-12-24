const MAX_NAME_LENGTH = 100;
const MAX_IMAGE_URL_LENGTH = 2048;
// A language tag such as "pt-BR" or "zh-Hant-TW".
const LOCALE = /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$/i;

function isPictureAddress(value: string): boolean {
  if (value.length > MAX_IMAGE_URL_LENGTH) return false;
  // An uploaded picture is served by this API, with or without its origin.
  if (/^\/api\/[\w/-]+$/.test(value)) return true;
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

/** Why these account details can't be saved, or null when they can. */
export function profileProblem(details: {
  name?: unknown;
  image?: unknown;
  locale?: unknown;
}): string | null {
  const { name, image, locale } = details;
  if (typeof name === "string") {
    if (!name.trim()) return "Enter your name.";
    if (name.length > MAX_NAME_LENGTH) {
      return `Your name can have at most ${MAX_NAME_LENGTH} characters.`;
    }
    if (/\p{Cc}/u.test(name)) {
      return "Your name can't contain line breaks or control characters.";
    }
  }
  if (typeof image === "string" && image && !isPictureAddress(image)) {
    return "The picture must be a web address, or a picture you upload.";
  }
  if (typeof locale === "string" && !LOCALE.test(locale)) {
    return "Choose a language from the list.";
  }
  return null;
}
