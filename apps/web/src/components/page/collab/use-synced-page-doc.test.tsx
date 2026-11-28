import { act, renderHook } from "@testing-library/react";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { describe, expect, it, vi } from "vitest";
import { Awareness } from "y-protocols/awareness";
import type * as Y from "yjs";
import { syncablePages } from "../page-editor/synced-page-picker";
import { CONTROL_MESSAGE_TYPE } from "./collab-protocol";
import type { CollabProvider } from "./use-page-collaboration";
import { useSyncedPageDoc } from "./use-synced-page-doc";

type Handler = (...args: unknown[]) => void;

class FakeProvider {
  awareness: Awareness;
  messageHandlers: CollabProvider["messageHandlers"] = [];
  wsconnected = false;
  synced = false;
  connect = vi.fn();
  disconnect = vi.fn();
  destroy = vi.fn();
  private handlers = new Map<string, Set<Handler>>();

  constructor(doc: Y.Doc) {
    this.awareness = new Awareness(doc);
  }

  on(event: string, handler: Handler) {
    const set = this.handlers.get(event) ?? new Set();
    set.add(handler);
    this.handlers.set(event, set);
  }

  off(event: string, handler: Handler) {
    this.handlers.get(event)?.delete(handler);
  }

  emit(event: string, ...args: unknown[]) {
    for (const handler of this.handlers.get(event) ?? []) handler(...args);
  }

  control(payload: Record<string, unknown>) {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, CONTROL_MESSAGE_TYPE);
    encoding.writeVarString(encoder, JSON.stringify(payload));
    const decoder = decoding.createDecoder(encoding.toUint8Array(encoder));
    const type = decoding.readVarUint(decoder);
    this.messageHandlers[type]?.(
      encoding.createEncoder(),
      decoder,
      this,
      true,
      type,
    );
  }
}

function setup(enabled = true) {
  const created: FakeProvider[] = [];
  const hook = renderHook(
    ({ on }) =>
      useSyncedPageDoc("src", {
        enabled: on,
        createProvider: (doc) => {
          const fake = new FakeProvider(doc);
          created.push(fake);
          return fake as unknown as CollabProvider;
        },
      }),
    { initialProps: { on: enabled } },
  );
  return { ...hook, created };
}

describe("useSyncedPageDoc", () => {
  it("opens the source page without announcing presence there", () => {
    const { result, created } = setup();
    const [provider] = created;
    expect(provider.connect).toHaveBeenCalled();
    expect(provider.awareness.getLocalState()).toBeNull();
    expect(result.current.doc).not.toBeNull();
    expect(result.current.hasSynced).toBe(false);
    act(() => provider.emit("sync", true));
    expect(result.current.hasSynced).toBe(true);
  });

  it("follows the server's write state and a terminal close", () => {
    const { result, created } = setup();
    const [provider] = created;
    expect(result.current.canWrite).toBe(false);
    act(() =>
      provider.control({ kind: "state", canWrite: true, contentVersion: 1 }),
    );
    expect(result.current.canWrite).toBe(true);
    act(() => provider.emit("closed", { code: 4403 }));
    expect(result.current.closed).toBe(true);
    expect(result.current.canWrite).toBe(false);
  });

  it("opens nothing while disabled, and closes the socket when disabled", () => {
    const off = setup(false);
    expect(off.created).toHaveLength(0);
    expect(off.result.current.doc).toBeNull();

    const on = setup(true);
    const [provider] = on.created;
    on.rerender({ on: false });
    expect(provider.destroy).toHaveBeenCalled();
    expect(on.result.current.doc).toBeNull();
  });
});

describe("syncablePages", () => {
  const page = (id: string, title: string, archivedAt: string | null = null) =>
    ({ id, title, archivedAt }) as never;

  it("leaves out the page itself and archived pages, A to Z", () => {
    expect(
      syncablePages(
        [
          page("c", "Charter"),
          page("self", "Me"),
          page("a", "Agenda"),
          page("x", "Old", "2026-01-01"),
        ],
        "",
        "self",
        "Untitled",
      ).map((entry) => entry.id),
    ).toEqual(["a", "c"]);
  });

  it("filters by title", () => {
    expect(
      syncablePages(
        [page("c", "Charter"), page("a", "Agenda")],
        "char",
        "self",
        "Untitled",
      ).map((entry) => entry.id),
    ).toEqual(["c"]);
  });
});
