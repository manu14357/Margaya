import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { Dialog, DialogContent, DialogTitle } from "./dialog";

afterEach(cleanup);

function Page({ removeOpener = false }: { removeOpener?: boolean }) {
  const [open, setOpen] = useState(false);
  const [gone, setGone] = useState(false);
  return (
    <>
      {!gone && (
        <button type="button" onClick={() => setOpen(true)}>
          Add group
        </button>
      )}
      {open && (
        <Dialog
          open
          onOpenChange={(next) => {
            setOpen(next);
            if (!next) setGone(removeOpener);
          }}
        >
          <DialogContent>
            <DialogTitle>New group</DialogTitle>
            <input aria-label="Name" />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

async function openAndClose() {
  const button = screen.getByRole("button", { name: "Add group" });
  button.focus();
  fireEvent.click(button);
  const field = await screen.findByLabelText("Name");
  field.focus();
  fireEvent.keyDown(field, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  return button;
}

describe("ReturnFocus", () => {
  it("goes back to the button when a dialog that is only mounted while open closes", async () => {
    render(<Page />);
    const button = await openAndClose();
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it("does nothing when the button is gone", async () => {
    render(<Page removeOpener />);
    await openAndClose();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.activeElement).toBe(document.body);
  });
});
