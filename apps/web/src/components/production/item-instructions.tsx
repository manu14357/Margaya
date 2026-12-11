import { useTranslation } from "react-i18next";
import {
  RecordSection,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { useInstructions } from "@/hooks/queries/production/use-instructions";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { InstructionRow } from "./instructions-tab";

/**
 * "Work instructions" on an item's page: the ones written for it. Nothing
 * while Production is off or the item has none.
 */
export function ItemInstructionsSection({
  workspaceId,
  itemId,
}: {
  workspaceId: string;
  itemId: string;
}) {
  const { t } = useTranslation();
  const apps = useWorkspaceApps(workspaceId);
  const { canReadWorkInstructions } = useWorkspacePermission();
  const { data } = useInstructions(
    workspaceId,
    { itemId },
    { enabled: apps.isEnabled("production") && canReadWorkInstructions() },
  );
  const rows = data?.pages[0]?.instructions ?? [];
  if (rows.length === 0) return null;
  return (
    <RecordSection
      id="item-instructions"
      title={t("production:instructions.item.title")}
    >
      <SectionList>
        {rows.map((row) => (
          <InstructionRow
            key={row.id}
            workspaceId={workspaceId}
            instruction={row}
            showItem={false}
          />
        ))}
      </SectionList>
    </RecordSection>
  );
}
