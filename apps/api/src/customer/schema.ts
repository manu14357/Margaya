import {
  CUSTOMER_CONTACT_ROLES,
  CUSTOMER_FILE_KINDS,
  CUSTOMER_STATUSES,
  INCOTERMS,
} from "../database/schema";
import { z } from "../openapi";
import { acknowledgedWarningsField } from "../utils/posting";
import { SHARED_FILE_RECORDS } from "./shared-files";
import { MAX_IMPORT_BYTES, MAX_NOTES, MAX_PRICE_BREAKS } from "./types";

const id = z.string().min(1).max(64);
const line = z.string().max(500).nullable().optional();
const notes = z.string().max(MAX_NOTES).nullable().optional();
const name = z.string().min(1).max(400);
const decimal = z.string().min(1).max(40).openapi({
  description: "A decimal number as text, for example 12.5.",
});
export const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (value) => {
      const date = new Date(`${value}T00:00:00Z`);
      return (
        !Number.isNaN(date.getTime()) &&
        date.toISOString().slice(0, 10) === value
      );
    },
    { message: "Not a calendar date" },
  )
  .openapi({ description: "A calendar date, YYYY-MM-DD." });
export const page = {
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
};
const currency = z.string().min(3).max(10);

export const workspaceParam = z.object({ workspaceId: z.string() });
export const customerParam = workspaceParam.extend({ customerId: z.string() });
export const contactParam = customerParam.extend({ contactId: z.string() });
export const addressParam = customerParam.extend({ addressId: z.string() });
export const customerItemParam = customerParam.extend({ itemId: z.string() });
export const sharedFileParam = workspaceParam.extend({
  sharedFileId: z.string(),
});
export const priceListParam = workspaceParam.extend({
  priceListId: z.string(),
});
export const priceListItemParam = priceListParam.extend({
  itemId: z.string(),
});
export const itemParam = workspaceParam.extend({ itemId: z.string() });

