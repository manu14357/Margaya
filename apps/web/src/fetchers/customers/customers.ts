import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Customers with their contacts, addresses, part numbers and shared files.
// None of these answers holds a price: those come from price-lists.ts.

const api = () => client.customers[":workspaceId"];
type Api = ReturnType<typeof api>;
type List = Api["customers"];
const one = () => api().customers[":customerId"];
type One = ReturnType<typeof one>;

export type CustomerList = InferResponseType<List["$get"], 200>;
export type CustomerSummary = CustomerList["customers"][number];
export type CustomerStatus = CustomerSummary["status"];
export type CustomerListQuery = Omit<
  InferRequestType<List["$get"]>["query"],
  "limit" | "cursor"
>;
export type CustomerDetail = InferResponseType<One["$get"], 200>;
export type CustomerContact = CustomerDetail["contacts"][number];
export type CustomerAddress = CustomerDetail["addresses"][number];
export type CreateCustomerInput = InferRequestType<List["$post"]>["json"];
export type UpdateCustomerInput = InferRequestType<One["$patch"]>["json"];
export type CustomerStatusInput = InferRequestType<
  One["status"]["$post"]
>["json"];
export type ContactInput = InferRequestType<One["contacts"]["$post"]>["json"];
export type AddressInput = InferRequestType<One["addresses"]["$post"]>["json"];
export type CustomerDocuments = InferResponseType<
  One["documents"]["$get"],
  200
>;
export type CustomerDocumentGroup = CustomerDocuments["groups"][number];
export type CustomerDocumentKind = CustomerDocumentGroup["kind"];
export type PartNumberList = InferResponseType<
  One["part-numbers"]["$get"],
  200
>;
export type CustomerPartNumber = PartNumberList["partNumbers"][number];
export type PartNumberInput = InferRequestType<
  One["part-numbers"][":itemId"]["$put"]
>["json"];
export type ImportCustomersInput = InferRequestType<
  List["import"]["$post"]
>["json"];
export type ImportCustomersReport = InferResponseType<
  List["import"]["$post"],
  200
>;
export type SharedFileList = InferResponseType<
  Api["shared-files"]["$get"],
  200
>;
export type CustomerSharedFile = SharedFileList["files"][number];
export type ShareFileInput = InferRequestType<
  Api["shared-files"]["$post"]
>["json"];

export async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export const CUSTOMERS_PAGE = 50;

export async function listCustomers(
  workspaceId: string,
  query: CustomerListQuery,
  page: { cursor?: string; limit?: number } = {},
) {
  return json<CustomerList>(
    await api().customers.$get({
      param: { workspaceId },
      query: {
        ...query,
        limit: String(page.limit ?? CUSTOMERS_PAGE),
        ...(page.cursor ? { cursor: page.cursor } : {}),
      },
    }),
  );
}

/** The types in use, for suggestions and filters. */
export async function listCustomerTypes(workspaceId: string) {
  return json<InferResponseType<List["types"]["$get"], 200>>(
    await api().customers.types.$get({ param: { workspaceId } }),
  );
}

type Ref = { workspaceId: string; customerId: string };

export async function getCustomer(ref: Ref) {
  return json<CustomerDetail>(await one().$get({ param: ref }));
}

export async function createCustomer(
  workspaceId: string,
  input: CreateCustomerInput,
) {
  return json<CustomerDetail>(
    await api().customers.$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateCustomer(ref: Ref, input: UpdateCustomerInput) {
  return json<CustomerDetail>(await one().$patch({ param: ref, json: input }));
}

export async function changeCustomerStatus(
  ref: Ref,
  input: CustomerStatusInput,
) {
  return json<CustomerDetail>(
    await one().status.$post({ param: ref, json: input }),
  );
}

export async function deleteCustomer(ref: Ref) {
  return json<{ id: string }>(await one().$delete({ param: ref }));
}

export async function importCustomers(
  workspaceId: string,
  input: ImportCustomersInput,
) {
  return json<ImportCustomersReport>(
    await api().customers.import.$post({ param: { workspaceId }, json: input }),
  );
}

/** Quotes, orders, invoices, jobs and units of the customer, by kind. */
export async function getCustomerDocuments(ref: Ref) {
  return json<CustomerDocuments>(await one().documents.$get({ param: ref }));
}

/** Adds a contact, or changes the one with `contactId`. */
export async function saveContact(
  { contactId, ...param }: Ref & { contactId?: string },
  input: ContactInput,
) {
  return json<CustomerContact>(
    contactId
      ? await one().contacts[":contactId"].$patch({
          param: { ...param, contactId },
          json: input,
        })
      : await one().contacts.$post({ param, json: input }),
  );
}

export async function deleteContact(ref: Ref & { contactId: string }) {
  return json<{ id: string }>(
    await one().contacts[":contactId"].$delete({ param: ref }),
  );
}

/** Adds an address, or changes the one with `addressId`. */
export async function saveAddress(
  { addressId, ...param }: Ref & { addressId?: string },
  input: AddressInput,
) {
  return json<CustomerAddress>(
    addressId
      ? await one().addresses[":addressId"].$patch({
          param: { ...param, addressId },
          json: input,
        })
      : await one().addresses.$post({ param, json: input }),
  );
}

export async function deleteAddress(ref: Ref & { addressId: string }) {
  return json<{ id: string }>(
    await one().addresses[":addressId"].$delete({ param: ref }),
  );
}

export const PART_NUMBERS_PAGE = 50;

/** The customer's own numbers for your items. */
export async function listPartNumbers(
  ref: Ref,
  query: { q?: string; offset: number },
) {
  return json<PartNumberList>(
    await one()["part-numbers"].$get({
      param: ref,
      query: {
        ...(query.q ? { q: query.q } : {}),
        limit: String(PART_NUMBERS_PAGE),
        offset: String(query.offset),
      },
    }),
  );
}

/** What each customer calls one item. */
export async function listItemPartNumbers(workspaceId: string, itemId: string) {
  return json<PartNumberList>(
    await api()["customer-part-numbers"].$get({
      param: { workspaceId },
      query: { itemId, limit: "200" },
    }),
  );
}

export async function setPartNumber(
  ref: Ref & { itemId: string },
  input: PartNumberInput,
) {
  return json<CustomerPartNumber>(
    await one()["part-numbers"][":itemId"].$put({ param: ref, json: input }),
  );
}

export async function removePartNumber(ref: Ref & { itemId: string }) {
  return json<{ id: string }>(
    await one()["part-numbers"][":itemId"].$delete({ param: ref }),
  );
}

export async function listSharedFiles(
  workspaceId: string,
  query: InferRequestType<Api["shared-files"]["$get"]>["query"],
) {
  return json<SharedFileList>(
    await api()["shared-files"].$get({ param: { workspaceId }, query }),
  );
}

export async function shareFile(workspaceId: string, input: ShareFileInput) {
  return json<{ id: string }>(
    await api()["shared-files"].$post({ param: { workspaceId }, json: input }),
  );
}

export async function unshareFile(workspaceId: string, sharedFileId: string) {
  return json<{ id: string }>(
    await api()["shared-files"][":sharedFileId"].$delete({
      param: { workspaceId, sharedFileId },
    }),
  );
}
