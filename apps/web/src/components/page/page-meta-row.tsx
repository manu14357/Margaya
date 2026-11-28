import PageCollectionsButton from "./collections/page-collections-button";
import JournalDayBar from "./journal/journal-day-bar";
import PageTagsBar from "./page-tags/page-tags-bar";

type PageMetaRowProps = {
  page: {
    id: string;
    ownerId: string | null;
    journalDate: string | null;
    tagIds: string[];
    capabilities: { canEdit: boolean };
  };
  workspaceId: string;
  projectId: string;
  userId: string | undefined;
};

/** Under the page title: the journal day (own entries) and the tags. */
export default function PageMetaRow({
  page,
  workspaceId,
  projectId,
  userId,
}: PageMetaRowProps) {
  return (
    <>
      {page.journalDate && userId && page.ownerId === userId && (
        <JournalDayBar
          workspaceId={workspaceId}
          projectId={projectId}
          userId={userId}
          day={page.journalDate}
        />
      )}
      <PageTagsBar
        page={page}
        projectId={projectId}
        workspaceId={workspaceId}
        trailing={
          <PageCollectionsButton workspaceId={workspaceId} pageId={page.id} />
        }
      />
    </>
  );
}
