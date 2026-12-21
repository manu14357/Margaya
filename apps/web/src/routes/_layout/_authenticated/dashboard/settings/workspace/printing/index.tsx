import { createFileRoute } from "@tanstack/react-router";
import {
  PRINTING_TABS,
  type PrintingTab,
} from "@/components/printing/printing-labels";
import { PrintingSettings } from "@/components/printing/printing-settings";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/workspace/printing/",
)({
  // The tab lives in the URL so the designer can link back to its list.
  validateSearch: (search: Record<string, unknown>): { tab?: PrintingTab } =>
    PRINTING_TABS.includes(search.tab as PrintingTab)
      ? { tab: search.tab as PrintingTab }
      : {},
  component: RouteComponent,
});

function RouteComponent() {
  const { tab } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <PrintingSettings
      tab={tab ?? "pdf"}
      onTabChange={(next) =>
        void navigate({ search: { tab: next }, replace: true })
      }
    />
  );
}
