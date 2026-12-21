import { createFileRoute } from "@tanstack/react-router";
import { CoursePage } from "@/components/training/course-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/training/courses/$courseId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, courseId } = Route.useParams();
  return (
    <CoursePage key={courseId} workspaceId={workspaceId} courseId={courseId} />
  );
}
