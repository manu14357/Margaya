import { beforeEach, describe, expect, it } from "vitest";
import type { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";

// Owners and due dates of Get started steps: admins set them on any step,
// everyone who reads the hub sees them, and a plan never ticks a step.

type User = typeof schema.userTable.$inferSelect;
type Step = {
  key: string;
  done: boolean;
  owner: { id: string; name: string } | null;
  dueOn: string | null;
};
type Hub = { sections: { key: string; steps: Step[] }[] };

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const member = await addWorkspaceMember(workspace.id, "member");
  const guest = await addWorkspaceMember(workspace.id, "guest");
  const { user: stranger } = await createWorkspaceMember({ role: "owner" });
  const { app } = createApp();
  const call = (as: User, method: string, path: string, body?: unknown) => {
    mockAuthenticatedSession(as);
    return app.request(`/api/workspace/${workspace.id}${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  return { owner, member, guest, stranger, call };
}

const stepOf = (hub: Hub, section: string, key: string) =>
  hub.sections
    .find((entry) => entry.key === section)
    ?.steps.find((step) => step.key === key);

describe("planning Get started steps", () => {
  it("sets and clears an owner and a date, which every reader sees", async () => {
    const s = await scene();
    const planned = await s.call(s.owner, "PUT", "/implementation/plan", {
      sectionKey: "golive",
      stepKey: "trainPeople",
      ownerId: s.member.id,
      dueOn: "2027-01-15",
    });
    expect(planned.status, await planned.clone().text()).toBe(200);
    const hub = (await planned.json()) as Hub;
    expect(stepOf(hub, "golive", "trainPeople")).toMatchObject({
      done: false,
      owner: { id: s.member.id },
      dueOn: "2027-01-15",
    });

    const seen = (await (
      await s.call(s.member, "GET", "/implementation")
    ).json()) as Hub;
    expect(stepOf(seen, "golive", "trainPeople")?.owner?.id).toBe(s.member.id);

    const cleared = (await (
      await s.call(s.owner, "PUT", "/implementation/plan", {
        sectionKey: "golive",
        stepKey: "trainPeople",
        ownerId: null,
        dueOn: null,
      })
    ).json()) as Hub;
    expect(stepOf(cleared, "golive", "trainPeople")).toMatchObject({
      owner: null,
      dueOn: null,
    });
  });

  it("refuses members, unknown steps, guests and strangers as owners, and bad dates", async () => {
    const s = await scene();
    const plan = (as: User, body: Record<string, unknown>) =>
      s.call(as, "PUT", "/implementation/plan", {
        sectionKey: "golive",
        stepKey: "goLive",
        ownerId: null,
        dueOn: null,
        ...body,
      });
    expect((await plan(s.member, { dueOn: "2027-01-15" })).status).toBe(403);
    expect(
      (await plan(s.owner, { stepKey: "noSuchStep", dueOn: "2027-01-15" }))
        .status,
    ).toBe(400);
    expect(
      (await plan(s.owner, { sectionKey: "app:quality", stepKey: "goLive" }))
        .status,
    ).toBe(400);
    expect((await plan(s.owner, { ownerId: s.guest.id })).status).toBe(400);
    expect((await plan(s.owner, { ownerId: s.stranger.id })).status).toBe(400);
    expect((await plan(s.owner, { dueOn: "2027-02-30" })).status).toBe(400);
  });
});
