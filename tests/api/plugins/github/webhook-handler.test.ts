import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const verify = vi.fn();
  const receive = vi.fn();
  const done = vi.fn();
  const release = vi.fn();
  return {
    verify,
    receive,
    done,
    release,
    getGithubApp: vi.fn(),
    claimGithubDelivery: vi.fn(),
  };
});

vi.mock("../../../../apps/api/src/database", () => ({ default: {} }));
vi.mock("../../../../apps/api/src/plugins/github/utils/github-app", () => ({
  getGithubApp: mocks.getGithubApp,
  onGithubAppCreated: vi.fn(),
}));
vi.mock("../../../../apps/api/src/plugins/github/delivery-dedupe", () => ({
  claimGithubDelivery: mocks.claimGithubDelivery,
}));

const { handleGitHubWebhook } = await import(
  "../../../../apps/api/src/plugins/github/webhook-handler"
);

const DELIVERY = "72d3162e-cc78-11e3-81ab-4c9367dc0958";
const BODY = JSON.stringify({ action: "opened", issue: { number: 1 } });

function deliver(body = BODY) {
  return handleGitHubWebhook(body, "sha256=abc", "issues", DELIVERY);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.getGithubApp.mockReturnValue({
    webhooks: { verify: mocks.verify, receive: mocks.receive },
  });
  mocks.verify.mockResolvedValue(true);
  mocks.receive.mockResolvedValue(undefined);
  mocks.claimGithubDelivery.mockResolvedValue({
    done: mocks.done,
    release: mocks.release,
  });
});

describe("handleGitHubWebhook", () => {
  it("runs a verified delivery once and remembers its id", async () => {
    expect(await deliver()).toEqual({ success: true, duplicate: false });
    expect(mocks.claimGithubDelivery).toHaveBeenCalledWith(DELIVERY);
    expect(mocks.receive).toHaveBeenCalledWith({
      id: DELIVERY,
      name: "issues",
      payload: JSON.parse(BODY),
    });
    expect(mocks.done).toHaveBeenCalledOnce();
    expect(mocks.release).not.toHaveBeenCalled();
  });

  it("acknowledges a redelivery without running it again", async () => {
    mocks.claimGithubDelivery.mockResolvedValue(null);
    expect(await deliver()).toEqual({ success: true, duplicate: true });
    expect(mocks.receive).not.toHaveBeenCalled();
  });

  it("refuses a wrong signature before claiming the delivery id", async () => {
    mocks.verify.mockResolvedValue(false);
    expect(await deliver()).toEqual({ success: false });
    expect(mocks.claimGithubDelivery).not.toHaveBeenCalled();
    expect(mocks.receive).not.toHaveBeenCalled();
  });

  it("treats a malformed signature as a wrong one", async () => {
    mocks.verify.mockRejectedValue(new Error("[@octokit] bad signature"));
    expect(await deliver()).toEqual({ success: false });
    expect(mocks.claimGithubDelivery).not.toHaveBeenCalled();
  });

  it("refuses a body that is not JSON", async () => {
    expect(await deliver("{not json")).toEqual({ success: false });
    expect(mocks.claimGithubDelivery).not.toHaveBeenCalled();
  });

  it("refuses when no GitHub App is configured", async () => {
    mocks.getGithubApp.mockReturnValue(null);
    expect(await deliver()).toEqual({ success: false });
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it("releases the delivery id when a handler fails, without the reason", async () => {
    mocks.receive.mockRejectedValue(
      new Error("relation task_x does not exist at db-internal:5432"),
    );
    const result = await deliver();
    expect(result).toEqual({ success: false });
    expect(JSON.stringify(result)).not.toContain("db-internal");
    expect(mocks.release).toHaveBeenCalledOnce();
    expect(mocks.done).not.toHaveBeenCalled();
  });

  it("refuses without running the handlers when the claim cannot be stored", async () => {
    mocks.claimGithubDelivery.mockRejectedValue(new Error("db down"));
    expect(await deliver()).toEqual({ success: false });
    expect(mocks.receive).not.toHaveBeenCalled();
  });
});
