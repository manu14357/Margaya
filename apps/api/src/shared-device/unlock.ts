import { and, eq, gt } from "drizzle-orm";
import { recordAudit } from "../audit-log/record";
import db from "../database";
import {
  floorOperatorTable,
  sharedDeviceTable,
  userDevicePinTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import {
  beginSignInAttempt,
  clearSignInAttempts,
  forgiveSignInAttempt,
} from "../utils/sign-in-lockout";
import { mustSetUpTwoFactor } from "../utils/two-factor-policy";
import { verifyPin } from "./pin";
import {
  DEVICE_DAILY_FAILURES,
  deviceBudgetKey,
  PERSON_DAILY_FAILURES,
  personBudgetKey,
  releasePinAttempt,
  reservePinAttempt,
} from "./pin-budget";
import { endSharedDeviceSessions } from "./session";
import { sharedDeviceSettings } from "./settings";
import {
  BADGE_CODE_MAX_LENGTH,
  hashBadgeCode,
  hashSecret,
  isSetupCodeShape,
  newDeviceSecret,
  normalizeBadgeCode,
} from "./tokens";

// Unlocking a shared device: the device proves itself with its cookie, the
// person with their PIN. Attempts count per person and per device with the
// sign-in lockout (utils/sign-in-lockout.ts): five go ahead freely, then the
// waits start at a minute and double up to 15. On top, a day's budget of
// wrong PINs per device and per person (pin-budget.ts). A person's success
// ends only their own short lockout; the device's counts keep what others
// got wrong. A badge only picks the person; it never unlocks anything on its
// own.

export type EnrolledDevice = {
  id: string;
  workspaceId: string;
  name: string;
  location: string | null;
  projectIds: string[] | null;
};

const deviceColumns = {
  id: sharedDeviceTable.id,
  workspaceId: sharedDeviceTable.workspaceId,
  name: sharedDeviceTable.name,
  location: sharedDeviceTable.location,
  projectIds: sharedDeviceTable.projectIds,
};

/** The enrolled device a credential belongs to, if any. */
export async function findEnrolledDevice(
  secret: string | null,
): Promise<EnrolledDevice | null> {
  if (!secret) return null;
  const [device] = await db
    .select(deviceColumns)
    .from(sharedDeviceTable)
    .where(eq(sharedDeviceTable.secretHash, hashSecret(secret)))
    .limit(1);
  if (!device) return null;
  return {
    ...device,
    projectIds: device.projectIds?.length ? device.projectIds : null,
  };
}

/**
 * Trades a setup link's one-time code for the device credential. Used up on
 * the first try; the device's earlier credential, and every session opened
 * with it, end here.
 */
export async function redeemSetupCode(
  code: string,
): Promise<{ device: EnrolledDevice; secret: string } | null> {
  if (!isSetupCodeShape(code)) return null;
  const secret = newDeviceSecret();
  const [device] = await db
    .update(sharedDeviceTable)
    .set({
      secretHash: hashSecret(secret),
      setupCodeHash: null,
      setupExpiresAt: null,
      enrolledAt: new Date(),
    })
    .where(
      and(
        eq(sharedDeviceTable.setupCodeHash, hashSecret(code)),
        gt(sharedDeviceTable.setupExpiresAt, new Date()),
      ),
    )
    .returning(deviceColumns);
  if (!device) return null;
  await endSharedDeviceSessions({ deviceId: device.id });
  return {
    device: {
      ...device,
      projectIds: device.projectIds?.length ? device.projectIds : null,
    },
    secret,
  };
}

const personColumns = {
  id: userTable.id,
  name: userTable.name,
  email: userTable.email,
  role: userTable.role,
  kind: userTable.kind,
  banned: userTable.banned,
  banExpires: userTable.banExpires,
  twoFactorEnabled: userTable.twoFactorEnabled,
  isAnonymous: userTable.isAnonymous,
  pinHash: userDevicePinTable.pinHash,
  operatorDeactivatedAt: floorOperatorTable.deactivatedAt,
};

type Person = {
  id: string;
  name: string;
  email: string;
  role: string | null;
  kind: "human" | "agent";
  banned: boolean | null;
  banExpires: Date | null;
  twoFactorEnabled: boolean | null;
  isAnonymous: boolean | null;
  pinHash: string;
  /** Set for a floor operator an admin deactivated (floor-operator/). */
  operatorDeactivatedAt: Date | null;
};

/** Members of the workspace with a PIN, matched by id or by badge. */
async function findPeople(
  workspaceId: string,
  match: { userId: string } | { badgeHash: string },
): Promise<Person[]> {
  return (await db
    .select(personColumns)
    .from(userDevicePinTable)
    .innerJoin(userTable, eq(userTable.id, userDevicePinTable.userId))
    .innerJoin(
      workspaceUserTable,
      and(
        eq(workspaceUserTable.userId, userDevicePinTable.userId),
        eq(workspaceUserTable.workspaceId, workspaceId),
      ),
    )
    .leftJoin(
      floorOperatorTable,
      eq(floorOperatorTable.userId, userDevicePinTable.userId),
    )
    .where(
      "userId" in match
        ? eq(userDevicePinTable.userId, match.userId)
        : eq(userDevicePinTable.badgeCodeHash, match.badgeHash),
    )
    .limit(2)) as Person[];
}

/** The one member a badge code picks, or null (unknown or ambiguous). */
export async function findPersonByBadge(
  workspaceId: string,
  rawCode: string,
): Promise<{ id: string; name: string } | null> {
  const code = normalizeBadgeCode(rawCode);
  if (!code || code.length > BADGE_CODE_MAX_LENGTH) return null;
  const people = await findPeople(workspaceId, {
    badgeHash: hashBadgeCode(code),
  });
  const person = people.length === 1 ? people[0] : null;
  if (!person || !canUnlock(person)) return null;
  return { id: person.id, name: person.name };
}

function canUnlock(person: Person, now = Date.now()) {
  const banned =
    person.banned === true &&
    (!person.banExpires || person.banExpires.getTime() > now);
  return (
    person.kind === "human" &&
    !banned &&
    person.isAnonymous !== true &&
    person.operatorDeactivatedAt === null
  );
}

export const personLockoutKey = (userId: string) =>
  `shared-device-pin:person:${userId}`;
export const deviceLockoutKey = (deviceId: string) =>
  `shared-device-pin:device:${deviceId}`;

// One audit entry per lockout and key every five minutes, however many
// refused attempts arrive meanwhile.
const LOCKOUT_AUDIT_EVERY_MS = 5 * 60_000;
const lockoutAudited = new Map<string, number>();
/** Wrong PINs in a day, on a device or for a person, worth an audit entry. */
export const SUSTAINED_FAILURES_EVERY = 10;

type LockoutReason = "lockout" | "daily_limit" | "sustained";

async function auditLockout(
  device: EnrolledDevice,
  key: string,
  person: { id: string; name: string } | null,
  reason: LockoutReason = "lockout",
  failures?: number,
) {
  const now = Date.now();
  // Sustained failures are counted milestones, each recorded once.
  const memoryKey = reason === "sustained" ? `${key}:${failures}` : key;
  const last = lockoutAudited.get(memoryKey);
  if (last && now - last < LOCKOUT_AUDIT_EVERY_MS) return;
  if (lockoutAudited.size > 10_000) lockoutAudited.clear();
  lockoutAudited.set(memoryKey, now);
  await recordAudit({
    workspaceId: device.workspaceId,
    action: "shared_device.locked_out",
    target: { type: "shared_device", id: device.id, label: device.name },
    metadata: {
      ...(person
        ? { scope: "person", personId: person.id, personName: person.name }
        : { scope: "device" }),
      ...(reason === "lockout" ? {} : { reason }),
      ...(failures === undefined ? {} : { failures }),
    },
  });
}

export type UnlockRefusal = {
  ok: false;
  status: 401 | 403 | 429;
  code:
    | "NOT_ENROLLED"
    | "TURNED_OFF"
    | "WRONG_PIN"
    | "LOCKED_OUT"
    | "TWO_FACTOR_SETUP_NEEDED";
  retryAfterSeconds?: number;
};

export type UnlockResult =
  | UnlockRefusal
  | {
      ok: true;
      device: EnrolledDevice;
      person: { id: string; name: string };
    };

function lockedOut(waitMs: number): UnlockRefusal {
  return {
    ok: false,
    status: 429,
    code: "LOCKED_OUT",
    retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
  };
}

/** Checks one unlock attempt; nothing is created here. */
export async function attemptUnlock(input: {
  secret: string | null;
  userId?: string;
  badgeCode?: string;
  pin: string;
}): Promise<UnlockResult> {
  const device = await findEnrolledDevice(input.secret);
  if (!device) return { ok: false, status: 401, code: "NOT_ENROLLED" };
  const settings = await sharedDeviceSettings(device.workspaceId);
  if (!settings.enabled) return { ok: false, status: 403, code: "TURNED_OFF" };

  // The device's budgets: a day's wrong PINs, then the lockout's waits.
  // Neither is reset when someone else gets their PIN right.
  const deviceBudget = deviceBudgetKey(device.id);
  const deviceDay = await reservePinAttempt(
    deviceBudget,
    DEVICE_DAILY_FAILURES,
  );
  if (deviceDay.wait > 0) {
    await auditLockout(device, deviceBudget, null, "daily_limit");
    return lockedOut(deviceDay.wait);
  }
  const deviceKey = deviceLockoutKey(device.id);
  const deviceWait = await beginSignInAttempt(deviceKey);
  if (deviceWait > 0) {
    await releasePinAttempt(deviceBudget);
    await auditLockout(device, deviceKey, null);
    return lockedOut(deviceWait);
  }

  let person: Person | null = null;
  if (input.userId) {
    person =
      (await findPeople(device.workspaceId, { userId: input.userId }))[0] ??
      null;
  } else if (input.badgeCode) {
    const code = normalizeBadgeCode(input.badgeCode);
    const people =
      code && code.length <= BADGE_CODE_MAX_LENGTH
        ? await findPeople(device.workspaceId, {
            badgeHash: hashBadgeCode(code),
          })
        : [];
    person = people.length === 1 ? (people[0] ?? null) : null;
  }

  // Counted for the id asked for even when it names nobody, so the answer
  // says nothing about who exists.
  const personId = person?.id ?? input.userId ?? null;
  const personKey = personId ? personLockoutKey(personId) : null;
  const personBudget = personId ? personBudgetKey(personId) : null;
  const named = person ? { id: person.id, name: person.name } : null;
  let personDay: { count: number } | null = null;
  if (personKey && personBudget) {
    const day = await reservePinAttempt(personBudget, PERSON_DAILY_FAILURES);
    if (day.wait > 0) {
      await auditLockout(device, personBudget, named, "daily_limit");
      return lockedOut(day.wait);
    }
    const personWait = await beginSignInAttempt(personKey);
    if (personWait > 0) {
      await releasePinAttempt(personBudget);
      await auditLockout(device, personKey, named);
      return lockedOut(personWait);
    }
    personDay = day;
  }

  const eligible = person && canUnlock(person) ? person : null;
  const matches = await verifyPin(eligible?.pinHash ?? null, input.pin);
  if (!eligible || !matches) {
    // Wrong PINs that keep coming are worth a look, before any limit hits.
    if (deviceDay.count % SUSTAINED_FAILURES_EVERY === 0) {
      await auditLockout(
        device,
        deviceBudget,
        null,
        "sustained",
        deviceDay.count,
      );
    }
    if (
      personBudget &&
      personDay &&
      personDay.count % SUSTAINED_FAILURES_EVERY === 0
    ) {
      await auditLockout(
        device,
        personBudget,
        named,
        "sustained",
        personDay.count,
      );
    }
    return { ok: false, status: 401, code: "WRONG_PIN" };
  }

  // The device's counts only give back this attempt; the person's own
  // short lockout ends, their day's budget stays.
  await forgiveSignInAttempt(deviceKey);
  await releasePinAttempt(deviceBudget);
  if (personKey) await clearSignInAttempts(personKey);
  if (personBudget) await releasePinAttempt(personBudget);

  if (await mustSetUpTwoFactor(eligible)) {
    return { ok: false, status: 403, code: "TWO_FACTOR_SETUP_NEEDED" };
  }
  return {
    ok: true,
    device,
    person: { id: eligible.id, name: eligible.name },
  };
}

/** Test hook. */
export function resetLockoutAuditMemory() {
  lockoutAudited.clear();
}
