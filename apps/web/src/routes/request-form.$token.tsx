import { createFileRoute } from "@tanstack/react-router";
import RequestFormPage from "@/components/request-form/request-form-page";

// The public request form (#8). Outside the signed-in layout: anyone with
// the link can send a request; nothing of the workspace is shown. A QR
// label's link adds ?preset=<id> to fill in (and maybe lock) some fields.
export const Route = createFileRoute("/request-form/$token")({
  validateSearch: (raw: Record<string, unknown>): { preset?: string } =>
    typeof raw.preset === "string" && raw.preset.length <= 64
      ? { preset: raw.preset }
      : {},
  component: RouteComponent,
});

function RouteComponent() {
  const { token } = Route.useParams();
  const { preset } = Route.useSearch();
  return <RequestFormPage token={token} preset={preset} />;
}
