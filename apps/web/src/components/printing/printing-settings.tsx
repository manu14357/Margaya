import { useTranslation } from "react-i18next";
import {
  SettingsGroup,
  SettingsGroupMessage,
  SettingsPage,
  SettingsReadOnlyNotice,
} from "@/components/settings-layout";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { LabelDesignsTab } from "./label-designs-tab";
import { PdfLayoutsTab } from "./pdf-layouts-tab";
import { PrintQueueTab } from "./print-queue-tab";
import { PrintersTab } from "./printers-tab";
import type { PrintingTab } from "./printing-labels";

const TAB_KEYS: Record<PrintingTab, string> = {
  pdf: "printing:tabs.pdf",
  labels: "printing:tabs.labels",
  printers: "printing:tabs.printers",
  queue: "printing:tabs.queue",
};

/** Settings → Printing: PDF layouts, label designs, printers and the queue. */
export function PrintingSettings({
  tab,
  onTabChange,
}: {
  tab: PrintingTab;
  onTabChange: (tab: PrintingTab) => void;
}) {
  const { t } = useTranslation();
  const {
    workspace,
    canReadPrinting,
    canManagePrinting,
    isCheckingPermissions,
  } = useWorkspacePermission();
  const workspaceId = workspace?.id;
  const canManage = !isCheckingPermissions && canManagePrinting();

  const body = () => {
    if (!workspaceId || isCheckingPermissions) {
      return (
        <SettingsGroup>
          <SettingsGroupMessage>{t("printing:loading")}</SettingsGroupMessage>
        </SettingsGroup>
      );
    }
    if (!canReadPrinting()) {
      return (
        <SettingsGroup>
          <SettingsGroupMessage>{t("printing:noAccess")}</SettingsGroupMessage>
        </SettingsGroup>
      );
    }
    return (
      <Tabs
        value={tab}
        onValueChange={(value) => onTabChange(value as PrintingTab)}
      >
        <TabsList
          className="max-w-full overflow-x-auto"
          data-tip="printing.tabs"
        >
          {(Object.keys(TAB_KEYS) as PrintingTab[]).map((key) => (
            <TabsTab key={key} value={key}>
              {t(TAB_KEYS[key])}
            </TabsTab>
          ))}
        </TabsList>
        <TabsPanel value="pdf" className="pt-4">
          <PdfLayoutsTab workspaceId={workspaceId} canManage={canManage} />
        </TabsPanel>
        <TabsPanel value="labels" className="pt-4">
          <LabelDesignsTab workspaceId={workspaceId} canManage={canManage} />
        </TabsPanel>
        <TabsPanel value="printers" className="pt-4">
          <PrintersTab workspaceId={workspaceId} canManage={canManage} />
        </TabsPanel>
        <TabsPanel value="queue" className="pt-4">
          <PrintQueueTab workspaceId={workspaceId} canManage={canManage} />
        </TabsPanel>
      </Tabs>
    );
  };

  return (
    <SettingsPage
      title={t("printing:title")}
      description={t("printing:description")}
      width="wide"
      notice={
        !isCheckingPermissions && canReadPrinting() && !canManage ? (
          <SettingsReadOnlyNotice>
            {t("printing:readOnly")}
          </SettingsReadOnlyNotice>
        ) : undefined
      }
    >
      {body()}
    </SettingsPage>
  );
}
