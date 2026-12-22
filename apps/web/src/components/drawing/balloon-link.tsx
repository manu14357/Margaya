import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { BalloonMark } from "./balloon-mark";

/** A characteristic's balloon; it opens the drawing that shows it. */
export function BalloonLink({
  workspaceId,
  drawingId,
  number,
}: {
  workspaceId: string;
  drawingId: string;
  number: number;
}) {
  const { t } = useTranslation();
  return (
    <Link
      to="/dashboard/workspace/$workspaceId/quality/drawings/$drawingId"
      params={{ workspaceId, drawingId }}
      aria-label={t("quality:drawings.openBalloon", { number })}
      title={t("quality:drawings.openBalloon", { number })}
      className="relative inline-flex rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5"
    >
      <BalloonMark number={number} />
    </Link>
  );
}
