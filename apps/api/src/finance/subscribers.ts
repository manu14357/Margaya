import { subscribeToEvent } from "../events";
import { hintRecordReaders } from "../ws/record-hints";
import { FINANCE_SETTINGS_CHANGED_EVENT } from "./settings";
import { TAX_CODES_CHANGED_EVENT } from "./tax-codes";

// Finance settings and tax codes on the user socket: every member's open
// settings pages, line editors and pickers refetch. Hints name the record
// type and id only.

const EVERY_MEMBER = {};

subscribeToEvent<{ workspaceId?: string }>(
  FINANCE_SETTINGS_CHANGED_EVENT,
  async ({ workspaceId }) => {
    if (!workspaceId) return;
    await hintRecordReaders(
      { workspaceId, type: "FINANCE_SETTINGS_UPDATED" },
      EVERY_MEMBER,
    );
  },
);

subscribeToEvent<{ workspaceId?: string; taxCodeId?: string }>(
  TAX_CODES_CHANGED_EVENT,
  async ({ workspaceId, taxCodeId }) => {
    if (!workspaceId) return;
    await hintRecordReaders(
      {
        workspaceId,
        type: "TAX_CODES_UPDATED",
        recordType: "tax_code",
        recordId: taxCodeId ?? null,
      },
      EVERY_MEMBER,
    );
  },
);