/** The list's filters; the CSV export reads the same ones. */
export const listCustomersFilters = {
  q: z.string().max(200).optional(),
  status: z
    .enum([...CUSTOMER_STATUSES, "usable", "all"])
    .optional()
    .openapi({
      description:
        "One status, usable (everyone but inactive) or all. Default all.",
    }),
  type: z.string().max(60).optional(),
  ownerId: id.optional(),
};
export const listCustomersQuery = z.object({
  ...listCustomersFilters,
  cursor: z.string().max(1_000).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

const contactFields = {
  email: line,
  phone: line,
  role: z.enum(CUSTOMER_CONTACT_ROLES).optional(),
  isPrimary: z.boolean().optional(),
  notes: line,
};
const addressFields = {
  line1: line,
  line2: line,
  city: line,
  region: line,
  postalCode: line,
  country: line,
  isShipTo: z.boolean().optional(),
  isBillTo: z.boolean().optional(),
  notes: line,
};
const customerFields = {
  type: line.openapi({
    description:
      "A label of your own, for example Distributor. Price lists and sales rules can name it.",
  }),
  ownerId: id.nullable().optional(),
  currency: currency.optional().openapi({
    description:
      "ISO 4217 code for new documents; the company profile's when left out.",
  }),
  paymentTerms: line,
  paymentDays: z.number().int().min(0).max(365).nullable().optional().openapi({
    description: "Days until an invoice is due. Null uses the Sales setting.",
  }),
  shippingMethod: line.openapi({
    description: "How goods usually travel to the customer.",
  }),
  incoterm: z.enum(INCOTERMS).nullable().optional().openapi({
    description: "Delivery terms.",
  }),
  carrier: line.openapi({ description: "Usual carrier." }),
  priceListId: id.nullable().optional().openapi({
    description:
      "The customer's own price list, in its currency. Needs sales_price:read, and sales_price:update to change it.",
  }),
  email: line,
  phone: line,
  website: line,
  taxId: line,
  taxPercent: z.string().max(10).optional().openapi({
    description: "Tax put on new documents, in percent from 0 to 100.",
  }),
  notes,
  externalRef: line,
  acknowledgedWarnings: acknowledgedWarningsField,
};

export const createCustomerBody = z
  .object({
    name,
    ...customerFields,
    status: z.enum(CUSTOMER_STATUSES).optional(),
    contact: z
      .object({ name, ...contactFields })
      .optional()
      .openapi({ description: "The first contact, the primary one." }),
    address: z
      .object({ name, ...addressFields })
      .optional()
      .openapi({
        description: "The first address, both ship-to and bill-to.",
      }),
  })
  .openapi("CreateCustomerRequest");
export const updateCustomerBody = z
  .object({ name: name.optional(), ...customerFields })
  .openapi("UpdateCustomerRequest");
export const customerStatusBody = z
  .object({
    status: z.enum(CUSTOMER_STATUSES).openapi({
      description:
        "inactive stops new documents; on_hold warns on drafts and stops confirming and shipping.",
    }),
    note: z.string().max(500).nullable().optional(),
  })
  .openapi("CustomerStatusRequest");

export const createContactBody = z
  .object({ name, ...contactFields })
  .openapi("CreateCustomerContactRequest");
export const updateContactBody = z
  .object({ name: name.optional(), ...contactFields })
  .openapi("UpdateCustomerContactRequest");
export const createAddressBody = z
  .object({ name, ...addressFields })
  .openapi("CreateCustomerAddressRequest");
export const updateAddressBody = z
  .object({ name: name.optional(), ...addressFields })
  .openapi("UpdateCustomerAddressRequest");

export const listPartNumbersQuery = z.object({
  q: z.string().max(200).optional(),
  ...page,
});
export const itemPartNumbersQuery = z.object({ itemId: id, ...page });
export const setPartNumberBody = z
  .object({ partNumber: z.string().min(1).max(200), description: line })
  .openapi("SetCustomerPartNumberRequest");

export const customerPriceQuery = z.object({
  itemId: id,
  quantity: decimal,
  currency: currency.optional(),
});

export const importCustomersBody = z
  .object({
    csv: z.string().max(MAX_IMPORT_BYTES).openapi({
      description:
        "The CSV text (UTF-8, comma, semicolon or tab separated) with a header row.",
    }),
    dryRun: z.boolean().optional().openapi({
      description:
        "Check the file and report what would change, writing nothing.",
    }),
    existing: z.enum(["skip", "update"]).optional().openapi({
      description:
        "What to do with customers already there: skip (default) leaves them alone, update changes the fields the file gives. A blank cell never clears a value.",
    }),
    checkedAt: z.iso.datetime().optional().openapi({
      description:
        "checkedAt of the dry run. A customer changed since then is refused instead of written over.",
    }),
  })
  .openapi("ImportCustomersRequest");

export const sharedFilesQuery = z.object({
  customerId: id,
  recordType: z.enum(SHARED_FILE_RECORDS).optional(),
  recordId: id.optional(),
});
export const shareFileBody = z
  .object({
    customerId: id,
    recordType: z.enum(SHARED_FILE_RECORDS),
    recordId: id,
    fileKind: z.enum(CUSTOMER_FILE_KINDS).openapi({
      description:
        "record_file: a file of the record; task_attachment: a file on a service job's task.",
    }),
    fileId: id,
  })
  .openapi("ShareCustomerFileRequest");

const listDates = {
  validFrom: day.nullable().optional(),
  validTo: day.nullable().optional(),
};
export const createPriceListBody = z
  .object({
    name: z.string().min(1).max(200),
    currency: currency.optional(),
    isDefault: z.boolean().optional().openapi({
      description:
        "The list of the items' own sale prices; one per currency, for every customer.",
    }),
    customerType: line,
    ...listDates,
    active: z.boolean().optional(),
    copyFromId: id.optional().openapi({
      description: "Start with the prices of this list, in the same currency.",
    }),
  })
  .openapi("CreatePriceListRequest");
export const updatePriceListBody = z
  .object({
    name: z.string().min(1).max(200).optional(),
    customerType: line,
    ...listDates,
    active: z.boolean().optional(),
  })
  .openapi("UpdatePriceListRequest");
export const listPricesQuery = z.object({
  q: z.string().max(200).optional(),
  ...page,
});
const breaks = z
  .array(
    z.object({
      minQuantity: decimal.openapi({
        description: "The price applies from this quantity on.",
      }),
      unitPrice: decimal,
    }),
  )
  .max(MAX_PRICE_BREAKS);
export const setPricesBody = z
  .object({ breaks })
  .openapi("SetPriceListItemRequest");
export const setSalePriceBody = z
  .object({ currency: currency.optional(), breaks })
  .openapi("SetItemSalePriceRequest");
