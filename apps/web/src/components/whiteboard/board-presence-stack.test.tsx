import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import BoardPresenceStack from "./board-presence-stack";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
  }),
}));

afterEach(cleanup);

const person = (userId: string, name: string) => ({
  userId,
  name,
  image: null,
  color: "#2563eb",
});

describe("BoardPresenceStack", () => {
  it("shows nothing when only the viewer is on the board", () => {
    const { container } = render(
      <BoardPresenceStack presence={[person("me", "Me")]} currentUserId="me" />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("lists the other people, without the viewer", () => {
    render(
      <BoardPresenceStack
        presence={[
          person("me", "Me"),
          person("u2", "Ada"),
          person("u3", "Lin"),
        ]}
        currentUserId="me"
      />,
    );
    const list = screen.getByRole("list");
    expect(list.getAttribute("aria-label")).toContain(
      "whiteboards:screen.presence",
    );
    expect(list.getAttribute("aria-label")).toContain("Ada, Lin");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("collapses more than five people into +N", () => {
    const presence = ["a", "b", "c", "d", "e", "f", "g"].map((id) =>
      person(id, id.toUpperCase()),
    );
    render(<BoardPresenceStack presence={presence} currentUserId="me" />);
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
    expect(screen.getByText(/pages:header.presenceMore/)).toBeTruthy();
  });
});
