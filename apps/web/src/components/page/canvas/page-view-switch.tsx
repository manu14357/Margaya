import { FileText, PenTool } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import type { PageView } from "@/types/page";

type PageViewSwitchProps = {
  view: PageView;
  onChange: (view: PageView) => void;
};

/**
 * Page / Canvas: the same page as text, or as its canvas. Icons with
 * labels from `sm` up; icons alone (still named) on narrow screens.
 */
export default function PageViewSwitch({
  view,
  onChange,
}: PageViewSwitchProps) {
  const { t } = useTranslation();
  return (
    <ToggleGroup
      size="sm"
      variant="outline"
      aria-label={t("pages:canvas.switchLabel")}
      value={[view]}
      onValueChange={(values) => {
        const next = values[0];
        if (next === "page" || next === "canvas") onChange(next);
      }}
      data-slot="page-view-switch"
    >
      <Toggle
        value="page"
        aria-label={t("pages:canvas.page")}
        title={t("pages:canvas.page")}
      >
        <FileText aria-hidden="true" />
        <span className="hidden sm:inline">{t("pages:canvas.page")}</span>
      </Toggle>
      <Toggle
        value="canvas"
        aria-label={t("pages:canvas.canvas")}
        title={t("pages:canvas.canvas")}
      >
        <PenTool aria-hidden="true" />
        <span className="hidden sm:inline">{t("pages:canvas.canvas")}</span>
      </Toggle>
    </ToggleGroup>
  );
}
