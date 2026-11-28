import { Link } from "@tanstack/react-router";
import { FileText } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Alert, AlertAction, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

type PageCanvasBannerProps = {
  workspaceId: string;
  projectId: string;
  pageId: string;
};

/**
 * On a board that is a page's canvas, opened as a board (from search,
 * favorites or a link): it belongs to its page, one click away.
 */
export default function PageCanvasBanner({
  workspaceId,
  projectId,
  pageId,
}: PageCanvasBannerProps) {
  const { t } = useTranslation();
  return (
    <div className="px-2 pt-2 print:hidden">
      <Alert variant="info">
        <FileText />
        <AlertTitle>{t("whiteboards:screen.pageCanvas")}</AlertTitle>
        <AlertAction>
          <Button
            size="xs"
            variant="outline"
            render={
              <Link
                to="/dashboard/workspace/$workspaceId/project/$projectId/pages/$pageId"
                params={{ workspaceId, projectId, pageId }}
                search={{ view: "canvas" }}
              />
            }
          >
            {t("whiteboards:screen.openPage")}
          </Button>
        </AlertAction>
      </Alert>
    </div>
  );
}
