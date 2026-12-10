import FavoriteButton from "@/components/favorite/favorite-button";

type RecordFavoriteButtonProps = {
  workspaceId: string;
  recordType: string;
  recordId: string;
  /** Shown in the sidebar until the server answers. */
  name: string;
  /** The record's path below /dashboard/workspace/{workspaceId}/. */
  path: string;
  variant?: "button" | "menu-item";
  className?: string;
};

/** The star on an app record's page: favorites store it as "<type>:<id>". */
export default function RecordFavoriteButton({
  workspaceId,
  recordType,
  recordId,
  name,
  path,
  variant,
  className,
}: RecordFavoriteButtonProps) {
  return (
    <FavoriteButton
      workspaceId={workspaceId}
      entityType="app_record"
      entityId={`${recordType}:${recordId}`}
      placeholder={{ name, details: { recordType, recordId, path } }}
      variant={variant}
      className={className}
    />
  );
}
