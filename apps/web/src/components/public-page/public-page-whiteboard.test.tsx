import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PublicPageContent from "./public-page-content";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(cleanup);

describe("PublicPageContent whiteboard embeds", () => {
  it("shows a published board's preview through its public link", async () => {
    const { container } = render(
      <PublicPageContent
        content={{
          type: "doc",
          content: [
            {
              type: "whiteboardEmbed",
              attrs: {
                whiteboardId: "",
                frameId: "f1",
                title: "Roadmap",
                publicToken: "tok_1",
              },
            },
          ],
        }}
      />,
    );
    const image = await waitFor(() => {
      const found = container.querySelector("img");
      expect(found).not.toBeNull();
      return found as HTMLImageElement;
    });
    expect(image.getAttribute("src")).toContain(
      "/public-whiteboard/tok_1/preview.svg?frame=f1",
    );
    expect(screen.getByText("Roadmap")).toBeInTheDocument();
    expect(
      container.querySelector('a[href="/public-whiteboard/tok_1"]'),
    ).not.toBeNull();
  });

  it("turns a board that isn't published into words", async () => {
    render(
      <PublicPageContent
        content={{
          type: "doc",
          content: [{ type: "redacted", attrs: { kind: "whiteboard" } }],
        }}
      />,
    );
    expect(
      await screen.findByText("pages:publicView.whiteboard"),
    ).toBeInTheDocument();
  });
});
