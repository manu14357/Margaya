import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { gaugeTable, registerItemTable } from "../database/schema";
import { isQualityAppOn } from "./platform";
import { assertFindingsCleared, gaugeStatus, gaugeUseFindings } from "./rules";
import { gaugeClock, qualitySettings } from "./settings";
import type { GaugeStatus } from "./types";

/**
 * The gauge gate for one measured answer, run by every path that records
 * one (the run screen, API keys, MCP, floor devices and the one-call
 * record). The gauge must be a gauge of the run's workspace while the
 * Quality app is on; a retired one is always refused, one out of
 * calibration is refused by default or needs its warning acknowledged when
 * the workspace gate is set to warn. Returns
 * the status to keep on the answer.
 */
export async function checkGaugeUse(input: {
  workspaceId: string;
  gaugeId: string;
  acknowledged?: readonly string[];
  now?: Date;
}): Promise<GaugeStatus> {
  if (!(await isQualityAppOn(input.workspaceId))) {
    throw new HTTPException(400, {
      message: "Gauges on answers need the Quality app",
    });
  }
  const [gauge] = await db
    .select({
      lastResult: gaugeTable.lastResult,
      lastCalibratedAt: gaugeTable.lastCalibratedAt,
      nextCalibrationDue: gaugeTable.nextCalibrationDue,
      registerStatus: registerItemTable.status,
    })
    .from(gaugeTable)
    .innerJoin(
      registerItemTable,
      eq(registerItemTable.id, gaugeTable.registerItemId),
    )
    .where(
      and(
        eq(gaugeTable.registerItemId, input.gaugeId),
        eq(gaugeTable.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (!gauge) {
    throw new HTTPException(400, {
      message: "The gauge is not a gauge of this workspace",
    });
  }
  const settings = await qualitySettings(input.workspaceId);
  const status = gaugeStatus(
    gauge,
    input.now ?? new Date(),
    await gaugeClock(input.workspaceId, settings),
  );
  assertFindingsCleared(
    gaugeUseFindings(
      status,
      settings.gaugeGate,
      gauge.registerStatus === "retired",
    ),
    input.acknowledged,
  );
  return status;
}
