import { client } from "@margaya/libs";
import { HttpError } from "@/lib/http-error";

async function revokeConnection(connectionId: string) {
  const response = await client.user.connections[":id"].$delete({
    param: { id: connectionId },
  });

  if (!response.ok) {
    throw new HttpError(response.status, "Failed to disconnect the app");
  }

  return response.json();
}

export default revokeConnection;
