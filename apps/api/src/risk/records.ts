import { numberedRecordQueries } from "../app-record/numbered-queries";
import { registerAppRecordType } from "../app-record/registry";
import { fmeaTable, riskTable } from "../database/schema";
import { FMEA_RECORD_TYPE, RISK_RECORD_TYPE } from "./types";

// Risks and FMEAs as app records: history, files, search, scan lookup and
// task links (their actions are linked tasks). A risk about a project
// carries it, so the platform hides it from who can't see that project.

registerAppRecordType({
  type: RISK_RECORD_TYPE,
  appKey: "quality",
  icon: "shield-alert",
  permissions: { read: { risk: ["read"] }, update: { risk: ["update"] } },
  ...numberedRecordQueries({
    table: riskTable,
    columns: {
      id: riskTable.id,
      workspaceId: riskTable.workspaceId,
      number: riskTable.number,
      title: riskTable.title,
      status: riskTable.status,
      createdAt: riskTable.createdAt,
      projectId: riskTable.projectId,
    },
    path: (id) => `quality/risks/${id}`,
    archived: (row) => row.status === "closed",
  }),
});

registerAppRecordType({
  type: FMEA_RECORD_TYPE,
  appKey: "quality",
  icon: "list-tree",
  permissions: { read: { risk: ["read"] }, update: { risk: ["update"] } },
  ...numberedRecordQueries({
    table: fmeaTable,
    columns: {
      id: fmeaTable.id,
      workspaceId: fmeaTable.workspaceId,
      number: fmeaTable.number,
      title: fmeaTable.title,
      status: fmeaTable.kind,
      createdAt: fmeaTable.createdAt,
    },
    path: (id) => `quality/fmea/${id}`,
  }),
});
