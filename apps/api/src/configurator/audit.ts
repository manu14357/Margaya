import type { AuditInput } from "../audit-log/record";
import { CONFIGURATOR_EVENTS } from "./types";

// Audit entries for engineering: who changed the material number pattern,
// who imported (counts only) and who declared compliance (subject and
// regulation, never a document's content).

type EventData = Record<string, unknown>;
type Mapper = (data: EventData) => Promise<AuditInput | null>;

const str = (value: unknown): string | null =>
  typeof value === "string" && value ? value : null;
const count = (value: unknown) => (typeof value === "number" ? value : 0);

export const CONFIGURATOR_AUDIT_EVENTS: Record<string, Mapper> = {
  [CONFIGURATOR_EVENTS.settingsChanged]: async (data) => {
    const workspaceId = str(data.workspaceId);
    if (!workspaceId) return null;
    return {
      workspaceId,
      action: "engineering.settings_changed",
      target: { type: "engineering_settings", id: workspaceId, label: null },
      metadata: { materialNumberPattern: str(data.materialNumberPattern) },
      actor: { userId: str(data.userId) },
    };
  },
  [CONFIGURATOR_EVENTS.imported]: async (data) => {
    const workspaceId = str(data.workspaceId);
    if (!workspaceId) return null;
    return {
      workspaceId,
      action: "engineering.data_imported",
      target: { type: "engineering_import", id: workspaceId, label: null },
      metadata: {
        created: count(data.created),
        updated: count(data.updated),
        boms: count(data.boms),
        files: count(data.files),
      },
      actor: { userId: str(data.userId) },
    };
  },
  [CONFIGURATOR_EVENTS.declarationChanged]: async (data) => {
    const workspaceId = str(data.workspaceId);
    const declarationId = str(data.declarationId);
    if (!workspaceId || !declarationId) return null;
    return {
      workspaceId,
      action: "compliance.declaration_changed",
      target: {
        type: "compliance_declaration",
        id: declarationId,
        label: str(data.regulation),
      },
      metadata: {
        itemId: str(data.itemId),
        supplierId: str(data.supplierId),
        regulation: str(data.regulation),
      },
      actor: { userId: str(data.userId) },
    };
  },
};
