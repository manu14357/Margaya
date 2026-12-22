import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Suppliers, their items and prices. unitPrice is null when the reader may
// not see prices: show "Hidden", never an empty price.

const api = () => client.purchasing[":workspaceId"].suppliers;
type Api = ReturnType<typeof api>;
const one = () => api()[":supplierId"];
type One = ReturnType<typeof one>;
type ItemApi = One["items"][":supplierItemId"];

export type SupplierList = InferResponseType<Api["$get"], 200>;
export type SupplierSummary = SupplierList["suppliers"][number];
export type SupplierStatus = SupplierSummary["status"];
export type SupplierListQuery = Omit<
  InferRequestType<Api["$get"]>["query"],
  "limit" | "cursor"
>;
export type SupplierDetail = InferResponseType<One["$get"], 200>;
export type SupplierContact = SupplierDetail["contacts"][number];
export type SupplierLocation = SupplierDetail["locations"][number];
export type CreateSupplierInput = InferRequestType<Api["$post"]>["json"];
export type UpdateSupplierInput = InferRequestType<One["$patch"]>["json"];
export type SupplierStatusInput = InferRequestType<
  One["status"]["$post"]
>["json"];
export type SupplierAction = SupplierStatusInput["action"];
export type ContactInput = InferRequestType<One["contacts"]["$post"]>["json"];
export type LocationInput = InferRequestType<One["locations"]["$post"]>["json"];
export type SupplierItemList = InferResponseType<One["items"]["$get"], 200>;
export type SupplierItem = SupplierItemList["items"][number];
export type AddSupplierItemInput = InferRequestType<
  One["items"]["$post"]
>["json"];
export type UpdateSupplierItemInput = InferRequestType<
  ItemApi["$patch"]
>["json"];
export type SupplierPriceInput = InferRequestType<
  ItemApi["prices"]["$put"]
>["json"]["prices"][number];
export type ImportSuppliersInput = InferRequestType<
  Api["import"]["$post"]
>["json"];
export type ImportSuppliersReport = InferResponseType<
  Api["import"]["$post"],
  200
>;

export type ImportSupplierItemsInput = InferRequestType<
  One["items"]["import"]["$post"]
>["json"];
export type ImportSupplierItemsReport = InferResponseType<
  One["items"]["import"]["$post"],
  200
>;

export async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export const SUPPLIERS_PAGE = 50;

export async function listSuppliers(
  workspaceId: string,
  query: SupplierListQuery,
  page: { cursor?: string; limit?: number } = {},
) {
  return json<SupplierList>(
    await api().$get({
      param: { workspaceId },
      query: {
        ...query,
        limit: String(page.limit ?? SUPPLIERS_PAGE),
        ...(page.cursor ? { cursor: page.cursor } : {}),
      },
    }),
  );
}

export async function getSupplier(workspaceId: string, supplierId: string) {
  return json<SupplierDetail>(
    await one().$get({ param: { workspaceId, supplierId } }),
  );
}

export type SupplierPerformance = InferResponseType<
  One["performance"]["$get"],
  200
>;
export type PerformanceMonths = "3" | "6" | "12";

/** Deliveries, quality and price variance; a part the caller can't see is null. */
export async function getSupplierPerformance(
  workspaceId: string,
  supplierId: string,
  months: PerformanceMonths,
) {
  return json<SupplierPerformance>(
    await one().performance.$get({
      param: { workspaceId, supplierId },
      query: { months },
    }),
  );
}

export async function createSupplier(
  workspaceId: string,
  input: CreateSupplierInput,
) {
  return json<SupplierDetail>(
    await api().$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateSupplier(
  workspaceId: string,
  supplierId: string,
  input: UpdateSupplierInput,
) {
  return json<SupplierDetail>(
    await one().$patch({ param: { workspaceId, supplierId }, json: input }),
  );
}

export async function changeSupplierStatus(
  workspaceId: string,
  supplierId: string,
  input: SupplierStatusInput,
) {
  return json<SupplierDetail>(
    await one().status.$post({
      param: { workspaceId, supplierId },
      json: input,
    }),
  );
}

export async function deleteSupplier(workspaceId: string, supplierId: string) {
  return json<{ id: string }>(
    await one().$delete({ param: { workspaceId, supplierId } }),
  );
}

export async function importSuppliers(
  workspaceId: string,
  input: ImportSuppliersInput,
) {
  return json<ImportSuppliersReport>(
    await api().import.$post({ param: { workspaceId }, json: input }),
  );
}

type Ref = { workspaceId: string; supplierId: string };

/** Adds a contact, or changes the one with `contactId`. */
export async function saveContact(
  ref: Ref & { contactId?: string },
  input: ContactInput,
) {
  const { contactId, ...param } = ref;
  return json<SupplierContact>(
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

/** Adds an address, or changes the one with `locationId`. */
export async function saveLocation(
  ref: Ref & { locationId?: string },
  input: LocationInput,
) {
  const { locationId, ...param } = ref;
  return json<SupplierLocation>(
    locationId
      ? await one().locations[":locationId"].$patch({
          param: { ...param, locationId },
          json: input,
        })
      : await one().locations.$post({ param, json: input }),
  );
}

export async function deleteLocation(ref: Ref & { locationId: string }) {
  return json<{ id: string }>(
    await one().locations[":locationId"].$delete({ param: ref }),
  );
}

export const SUPPLIER_ITEMS_PAGE = 50;

export async function listSupplierItems(
  ref: Ref,
  query: { q?: string; offset: number },
) {
  return json<SupplierItemList>(
    await one().items.$get({
      param: ref,
      query: {
        ...(query.q ? { q: query.q } : {}),
        limit: String(SUPPLIER_ITEMS_PAGE),
        offset: String(query.offset),
      },
    }),
  );
}

/** Who sells an item. */
export async function listItemSuppliers(workspaceId: string, itemId: string) {
  return json<SupplierItemList>(
    await client.purchasing[":workspaceId"]["supplier-items"].$get({
      param: { workspaceId },
      query: { itemId, limit: "200" },
    }),
  );
}

export async function addSupplierItem(ref: Ref, input: AddSupplierItemInput) {
  return json<SupplierItem>(
    await one().items.$post({ param: ref, json: input }),
  );
}

type ItemRef = Ref & { supplierItemId: string };

export async function updateSupplierItem(
  ref: ItemRef,
  input: UpdateSupplierItemInput,
) {
  return json<SupplierItem>(
    await one().items[":supplierItemId"].$patch({ param: ref, json: input }),
  );
}

export async function removeSupplierItem(ref: ItemRef) {
  return json<{ id: string }>(
    await one().items[":supplierItemId"].$delete({ param: ref }),
  );
}

export async function setSupplierItemPrices(
  ref: ItemRef,
  prices: SupplierPriceInput[],
) {
  return json<SupplierItem>(
    await one().items[":supplierItemId"].prices.$put({
      param: ref,
      json: { prices },
    }),
  );
}

export async function importSupplierItems(
  ref: Ref,
  input: ImportSupplierItemsInput,
) {
  return json<ImportSupplierItemsReport>(
    await one().items.import.$post({ param: ref, json: input }),
  );
}

export async function exportSupplierItems(ref: Ref): Promise<Blob> {
  const response = await one().items.export.$get({ param: ref });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return response.blob();
}
