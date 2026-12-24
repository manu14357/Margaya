import { describe, expect, it } from "vitest";
import { z } from "zod";
import { requestIssueMessage } from "../../../apps/api/src/utils/request-issue";

function message(schema: z.ZodType, value: unknown) {
  const issue = schema.safeParse(value).error?.issues[0];
  return issue ? requestIssueMessage(issue) : null;
}

describe("requestIssueMessage", () => {
  it("says in plain words what is wrong", () => {
    expect(message(z.string().min(1), "")).toBe("can't be empty");
    expect(message(z.string().min(3), "a")).toBe("needs at least 3 characters");
    expect(message(z.string().max(2), "abc")).toBe(
      "needs at most 2 characters",
    );
    expect(message(z.number().min(5), 1)).toBe("must be at least 5");
    expect(message(z.number().positive(), 0)).toBe("must be more than 0");
    expect(message(z.array(z.string()).min(1), [])).toBe(
      "needs at least one entry",
    );
    expect(message(z.string(), undefined)).toBe("is missing");
  });

  it("names the kind of value a field wants", () => {
    expect(message(z.number().int(), 1.5)).toBe("must be a whole number");
    expect(message(z.number(), "3")).toBe("must be a number");
    expect(message(z.string(), null)).toBe("can't be empty");
    expect(message(z.string(), 3)).toBe("must be text");
    expect(message(z.enum(["add", "set"]), "x")).toBe(
      "must be one of: add, set",
    );
    expect(message(z.string().regex(/^[a-z]+$/), "A 1")).toBe(
      "isn't written the right way",
    );
    expect(message(z.iso.date(), "2026-02-30")).toBe(
      "Use a date like 2026-12-31",
    );
  });

  it("keeps a schema's own message and any other", () => {
    expect(message(z.string().min(1, "Name the site"), "")).toBe(
      "Name the site",
    );
    expect(message(z.email(), "nope")).toBe("Invalid email address");
  });
});
