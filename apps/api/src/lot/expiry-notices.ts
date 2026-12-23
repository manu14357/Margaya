import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import db from "../database";
import {
  inventoryBalanceTable,
  itemLotSettingsTable,
  lotTable,
  workspaceAppTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { notifySystem } from "../notification/system";
import { isWorkspaceGuest } from "../project/visibility";
import { HOURLY_JOB_HOLD_MS, withJobLease } from "../scheduler/leader-lock";
import { memberIdsWith } from "../utils/member-ids-with";
import { getWorkspaceTimezone, todayInTimezone } from "../utils/timezone";
import { loadLotSettings } from "./rules";
import { LOT_EVENTS, LOTS_APP_KEY } from "./types";

// Lots in stock that expire soon. The job looks every hour, on one instance
// at a time, but tells a workspace at most once a day, in its morning: one
// inbox notice for all of that day's lots, to the people who may hold lots.
// Each lot is told about once; a new expiry date makes it new again.

export const EXPIRY_NOTICE_LEASE = "lots-expiry-notices";
export const EXPIRY_NOTICE_TYPE = "lots_expiring";
const LEASE_MS = 10 * 60 * 1000;
const FROM_HOUR = 6;
const LOTS = 500;

/** ids, number and dates only. */
export type LotExpiringEvent = {
  workspaceId: string;
  lotId: string;
  itemId: string;
  number: string;
  expiresOn: string;
};

export type ExpiryNoticeOutcome = {
  degraded: boolean;
  lots: number;
  notified: number;
};

export const hourIn = (timezone: string, now: Date) =>
  Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(now),
  );

async function claimLots(workspaceId: string, today: string) {
  const [told] = await db
    .select({ id: lotTable.id })
    .from(lotTable)
    .where(
      and(
        eq(lotTable.workspaceId, workspaceId),
        eq(lotTable.expiryNoticeOn, today),
      ),
    )
    .limit(1);
  if (told) return [];
  const { nearExpiryDays } = await loadLotSettings(db, workspaceId);
  const due = db
    .select({ id: lotTable.id })
    .from(lotTable)
    .leftJoin(
      itemLotSettingsTable,
      eq(itemLotSettingsTable.itemId, lotTable.itemId),
    )
    .where(
      and(
        eq(lotTable.workspaceId, workspaceId),
        ne(lotTable.status, "rejected"),
        isNull(lotTable.expiryNoticeOn),
        sql`${lotTable.expiresOn} >= ${today}::date`,
        sql`${lotTable.expiresOn} <= ${today}::date + coalesce(${itemLotSettingsTable.nearExpiryDays}, ${nearExpiryDays})::int`,
        sql`exists (select 1 from ${inventoryBalanceTable} where ${inventoryBalanceTable.lotId} = ${lotTable.id} and ${inventoryBalanceTable.onHand} > 0)`,
      ),
    )
    .orderBy(lotTable.expiresOn, lotTable.id)
    .limit(LOTS);
  return db
    .update(lotTable)
    .set({ expiryNoticeOn: today })
    .where(and(inArray(lotTable.id, due), isNull(lotTable.expiryNoticeOn)))
    .returning({
      id: lotTable.id,
      itemId: lotTable.itemId,
      number: lotTable.number,
      expiresOn: lotTable.expiresOn,
    });
}

async function tellWorkspace(workspaceId: string, now: Date) {
  const timezone = await getWorkspaceTimezone(workspaceId);
  if (hourIn(timezone, now) < FROM_HOUR) return { lots: 0, notified: 0 };
  const today = todayInTimezone(timezone, now);
  const lots = await claimLots(workspaceId, today);
  const [first] = [...lots].sort((a, b) =>
    (a.expiresOn ?? "").localeCompare(b.expiresOn ?? ""),
  );
  if (!first) return { lots: 0, notified: 0 };
  for (const lot of lots) {
    const event: LotExpiringEvent = {
      workspaceId,
      lotId: lot.id,
      itemId: lot.itemId,
      number: lot.number,
      expiresOn: lot.expiresOn ?? "",
    };
    await publishEvent(LOT_EVENTS.expiring, event);
  }
  const people = await memberIdsWith(workspaceId, {
    lot: ["read", "hold"],
    stock: ["read"],
  });
  let notified = 0;
  for (const userId of people) {
    if (await isWorkspaceGuest(userId, workspaceId)) continue;
    notified += 1;
    await notifySystem({
      userId,
      type: EXPIRY_NOTICE_TYPE,
      // English fallbacks for email and digests; the web renders the type.
      title:
        lots.length === 1
          ? `Lot ${first.number} expires soon`
          : `${lots.length} lots expire soon`,
      content:
        lots.length === 1
          ? `Its last good day is ${first.expiresOn}.`
          : `The first is ${first.number}. Its last good day is ${first.expiresOn}.`,
      eventData: {
        workspaceId,
        lotId: lots.length === 1 ? first.id : null,
        lotNumber: first.number,
        expiresOn: first.expiresOn,
        count: lots.length,
      },
      resourceId: workspaceId,
      resourceType: "workspace",
      actorId: null,
    });
  }
  return { lots: lots.length, notified };
}

export async function tellAboutExpiringLots(
  now: Date,
): Promise<ExpiryNoticeOutcome> {
  const outcome = { degraded: false, lots: 0, notified: 0 };
  const workspaces = await db
    .select({ id: workspaceAppTable.workspaceId })
    .from(workspaceAppTable)
    .where(
      and(
        eq(workspaceAppTable.appKey, LOTS_APP_KEY),
        eq(workspaceAppTable.enabled, true),
      ),
    );
  for (const { id } of workspaces) {
    try {
      const told = await tellWorkspace(id, now);
      outcome.lots += told.lots;
      outcome.notified += told.notified;
    } catch (error) {
      outcome.degraded = true;
      console.error("lots: failed to tell about expiring lots", error);
    }
  }
  return outcome;
}

/** The scheduler entry: one bounded pass on one instance at a time. */
export function runExpiryNotices(now: Date = new Date()) {
  return withJobLease(
    EXPIRY_NOTICE_LEASE,
    () => tellAboutExpiringLots(now),
    () => ({ degraded: false, lots: 0, notified: 0 }),
    { leaseMs: LEASE_MS, holdMs: HOURLY_JOB_HOLD_MS },
  );
}
