import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  effective: { emailSignIn: true, requiredProvider: null as string | null },
  role: "user" as string | null,
}));

vi.mock("../../../apps/api/src/database", async () => ({
  schema: await import("../../../apps/api/src/database/schema"),
  default: {
    select: () => ({
      from: () => ({
        innerJoin: () => ({
          where: () => ({ limit: async () => [{ role: state.role }] }),
        }),
      }),
    }),
  },
}));
vi.mock("../../../apps/api/src/instance-settings/snapshot", () => ({
  getInstanceSettings: () => ({ effective: state.effective }),
}));

const { assertPasskeySignInAllowed, passkeyOptions } = await import(
  "../../../apps/api/src/utils/passkey-options"
);

beforeEach(() => {
  state.effective = { emailSignIn: true, requiredProvider: null };
  state.role = "user";
});

describe("passkey sign-in rules", () => {
  it("needs the device to have checked the person", async () => {
    await expect(
      assertPasskeySignInAllowed({ credentialId: "c", userVerified: false }),
    ).rejects.toThrow();
    await expect(
      assertPasskeySignInAllowed({ credentialId: "c", userVerified: true }),
    ).resolves.toBeUndefined();
  });

  it("is off with local sign-in off", async () => {
    state.effective.emailSignIn = false;
    await expect(
      assertPasskeySignInAllowed({ credentialId: "c", userVerified: true }),
    ).rejects.toThrow(/Local sign-in is disabled/);
  });

  it("leaves a required provider's server to instance admins", async () => {
    state.effective.requiredProvider = "google";
    await expect(
      assertPasskeySignInAllowed({ credentialId: "c", userVerified: true }),
    ).rejects.toThrow(/Sign in with/);
    state.role = "admin";
    await expect(
      assertPasskeySignInAllowed({ credentialId: "c", userVerified: true }),
    ).resolves.toBeUndefined();
  });

  it("binds passkeys to the web app's address", () => {
    expect(passkeyOptions("https://pm.example.com:8443/")).toMatchObject({
      rpID: "pm.example.com",
      origin: "https://pm.example.com:8443",
      rpName: "Margaya",
    });
  });
});
