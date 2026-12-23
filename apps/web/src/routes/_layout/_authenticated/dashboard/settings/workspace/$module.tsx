import { createFileRoute } from "@tanstack/react-router";
import { ModuleSettingsPage } from "@/components/settings/module-settings-page";

// Settings → Manufacturing → one module (production, inventory, ...). The
// static settings pages (general, roles, ...) win over this route.
export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/workspace/$module",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { module } = Route.useParams();
  return <ModuleSettingsPage module={module} />;
}
