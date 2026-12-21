import { client } from "@margaya/libs";
import { HttpError } from "@/lib/http-error";

export async function confirmPassword(password: string) {
  const response = await client.user.security["confirm-password"].$post({
    json: { password },
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return response.json();
}
