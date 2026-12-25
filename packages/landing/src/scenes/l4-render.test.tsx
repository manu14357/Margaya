import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import messages from "../../../../i18n/en-US.json";
import { LandingCopyProvider } from "../copy";
import { type DemoScene, finalStateOf, scriptActions } from "../demo";
import { type LandingLinks, LandingLinksProvider } from "../links";
import { createAnalyticsScene } from "./analytics/analytics-scene";
import { ApiDemo } from "./api/api-card";
import { createAskScene } from "./ask/ask-scene";
import { createAuditLogScene } from "./audit-log/audit-log-scene";
import { createDocsScene } from "./docs/docs-scene";
import { createIntegrationsScene } from "./integrations/integrations-scene";
import { createJiraScene } from "./jira/jira-scene";
import { createMcpScene } from "./mcp/mcp-scene";
import { createPlantScene } from "./plant/plant-scene";
import { createPublicBoardScene } from "./public-board/public-board-scene";
import { createTraceScene } from "./trace/trace-scene";
import { createTrashScene } from "./trash/trash-scene";
import { createScheduleViewScene } from "./view-schedule/view-schedule-scene";
import { createWorklistScene } from "./worklist/worklist-scene";

const copy = messages.landing;
const demo = copy.demo;

const links = {
  home: "/",
  signIn: "/sign-in",
  signUp: "/sign-up",
  selfHost: "/docs/install",
  docs: "/docs",
  apiReference: "/docs/api",
  github: "https://example.com/margaya",
  features: {
    plan: "/features/plan",
    views: "/features/views",
    ai: "/features/ai",
    docs: "/features/docs",
    automate: "/features/automate",
    manufacturing: "/features/manufacturing",
    selfHost: "/features/self-host",
  },
} as LandingLinks;

// biome-ignore lint/suspicious/noExplicitAny: scenes differ in state types.
const scenes: DemoScene<any, any>[] = [
  createDocsScene(demo),
  createDocsScene(demo, "together"),
  createDocsScene(demo, "slash"),
  createDocsScene(demo, "tasks"),
  createAnalyticsScene(),
  createAuditLogScene(),
  createTrashScene(),
  createIntegrationsScene(),
  createMcpScene(demo),
  createAskScene(demo),
  createJiraScene(),
  createPublicBoardScene(demo),
  createPlantScene(),
  createScheduleViewScene(),
  createWorklistScene(),
  createTraceScene(),
];

function show(node: React.ReactNode) {
  return render(
    <LandingCopyProvider copy={copy}>
      <LandingLinksProvider links={links}>{node}</LandingLinksProvider>
    </LandingCopyProvider>,
  );
}

afterEach(cleanup);

// Each test renders every frame of a scene: about half a second on an idle
// machine, but CPU-bound, so a busy one or a small CI runner can pass the
// default 5 s.
const SCENE_TIMEOUT_MS = 20_000;

describe("L4 scenes render", { timeout: SCENE_TIMEOUT_MS }, () => {
  for (const scene of scenes) {
    it(`${scene.id}: renders the first and final frames, wide and compact`, () => {
      for (const state of [scene.initialState, finalStateOf(scene)]) {
        for (const compact of [false, true]) {
          const view = show(
            scene.render({
              state,
              dispatch: () => {},
              interactive: false,
              compact,
            }),
          );
          expect(view.container.textContent).not.toBe("");
          view.unmount();
        }
      }
    });

    it(`${scene.id}: every scripted target exists when the script reaches it`, () => {
      // Replays the script, rendering each frame, and checks the next
      // step's target is on screen (a missing one would be silently skipped).
      let state = scene.initialState;
      const missing: string[] = [];
      const steps: typeof scene.script = scene.script.flatMap((item) =>
        item.kind === "parallel" ? item.tracks.flat() : [item],
      );
      for (const item of steps) {
        const view = show(
          scene.render({
            state,
            dispatch: () => {},
            interactive: false,
            compact: false,
          }),
        );
        const aims =
          item.kind === "drag"
            ? [item.from, item.to]
            : "target" in item
              ? [item.target]
              : [];
        for (const target of aims) {
          if (!view.container.querySelector(`[data-demo="${target}"]`)) {
            missing.push(target);
          }
        }
        view.unmount();
        for (const action of scriptActions([item])) {
          state = scene.reducer(state, action);
        }
      }
      expect(missing).toEqual([]);
    });
  }

  it("api: renders the snippet with its caption", () => {
    const view = show(<ApiDemo />);
    expect(view.container.textContent).toContain("/api/task/$PROJECT_ID");
    expect(view.container.textContent).toContain(copy.scenes.api.caption);
  });
});
