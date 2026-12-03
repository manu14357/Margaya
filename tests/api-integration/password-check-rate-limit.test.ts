import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../apps/api/src/index";
import {
  authPost,
  resetInstanceState,
  signUpWithSession,
} from "./helpers/instance-admin";

// Better Auth reads the switch when the auth module loads, and the
// integration setup turns it off; turn it back on for this file only.
vi.hoisted(() => {
  process.env.AUTH_RATE_LIMIT_ENABLED = "true";
});

beforeEach(async () => {
  await resetInstanceState();
});

describe("requests that confirm the signed-in user's password", () => {
  it.each(["/verify-password", "/delete-user"])(
    "answers 429 to a burst of wrong passwords on %s",
    async (path) => {
      const { app } = createApp();
      const address = `owner${path.replace("/", "-")}@example.com`;
      const { cookie } = await signUpWithSession(app, address);

      const statuses: number[] = [];
      for (let attempt = 0; attempt < 7; attempt++) {
        const response = await authPost(
          app,
          path,
          { password: `wrong password ${attempt}` },
          { cookie },
        );
        statuses.push(response.status);
      }
      expect(statuses).toEqual([400, 400, 400, 400, 400, 429, 429]);

      // Nothing happened to the account.
      const signedIn = await authPost(app, "/sign-in/email", {
        email: address,
        password: "correct horse battery staple",
      });
      expect(signedIn.status).toBe(200);
    },
  );
});
