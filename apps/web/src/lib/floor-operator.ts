/**
 * Floor operators unlock shared devices with a PIN and have no email. The
 * server keeps a placeholder on this reserved domain (floor-operator/
 * identity.ts in the API); nobody can write to it, so screens say what the
 * person is instead of showing it.
 */
export function isFloorOperatorEmail(email: string | null | undefined) {
  return Boolean(email?.toLowerCase().endsWith("@floor.margaya.invalid"));
}
