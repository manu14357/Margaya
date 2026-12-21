import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  PortalAccount,
  PortalAccountList,
} from "@/fetchers/purchasing/supplier-portal";
import type { SupplierContact } from "@/fetchers/purchasing/suppliers";
import { SupplierContactsSection } from "./supplier-contacts";

const m = vi.hoisted(() => ({ listPortalAccounts: vi.fn() }));
vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: () => {} },
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/fetchers/purchasing/supplier-portal", () => ({
  listPortalAccounts: m.listPortalAccounts,
}));
vi.mock("@/hooks/mutations/purchasing/use-supplier-mutations", () => ({
  useSupplierParts: () => ({
    saveContact: { mutate: vi.fn(), isPending: false },
    deleteContact: { mutate: vi.fn(), isPending: false },
  }),
}));

const HINT = "purchasing:suppliers.contacts.portalEmailHint";
const contact = {
  id: "c1",
  name: "Ana",
  email: "ana@alpha.example",
  phone: null,
  role: null,
  isDefault: true,
} as SupplierContact;

/** What the API answers: an object that holds the accounts. */
const answer = (...accounts: Partial<PortalAccount>[]) =>
  m.listPortalAccounts.mockResolvedValue({
    accounts,
  } as PortalAccountList);

function open(button: string) {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <SupplierContactsSection
        workspaceId="w1"
        supplierId="s1"
        canEdit
        contacts={[contact]}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: button }));
}
const EDIT = "purchasing:suppliers.contacts.editNamed";

beforeEach(() => m.listPortalAccounts.mockReset());
afterEach(cleanup);

describe("a contact's email and the supplier portal", () => {
  it("says what a new email does when the contact can sign in", async () => {
    answer({ contactId: "c1", status: "active" });
    open(EDIT);
    expect(await screen.findByText(HINT)).toBeTruthy();
  });

  it("says nothing when the account is off or another contact's", async () => {
    answer(
      { contactId: "c1", status: "disabled" },
      { contactId: "c2", status: "active" },
    );
    open(EDIT);
    await vi.waitFor(() => expect(m.listPortalAccounts).toHaveBeenCalled());
    await screen.findByRole("dialog");
    expect(screen.queryByText(HINT)).toBeNull();
  });

  it("doesn't ask about accounts for a new contact", async () => {
    open("purchasing:suppliers.contacts.add");
    await screen.findByRole("dialog");
    expect(m.listPortalAccounts).not.toHaveBeenCalled();
    expect(screen.queryByText(HINT)).toBeNull();
  });
});
