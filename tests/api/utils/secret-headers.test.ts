import { expect, it } from "vitest";
import { withoutSecretHeaders } from "../../../apps/api/src/utils/secret-headers";

it("takes credentials out of a reported request, however they are written", () => {
  const event = withoutSecretHeaders({
    message: "boom",
    request: {
      url: "https://pm.test/api/public-supplier/order",
      headers: {
        "x-share-token": "SECRET",
        "X-Share-Token": "SECRET",
        Authorization: "Bearer SECRET",
        "X-API-KEY": "SECRET",
        "x-supplier-session": "SECRET",
        "X-Supplier-Session": "SECRET",
        "X-Portal-Invite": "SECRET",
        "content-type": "application/json",
      },
    },
  });
  expect(event).toEqual({
    message: "boom",
    request: {
      url: "https://pm.test/api/public-supplier/order",
      headers: { "content-type": "application/json" },
    },
  });
});

it("leaves an event without a request alone", () => {
  expect(withoutSecretHeaders({ request: {} })).toEqual({ request: {} });
  expect(withoutSecretHeaders({})).toEqual({});
});
