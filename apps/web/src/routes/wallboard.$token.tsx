import { createFileRoute } from "@tanstack/react-router";
import WallboardScreen from "@/components/wallboard/wallboard-screen";

// A wall screen. No sign-in: the screen link's token is the only credential,
// and it reaches this wallboard's read-only screen and nothing else.
export const Route = createFileRoute("/wallboard/$token")({
  component: RouteComponent,
});

function RouteComponent() {
  const { token } = Route.useParams();
  return <WallboardScreen token={token} />;
}
