import {
  checkWorkspaceName,
  type WorkspaceNameCheck,
} from "./check-workspace-name";

const MAX_DESCRIPTION_LENGTH = 2000;
const MAX_LOGO_URL_LENGTH = 2048;
// Letters of any script: the workspace's short name in addresses and file names.
const SLUG = /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,99}$/u;

type WorkspaceDetails = {
  name?: unknown;
  slug?: unknown;
  description?: unknown;
  logo?: unknown;
};

function isImageAddress(value: string): boolean {
  if (/^data:image\/(png|jpeg|gif|webp);base64,/i.test(value)) return true;
  if (value.length > MAX_LOGO_URL_LENGTH) return false;
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

/** Checks what is sent of a workspace's details; absent fields stay as they are. */
export function checkWorkspaceDetails({
  name,
  slug,
  description,
  logo,
}: WorkspaceDetails): WorkspaceNameCheck {
  if (typeof name === "string") {
    const check = checkWorkspaceName(name);
    if (!check.ok) return check;
  }
  if (typeof slug === "string" && !SLUG.test(slug)) {
    return {
      ok: false,
      reason:
        "The workspace's short name can use letters, digits, dots, dashes and underscores, up to 100 characters.",
    };
  }
  if (
    typeof description === "string" &&
    description.length > MAX_DESCRIPTION_LENGTH
  ) {
    return {
      ok: false,
      reason: `The description must be ${MAX_DESCRIPTION_LENGTH} characters or fewer.`,
    };
  }
  if (typeof logo === "string" && logo && !isImageAddress(logo)) {
    return {
      ok: false,
      reason: "The logo must be a web address (http or https) or an image.",
    };
  }
  return { ok: true };
}
