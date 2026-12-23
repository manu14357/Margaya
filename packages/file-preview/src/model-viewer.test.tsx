// @vitest-environment jsdom
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_LABELS } from "./labels";
import { ModelViewer, PREPARING_PATIENCE_MS } from "./model-viewer";
import type { ModelPart } from "./renderers/model-parts";
import type { BodyLook } from "./renderers/model-pose";
import {
  type ModelInput,
  type ModelPick,
  NoWebGlError,
  type OpenModel,
} from "./renderers/model-scene";

// The viewer's own decisions (what to load, when, and who gets the pointer),
// with the three.js scene replaced by a stand-in.
const scene = vi.hoisted(() => ({
  opened: [] as string[],
  broken: new Set<string>(),
  interactive: null as boolean | null,
  turned: 0,
  parts: [] as ModelPart[],
  looks: [] as BodyLook[],
  offsets: null as unknown[] | null,
  section: null as unknown,
  marks: [] as unknown[],
  pick: null as ((pick: ModelPick | null) => void) | null,
}));
vi.mock("./renderers/model-scene", () => ({
  NoWebGlError: class extends Error {},
  openModel: vi.fn(async (_mount: HTMLElement, input: ModelInput) => {
    scene.opened.push(input.extension);
    if (scene.broken.has("webgl")) throw new NoWebGlError();
    if (scene.broken.has(input.extension)) throw new Error("broken");
    const model: Partial<OpenModel> = {
      parts: scene.parts,
      chains: scene.parts.map((part) => [part.partId]),
      bodies: scene.parts.map((_, at) => ({
        centre: [at * 10, 0, 0],
        size: [4, 5, 6],
        triangles: 12,
      })),
      box: { min: [0, 0, 0], max: [20, 5, 6] },
      measures: { size: [1, 2, 3], area: null, volume: null },
      setLooks: (looks) => {
        scene.looks = [...looks];
      },
      setOffsets: (offsets) => {
        scene.offsets = offsets ? [...offsets] : null;
      },
      setSection: (section) => {
        scene.section = section;
      },
      setMarks: (points) => {
        scene.marks = [...points];
      },
      onPick: (listener) => {
        scene.pick = listener;
      },
      pickCentre: () => ({ point: [3, 4, 0], body: 0 }),
      setInteractive: (on) => {
        scene.interactive = on;
      },
      turn: () => {
        scene.turned += 1;
      },
      dispose: () => {},
    };
    return model as OpenModel;
  }),
}));

configure({ asyncUtilTimeout: 10_000 });

const FILE = "https://x.test/f";
const WEB = "https://x.test/f/model";
const source = (extra: object = {}) => ({
  name: "bracket.step",
  size: 2000,
  url: FILE,
  ...extra,
});
let requests: string[] = [];
let missing = new Set<string>();

beforeEach(() => {
  requests = [];
  missing = new Set();
  scene.opened = [];
  scene.broken = new Set();
  scene.interactive = null;
  scene.turned = 0;
  scene.parts = [];
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      requests.push(url);
      return missing.has(url)
        ? new Response(null, { status: 404 })
        : new Response(new Uint8Array([1]));
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const activate = () =>
  screen.findByRole("button", { name: DEFAULT_LABELS.modelActivate });

describe("ModelViewer", () => {
  it("loads nothing until it is near the screen, and shows the picture meanwhile", async () => {
    let seen: (entries: Array<{ isIntersecting: boolean }>) => void = () => {};
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: typeof seen) {
          seen = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    const { container } = render(
      <ModelViewer
        source={source({ webModel: { url: WEB } })}
        poster="https://x.test/f/poster"
      />,
    );
    expect(container.querySelector("img")?.src).toBe("https://x.test/f/poster");
    await act(async () => {});
    expect(requests).toEqual([]);
    act(() => seen([{ isIntersecting: true }]));
    await activate();
    expect(requests).toEqual([WEB]);
    expect(scene.opened).toEqual(["glb"]);
    expect(container.querySelector("img")).toBeNull();
  });

  it("leaves the pointer to the page until the model is chosen", async () => {
    render(
      <>
        <ModelViewer source={source({ webModel: { url: WEB } })} />
        <button type="button">elsewhere</button>
      </>,
    );
    fireEvent.click(await activate());
    expect(scene.interactive).toBe(true);
    const view = screen.getByRole("region");
    expect(document.activeElement).toBe(view);
    fireEvent.keyDown(view, { key: "ArrowLeft" });
    expect(scene.turned).toBe(1);

    const escapeKey = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      view.dispatchEvent(escapeKey);
    });
    expect(escapeKey.defaultPrevented).toBe(true);
    expect(scene.interactive).toBe(false);

    fireEvent.click(await activate());
    expect(scene.interactive).toBe(true);
    fireEvent.pointerDown(screen.getByText("elsewhere"));
    expect(scene.interactive).toBe(false);
  });

  it("reads the file itself when there is no converted model, or it is gone or broken", async () => {
    const first = render(<ModelViewer source={source()} />);
    await activate();
    expect(requests).toEqual([FILE]);
    first.unmount();

    requests = [];
    scene.opened = [];
    missing.add(WEB);
    const second = render(
      <ModelViewer source={source({ webModel: { url: WEB } })} />,
    );
    await activate();
    expect(requests).toEqual([WEB, FILE]);
    second.unmount();

    missing.clear();
    scene.opened = [];
    scene.broken.add("glb");
    render(<ModelViewer source={source({ webModel: { url: WEB } })} />);
    await activate();
    expect(scene.opened).toEqual(["glb", "step"]);
  });

  it("gives the conversion a head start, and takes whichever comes first", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { rerender } = render(<ModelViewer source={source()} preparing />);
    expect(screen.getByText(DEFAULT_LABELS.preparingModel)).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(PREPARING_PATIENCE_MS - 1000));
    expect(requests).toEqual([]);
    rerender(<ModelViewer source={source({ webModel: { url: WEB } })} />);
    await activate();
    expect(requests).toEqual([WEB]);

    cleanup();
    requests = [];
    const slow = render(<ModelViewer source={source()} preparing />);
    await act(() => vi.advanceTimersByTimeAsync(PREPARING_PATIENCE_MS + 100));
    await activate();
    expect(requests).toEqual([FILE]);
    // On screen already: the late model isn't swapped in.
    slow.rerender(<ModelViewer source={source({ webModel: { url: WEB } })} />);
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(requests).toEqual([FILE]);
  });

  it("waits for the conversion of a file the page can't read, then says why not", async () => {
    const big = source({ size: 120 * 1024 * 1024 });
    const { rerender } = render(<ModelViewer source={big} preparing />);
    await act(async () => {});
    expect(screen.getByText(DEFAULT_LABELS.preparingModel)).toBeTruthy();
    rerender(<ModelViewer source={big} />);
    await screen.findByText(
      "This file is too large to preview here (limit 80 MB).",
    );
    expect(requests).toEqual([]);

    cleanup();
    scene.broken.add("step");
    render(<ModelViewer source={source()} measures={null} />);
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        DEFAULT_LABELS.modelFailed,
      ),
    );
  });

  it("prefers what the host measured", async () => {
    render(
      <ModelViewer
        source={source({ webModel: { url: WEB } })}
        measures={{ size: [200, 150, 84], area: 141055, volume: 764430 }}
      />,
    );
    await activate();
    expect(
      [...document.querySelectorAll("dd")].map((value) => value.textContent),
    ).toEqual(["200 × 150 × 84 mm", "1,411 cm²", "764.4 cm³"]);
  });
});

