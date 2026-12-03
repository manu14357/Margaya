import { siteUrl } from "@/lib/site-url";

const GITHUB_URL = "https://github.com/manu14357/Margaya";

/** Where the file is published, as RFC 9116 asks it to say of itself. */
export const SECURITY_TXT_PATH = "/.well-known/security.txt";

// RFC 9116 asks for less than a year. The date is set when the site is
// built, so a site that is rebuilt at least once a year never goes stale.
const VALID_DAYS = 364;

/**
 * The website's security.txt (RFC 9116). Reports go through GitHub's private
 * vulnerability reporting: the project has no security mailbox.
 */
export function securityTxt(builtAt: Date): string {
  const expires = new Date(builtAt.getTime() + VALID_DAYS * 24 * 60 * 60_000);
  expires.setUTCMilliseconds(0);
  return [
    `Contact: ${GITHUB_URL}/security/advisories/new`,
    `Expires: ${expires.toISOString().replace(".000Z", "Z")}`,
    "Preferred-Languages: en",
    `Canonical: ${siteUrl(SECURITY_TXT_PATH)}`,
    `Policy: ${GITHUB_URL}/blob/main/SECURITY.md`,
    "",
  ].join("\n");
}
