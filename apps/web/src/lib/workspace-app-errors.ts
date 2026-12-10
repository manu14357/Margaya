import { type AppKey, isAppKey } from "@margaya/apps";

export type AppSwitchRefusal = {
  code: "APP_REQUIRES" | "APP_REQUIRED_BY" | "APP_IN_USE";
  message: string;
  apps: AppKey[];
};

/**
 * Reads the 409 a switch answers with when it is refused (apps to switch
 * first, or the app is in use). Null for any other error.
 */
export function appSwitchRefusal(error: unknown): AppSwitchRefusal | null {
  if (!error || typeof error !== "object") return null;
  const { status, message } = error as { status?: unknown; message?: unknown };
  if (status !== 409 || typeof message !== "string") return null;
  try {
    const body = JSON.parse(message) as Partial<AppSwitchRefusal>;
    if (
      body.code !== "APP_REQUIRES" &&
      body.code !== "APP_REQUIRED_BY" &&
      body.code !== "APP_IN_USE"
    ) {
      return null;
    }
    return {
      code: body.code,
      message: typeof body.message === "string" ? body.message : "",
      apps: Array.isArray(body.apps) ? body.apps.filter(isAppKey) : [],
    };
  } catch {
    return null;
  }
}
