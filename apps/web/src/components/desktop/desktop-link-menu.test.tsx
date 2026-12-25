import {
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopLinkMenu } from "./desktop-link-menu";

const copy = vi.hoisted(() => vi.fn(async () => true));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/lib/copy-to-clipboard", () => ({ copyToClipboard: copy }));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const PATH = "/dashboard/workspace/w1/items/item/i1";

function enterDesktopApp(openExternal = vi.fn()) {
  Object.defineProperty(window, "__MARGAYA_DESKTOP__", {
    configurable: true,
    value: { version: "1.6.0", platform: "windows", openExternal },
  });
  return openExternal;
}

function show() {
  return render(
    <>
      <table>
        <tbody>
          <tr>
            <td>
              <a href={PATH}>ITM-1</a>
            </td>
            <td>
              <span>Pump shaft</span>
              <button type="button">Edit</button>
            </td>
          </tr>
        </tbody>
      </table>
      <a href="https://docs.example.com/guide">Docs</a>
      <a href="mailto:a@b.example">Mail</a>
      <a href={PATH} onContextMenu={(event) => event.preventDefault()}>
        Own menu
      </a>
      <DesktopLinkMenu />
    </>,
  );
}

/** Right-clicks and says whether the page took the press. */
function rightClick(element: Element) {
  const event = createEvent.contextMenu(element, { clientX: 5, clientY: 9 });
  fireEvent(element, event);
  return event.defaultPrevented;
}

afterEach(() => {
  cleanup();
  copy.mockClear();
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, "__MARGAYA_DESKTOP__");
});

const NEW_WINDOW = "common:actions.openInNewWindow";

describe("DesktopLinkMenu", () => {
  it("leaves a browser its own menu", () => {
    show();
    expect(rightClick(screen.getByText("ITM-1"))).toBe(false);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens a record in a new window, from its link or anywhere in its row", async () => {
    enterDesktopApp();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    show();
    expect(rightClick(screen.getByText("Pump shaft"))).toBe(true);
    fireEvent.click(await screen.findByRole("menuitem", { name: NEW_WINDOW }));
    expect(open).toHaveBeenCalledWith(
      `${window.location.origin}${PATH}`,
      "_blank",
    );
  });

  it("copies a link's address", async () => {
    enterDesktopApp();
    show();
    rightClick(screen.getByText("ITM-1"));
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "common:filePreview.copyLink",
      }),
    );
    await waitFor(() =>
      expect(copy).toHaveBeenCalledWith(`${window.location.origin}${PATH}`),
    );
  });

  it("opens an outside link in the system browser", async () => {
    const openExternal = enterDesktopApp();
    show();
    rightClick(screen.getByText("Docs"));
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "common:filePreview.openInBrowser",
      }),
    );
    expect(openExternal).toHaveBeenCalledWith("https://docs.example.com/guide");
  });

  it("keeps out of buttons, mail links and screens with their own menu", () => {
    enterDesktopApp();
    show();
    rightClick(screen.getByText("Edit"));
    rightClick(screen.getByText("Mail"));
    rightClick(screen.getByText("Own menu"));
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
