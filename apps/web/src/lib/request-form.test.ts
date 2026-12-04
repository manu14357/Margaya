import { describe, expect, it } from "vitest";
import { missingRequestFields } from "./request-form";

const form = {
  fields: {
    description: "required" as const,
    email: "optional" as const,
    name: "off" as const,
  },
  customFields: [{ id: "f1", required: true }],
};

const filled = {
  title: "Broken link",
  description: "On the pricing page",
  email: "",
  name: "",
  custom: { f1: "Web" },
};

describe("missingRequestFields", () => {
  it("passes a complete form", () => {
    expect(missingRequestFields(form, filled)).toEqual([]);
  });

  it("lists empty required fields and a bad email", () => {
    expect(
      missingRequestFields(form, {
        ...filled,
        title: " ",
        description: "",
        email: "not-an-email",
        custom: {},
      }),
    ).toEqual(["title", "description", "email", "f1"]);
  });

  it("ignores fields that are off", () => {
    expect(
      missingRequestFields(
        { ...form, fields: { ...form.fields, email: "off" } },
        { ...filled, email: "garbage" },
      ),
    ).toEqual([]);
  });
});

describe("missingRequestFields with photos and updates", () => {
  const plain = {
    fields: {
      description: "optional" as const,
      email: "off" as const,
      name: "off" as const,
    },
    customFields: [],
  };
  const values = {
    title: "Leak at press 4",
    description: "",
    email: "",
    name: "",
    custom: {},
  };

  it("asks for a photo only when the form requires one", () => {
    expect(
      missingRequestFields({ ...plain, photos: { mode: "required" } }, values),
    ).toEqual(["photos"]);
    expect(
      missingRequestFields(
        { ...plain, photos: { mode: "required" } },
        { ...values, fileCount: 1 },
      ),
    ).toEqual([]);
    expect(
      missingRequestFields({ ...plain, photos: { mode: "optional" } }, values),
    ).toEqual([]);
  });

  it("needs an address for updates: its own field when the form has no email", () => {
    expect(
      missingRequestFields(plain, { ...values, wantsUpdates: true }),
    ).toEqual(["updatesEmail"]);
    expect(
      missingRequestFields(plain, {
        ...values,
        wantsUpdates: true,
        updatesEmail: "lead@example.com",
      }),
    ).toEqual([]);
    const withEmail = {
      ...plain,
      fields: { ...plain.fields, email: "optional" as const },
    };
    expect(
      missingRequestFields(withEmail, {
        ...values,
        wantsUpdates: true,
        updatesEmail: "ignored@example.com",
      }),
    ).toEqual(["updatesEmail"]);
  });
});
