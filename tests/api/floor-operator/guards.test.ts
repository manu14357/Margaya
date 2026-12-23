import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const operators = new Set<string>();
const operatorAddresses = new Set<string>();

vi.mock("../../../apps/api/src/floor-operator/identity", () => ({
  isFloorOperator: vi.fn(async (userId: string | null | undefined) =>
    Boolean(userId && operators.has(userId)),
  ),
  isFloorOperatorAddress: vi.fn(async (email: string | null | undefined) =>
    Boolean(email && operatorAddresses.has(email)),
  ),
}));

const {
  refuseFloorOperatorInvitation,
  refuseFloorOperatorManagerRole,
  refuseFloorOperatorMember,
  refuseFloorOperatorSession,
} = await import("../../../apps/api/src/floor-operator/guards");
const { newDeviceSessionToken } = await import(
  "../../../apps/api/src/shared-device/tokens"
);

beforeEach(() => {
  operators.clear();
  operatorAddresses.clear();
  operators.add("op1");
  operatorAddresses.add("operator-op1@floor.margaya.invalid");
});

describe("floor operator sign-in guard", () => {
  it("refuses an operator every session but a shared device's", async () => {
    for (const token of [
      "abcdefghijklmnopqrstuvwxyz012345",
      "",
      undefined,
      // Looks close, but is not the device-session prefix.
      "mgysx_abc",
      "mgyd_abc",
    ]) {
      await expect(
        refuseFloorOperatorSession({ userId: "op1", token }),
        String(token),
      ).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it("lets the device unlock open an operator's session", async () => {
    await expect(
      refuseFloorOperatorSession({
        userId: "op1",
        token: newDeviceSessionToken(),
      }),
    ).resolves.toBeUndefined();
  });

  it("leaves everyone else's sessions alone", async () => {
    await expect(
      refuseFloorOperatorSession({ userId: "person", token: "abc" }),
    ).resolves.toBeUndefined();
    await expect(refuseFloorOperatorSession({})).resolves.toBeUndefined();
  });
});

describe("floor operator membership guards", () => {
  it("never invites an operator's address", async () => {
    await expect(
      refuseFloorOperatorInvitation("operator-op1@floor.margaya.invalid"),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      refuseFloorOperatorInvitation("worker@example.com"),
    ).resolves.toBeUndefined();
    await expect(refuseFloorOperatorInvitation(null)).resolves.toBeUndefined();
  });

  it("never adds an operator to a workspace through Better Auth", async () => {
    await expect(refuseFloorOperatorMember("op1")).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(refuseFloorOperatorMember("person")).resolves.toBeUndefined();
  });

  it("never makes an operator an owner or admin", async () => {
    for (const role of ["owner", "admin", "member,admin"]) {
      await expect(
        refuseFloorOperatorManagerRole("op1", role),
        role,
      ).rejects.toMatchObject({ statusCode: 400 });
    }
    await expect(
      refuseFloorOperatorManagerRole("op1", "member"),
    ).resolves.toBeUndefined();
    await expect(
      refuseFloorOperatorManagerRole("person", "admin"),
    ).resolves.toBeUndefined();
  });
});
