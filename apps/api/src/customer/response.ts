import {
  CUSTOMER_CONTACT_ROLES,
  CUSTOMER_FILE_KINDS,
  CUSTOMER_STATUSES,
  INCOTERMS,
} from "../database/schema";
import { responseTimestamp, z } from "../openapi";
import { recordImportReportSchema } from "../record-import";
import { CUSTOMER_DOCUMENT_KINDS } from "./documents";

// Responses of the customer folder. Customer responses hold no prices; the
// price list ones are only served with sales_price:read.

const status = z.enum(CUSTOMER_STATUSES);
const person = z
  .object({
    id: z.string(),
    name: z.string(),
    image: z.string().nullable(),
  })
  .nullable();
const customerRef = z.object({
  id: z.string(),
  number: z.string(),
  name: z.string(),
});
const itemRef = z.object({
  id: z.string(),
  number: z.string(),
  revision: z.string(),
  name: z.string(),
});

export const deletedSchema = z
  .object({ id: z.string(), deleted: z.literal(true) })
  .openapi("DeletedCustomerRecord");

export const customerContactSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    role: z.enum(CUSTOMER_CONTACT_ROLES),
    isPrimary: z.boolean(),
    notes: z.string().nullable(),
  })
  .openapi("CustomerContact");

export const customerAddressSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    line1: z.string().nullable(),
    line2: z.string().nullable(),
    city: z.string().nullable(),
    region: z.string().nullable(),
    postalCode: z.string().nullable(),
    country: z.string().nullable(),
    isShipTo: z.boolean(),
    isBillTo: z.boolean(),
    notes: z.string().nullable(),
  })
  .openapi("CustomerAddress");

export const customerListSchema = z
  .object({
    customers: z.array(
      customerRef
        .extend({
          status,
          type: z.string().nullable(),
          currency: z.string(),
          email: z.string().nullable(),
          phone: z.string().nullable(),
          owner: person,
          contact: z
            .object({
              id: z.string(),
              name: z.string(),
              email: z.string().nullable(),
              phone: z.string().nullable(),
            })
            .nullable()
            .openapi({ description: "The primary contact." }),
          updatedAt: responseTimestamp,
        })
        .openapi("CustomerSummary"),
    ),
    total: z.number().int(),
    nextCursor: z.string().nullable(),
  })
  .openapi("CustomerList");

export const customerTypesSchema = z
  .object({
    types: z.array(z.object({ type: z.string(), customers: z.number().int() })),
  })
  .openapi("CustomerTypes");

export const customerDetailSchema = customerRef
  .extend({
    status,
    type: z.string().nullable(),
    owner: person,
    currency: z.string(),
    paymentTerms: z.string().nullable(),
    paymentDays: z.number().int().nullable(),
    shippingMethod: z.string().nullable(),
    incoterm: z.enum(INCOTERMS).nullable(),
    carrier: z.string().nullable(),
    priceList: z
      .object({ id: z.string(), name: z.string() })
      .nullable()
      .openapi({ description: "Null without sales_price:read." }),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    website: z.string().nullable(),
    taxId: z.string().nullable(),
    taxPercent: z.string(),
    notes: z.string().nullable(),
    externalRef: z.string().nullable(),
    contacts: z.array(customerContactSchema),
    addresses: z.array(customerAddressSchema),
    partNumberCount: z.number().int(),
    canDelete: z.boolean().openapi({
      description:
        "False without customer:delete, and once a document, unit or opportunity names the customer.",
    }),
    createdAt: responseTimestamp,
    createdBy: person,
    updatedAt: responseTimestamp,
  })
  .openapi("CustomerDetail");

export const customerDocumentsSchema = z
  .object({
    groups: z
      .array(
        z.object({
          kind: z.enum(CUSTOMER_DOCUMENT_KINDS),
          total: z.number().int(),
          entries: z.array(
            z.object({
              id: z.string(),
              number: z.string().nullable(),
              title: z.string().nullable(),
              status: z.string(),
              date: responseTimestamp,
              projectId: z.string().optional().openapi({
                description: "For an opportunity, whose id is its task's.",
              }),
            }),
          ),
        }),
      )
      .openapi({
        description:
          "One group per kind the caller may read, the newest 50 of each.",
      }),
  })
  .openapi("CustomerDocuments");

