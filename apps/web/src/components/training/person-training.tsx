import { useTranslation } from "react-i18next";
import {
  ListRowStatic,
  MetaLine,
  RecordSection,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { useAuth } from "@/components/providers/auth-provider/hooks/use-auth";
import { usePersonTraining } from "@/hooks/queries/training/use-training";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { useDayText } from "./training-ui";

/**
 * The courses a person finished, under their skills. Only for the person
 * and for people who may assign training; nothing shows while there are none.
 */
export function PersonTrainingSection({
  workspaceId,
  userId,
}: {
  workspaceId: string;
  userId: string;
}) {
  const { t } = useTranslation();
  const day = useDayText();
  const { user } = useAuth();
  const { canAssignTraining } = useWorkspacePermission();
  const allowed =
    useWorkspaceApps(workspaceId).isEnabled("training") &&
    (user?.id === userId || canAssignTraining());
  const training = usePersonTraining(workspaceId, userId, allowed);
  const rows = training.data?.completions ?? [];
  if (!allowed || rows.length === 0) return null;
  return (
    <RecordSection id="person-training" title={t("training:person.title")}>
      <SectionList>
        {rows.map((row) => (
          <li key={row.id}>
            <ListRowStatic
              title={row.courseTitle}
              meta={
                <MetaLine
                  parts={[
                    t("training:state.doneOn", { date: day(row.completedOn) }),
                    row.score === null
                      ? null
                      : t("training:roster.score", { value: row.score }),
                  ]}
                />
              }
            />
          </li>
        ))}
      </SectionList>
    </RecordSection>
  );
}