describe("the viewer's tools", () => {
  const part = (id: string, name: string, bodies: number[]): ModelPart => ({
    id,
    partId: `m/${name}`,
    name,
    depth: 0,
    group: false,
    bodies,
  });
  const button = (name: string) => screen.findByRole("button", { name });
  const show = async () => {
    scene.parts = [part("p0", "Plate", [0]), part("p1", "Bolt", [1])];
    const onParts = vi.fn();
    render(<ModelViewer source={source()} onParts={onParts} />);
    fireEvent.click(await activate());
    return onParts;
  };

  it("selects a part in the model and in the list, and hides the others", async () => {
    const onParts = await show();
    expect(onParts).toHaveBeenCalledWith([
      expect.objectContaining({ id: "m/Plate", size: [4, 5, 6] }),
      expect.objectContaining({ id: "m/Bolt" }),
    ]);
    act(() => scene.pick?.({ point: [0, 0, 0], body: 1 }));
    expect(screen.getByText("Selected: Bolt")).toBeTruthy();
    expect(scene.looks.map((look) => look.color !== null)).toEqual([
      false,
      true,
    ]);
    fireEvent.click(await button(DEFAULT_LABELS.parts));
    fireEvent.click(await button(DEFAULT_LABELS.onlyThisPart));
    expect(scene.looks.map((look) => look.hidden)).toEqual([true, false]);
    fireEvent.click(await button(DEFAULT_LABELS.showAllParts));
    expect(scene.looks.some((look) => look.hidden)).toBe(false);
    act(() => scene.pick?.(null));
    expect(scene.looks.every((look) => look.color === null)).toBe(true);
  });

  it("measures between two points, from the keyboard too", async () => {
    await show();
    fireEvent.click(await button(DEFAULT_LABELS.measure));
    act(() => scene.pick?.({ point: [0, 0, 0], body: 0 }));
    expect(screen.getByText(DEFAULT_LABELS.measureSecond)).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("region"), { key: "Enter" });
    expect(screen.getByText("5 mm")).toBeTruthy();
    expect(scene.marks).toHaveLength(2);
    fireEvent.click(await button(DEFAULT_LABELS.measure));
    expect(scene.marks).toHaveLength(0);
  });

  it("cuts and explodes, and puts all back when closed", async () => {
    await show();
    fireEvent.click(await button(DEFAULT_LABELS.section));
    fireEvent.click(await button("Z"));
    expect(scene.section).toEqual({ axis: 2, at: 0.5, flip: false });
    expect(screen.getByText("3 mm")).toBeTruthy();
    fireEvent.click(await button(`Close ${DEFAULT_LABELS.section}`));
    expect(scene.section).toBeNull();
    fireEvent.click(await button(DEFAULT_LABELS.explode));
    // Half as far again from the middle of the model.
    expect(scene.offsets?.[1]).toEqual([0, -1.25, -1.5]);
    fireEvent.click(await button(`Close ${DEFAULT_LABELS.explode}`));
    expect(scene.offsets).toBeNull();
  });

  it("keeps the picture and says why where 3D can't be drawn", async () => {
    scene.broken = new Set(["webgl"]);
    const { container } = render(
      <ModelViewer source={source()} poster="https://x.test/p.png" />,
    );
    expect(await screen.findByText(DEFAULT_LABELS.modelNoWebgl)).toBeTruthy();
    expect(container.querySelector("img")?.src).toBe("https://x.test/p.png");
    expect(screen.queryByRole("alert")).toBeNull();
    // Nothing else is tried: no other file would draw either.
    expect(scene.opened).toHaveLength(1);
  });
});