export const customerPartNumberSchema = z
  .object({
    partNumber: z.string(),
    description: z.string().nullable(),
    updatedAt: responseTimestamp,
    customer: customerRef.extend({ status }),
    item: itemRef,
  })
  .openapi("CustomerPartNumber");
export const customerPartNumberListSchema = z
  .object({
    partNumbers: z.array(customerPartNumberSchema),
    total: z.number().int(),
  })
  .openapi("CustomerPartNumberList");

export const customerImportReportSchema = recordImportReportSchema
  .extend({
    existing: z.enum(["skip", "update"]),
    checkedAt: z.string(),
    differences: z
      .array(
        z.object({
          number: z.string(),
          name: z.string(),
          fields: z.array(z.string()),
        }),
      )
      .openapi({
        description:
          "Customers the file differs from, with the fields, at most 200.",
      }),
    similar: z
      .array(
        z.object({
          name: z.string(),
          number: z.string(),
          existingName: z.string(),
        }),
      )
      .openapi({
        description:
          "New rows that look like a customer already there, at most 200.",
      }),
  })
  .openapi("CustomerImportReport");

export const customerPriceSchema = z
  .object({
    currency: z.string(),
    unitPrice: z.string().nullable().openapi({
      description: "Null when no price list prices the item.",
    }),
    source: z.string().nullable().openapi({
      description: "The name of the price list it comes from.",
    }),
    customerPartNumber: z.string().nullable(),
  })
  .openapi("CustomerPrice");

export const sharedFileListSchema = z
  .object({
    files: z.array(
      z
        .object({
          id: z.string(),
          customerId: z.string(),
          recordType: z.string(),
          recordId: z.string(),
          recordNumber: z.string().nullable(),
          recordTitle: z.string(),
          fileKind: z.enum(CUSTOMER_FILE_KINDS),
          fileId: z.string(),
          fileName: z.string(),
          mimeType: z.string(),
          size: z.number().int(),
          sharedAt: responseTimestamp,
          sharedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
        })
        .openapi("CustomerSharedFile"),
    ),
  })
  .openapi("CustomerSharedFileList");

const priceListFields = {
  id: z.string(),
  name: z.string(),
  currency: z.string(),
  isDefault: z.boolean(),
  customerType: z.string().nullable(),
  validFrom: z.string().nullable(),
  validTo: z.string().nullable(),
  active: z.boolean(),
};
const priceBreaks = z.array(
  z
    .object({ minQuantity: z.string(), unitPrice: z.string() })
    .openapi("PriceBreak"),
);

export const priceListsSchema = z
  .object({
    priceLists: z.array(
      z
        .object({
          ...priceListFields,
          itemCount: z.number().int(),
          customerCount: z.number().int(),
          updatedAt: responseTimestamp,
        })
        .openapi("PriceListSummary"),
    ),
  })
  .openapi("PriceLists");
export const priceListSchema = z
  .object({
    ...priceListFields,
    itemCount: z.number().int(),
    customerCount: z.number().int(),
    customers: z.array(customerRef).openapi({
      description: "Customers with this list as their own, at most 50.",
    }),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("PriceList");
export const priceListItemsSchema = z
  .object({
    items: z.array(
      z
        .object({
          item: itemRef.extend({ active: z.boolean(), unitCode: z.string() }),
          breaks: priceBreaks,
        })
        .openapi("PriceListItem"),
    ),
    total: z.number().int(),
  })
  .openapi("PriceListItems");
export const setPricesResultSchema = z
  .object({ itemId: z.string(), breaks: priceBreaks })
  .openapi("PriceListItemPrices");
export const itemPricesSchema = z
  .object({
    currency: z.string().openapi({
      description: "The company's currency, for an item nobody priced yet.",
    }),
    priceLists: z.array(z.object({ ...priceListFields, breaks: priceBreaks })),
  })
  .openapi("ItemSalePrices");
