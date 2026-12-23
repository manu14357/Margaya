import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { type Editor, EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import type { MentionMember } from "./mention-list";
import { MentionSuggestion } from "./mention-suggestion";

let editor: Editor | null = null;

function Harness({ getMembers }: { getMembers: () => MentionMember[] }) {
  editor = useEditor({
    extensions: [StarterKit, MentionSuggestion.configure({ getMembers })],
    content: "<p></p>",
  });
  return <EditorContent editor={editor} />;
}

const type = (text: string) =>
  act(async () => {
    editor?.commands.insertContent(text);
  });

const MIA: MentionMember = { id: "u1", label: "Mia Member", image: null };
const OLIVIA: MentionMember = { id: "u2", label: "Olivia Owner", image: null };

afterEach(() => cleanup());

describe("MentionSuggestion", () => {
  it("offers the members the text matches", async () => {
    render(<Harness getMembers={() => [MIA, OLIVIA]} />);
    await type("@mia");
    expect(
      await screen.findByRole("button", { name: /Mia Member/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Olivia Owner/ })).toBeNull();
  });

  it("shows the members once they load, without another key", async () => {
    let members: MentionMember[] = [];
    render(<Harness getMembers={() => members} />);
    await type("@mia");
    expect(screen.queryByRole("button", { name: /Mia Member/ })).toBeNull();

    members = [MIA, OLIVIA];
    expect(
      await screen.findByRole("button", { name: /Mia Member/ }),
    ).toBeInTheDocument();
  });

  it("leaves the focus in the text when a name is clicked", async () => {
    render(<Harness getMembers={() => [MIA]} />);
    await type("@mia");
    const name = await screen.findByRole("button", { name: /Mia Member/ });
    // A prevented mouse press never moves the focus to the button.
    expect(fireEvent.mouseDown(name)).toBe(false);
  });
});
