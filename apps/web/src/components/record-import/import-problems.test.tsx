import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ImportProblems } from "./import-problems";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    // The reader's language, for the codes it has words for.
    t: (key: string, values: Record<string, unknown>) => {
      if (key === "setupChecklist:import.reasons.too_long") {
        return `Höchstens ${values.max} Zeichen`;
      }
      if (key === "setupChecklist:import.cell") {
        return `Zeile ${values.row}, ${values.column}: ${values.message}`;
      }
      if (key === "setupChecklist:import.row") {
        return `Zeile ${values.row}: ${values.message}`;
      }
      return String(values.defaultValue ?? key);
    },
  }),
}));

describe("ImportProblems", () => {
  it("puts codes into the reader's words, with the row and column", () => {
    render(
      <ImportProblems
        problems={[
          {
            row: 3,
            column: "name",
            code: "too_long",
            values: { max: 60 },
            message: "At most 60 characters",
          },
          {
            row: 4,
            column: null,
            code: "made_up_later",
            values: {},
            message: "Something new",
          },
          {
            row: 0,
            column: null,
            code: "negative_stock",
            values: {},
            message: "Not enough",
          },
        ]}
        describe={({ code }) =>
          code === "negative_stock" ? "Zu wenig Bestand" : null
        }
      />,
    );
    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual([
      "Zeile 3, name: Höchstens 60 Zeichen",
      // A code newer than this page keeps the API's own sentence.
      "Zeile 4: Something new",
      "Zu wenig Bestand",
    ]);
  });
});
