import {
  SERVICE_COVERAGES,
  SERVICE_DISPOSITIONS,
  SERVICE_JOB_STATUSES,
  SERVICE_RETURN_STATUSES,
  SERVICE_UNIT_SOURCES,
  SERVICE_UNIT_STATUSES,
} from "../database/schema";
import { z } from "../openapi";

const date = z.string().nullable();
const time = z.coerce.date();

export const unitSummarySchema = z
  .object({
    id: z.string(),
    name: z.string(),
    serialNumber: z.string().nullable(),
    status: z.enum(SERVICE_UNIT_STATUSES),
    source: z.enum(SERVICE_UNIT_SOURCES),
    item: z
      .object({
        id: z.string(),
        number: z.string(),
        revision: z.string(),
        name: z.string(),
      })
      .nullable(),
    customer: z.object({
      id: z.string(),
      number: z.string(),
      name: z.string(),
    }),
    site: z.object({ id: z.string(), name: z.string() }).nullable(),
    shippedOn: date,
    labourWarrantyEnds: date,
    partsWarrantyEnds: date,
    warranty: z
      .object({ labour: z.boolean(), parts: z.boolean() })
      .openapi({ description: "What is in warranty today." }),
    createdAt: time,
  })
  .openapi("ServiceUnit");

export const unitListSchema = z
  .object({
    units: z.array(unitSummarySchema),
    nextCursor: z.string().nullable(),
    hasAny: z.boolean().openapi({
      description: "Whether the workspace has any unit, whatever the filters.",
    }),
  })
  .openapi("ServiceUnitList");

export const unitDetailSchema = unitSummarySchema
  .extend({
    notes: z.string().nullable(),
    meterHours: z.string().nullable().openapi({
      description: "Running hours at the last reading, for plans by hours.",
    }),
    meterReadOn: date,
    lot: z
      .object({ id: z.string(), number: z.string() })
      .nullable()
      .openapi({ description: "Its serial number in stock. Needs lot:read." }),
    asset: z
      .object({ id: z.string(), code: z.string(), name: z.string() })
      .nullable()
      .openapi({ description: "Its asset, for a label. Needs asset:read." }),
    jobs: z
      .array(
        z.object({
          id: z.string(),
          number: z.string(),
          title: z.string(),
          status: z.enum(SERVICE_JOB_STATUSES),
          coverage: z.enum(SERVICE_COVERAGES),
          createdAt: time,
          completedAt: time.nullable(),
        }),
      )
      .openapi({ description: "Newest first. Needs service_job:read." }),
    returns: z
      .array(
        z.object({
          id: z.string(),
          number: z.string(),
          status: z.enum(SERVICE_RETURN_STATUSES),
          reason: z.string().nullable(),
          disposition: z.enum(SERVICE_DISPOSITIONS).nullable(),
          createdAt: time,
        }),
      )
      .openapi({ description: "Newest first. Needs service_return:read." }),
    shipments: z
      .array(
        z.object({
          id: z.string(),
          number: z.string(),
          kind: z.enum(["shipment", "receipt"]),
          voided: z.boolean(),
          postingDate: date,
          partnerName: z.string().nullable(),
        }),
      )
      .openapi({
        description:
          "Every shipment of this serial number, and every time it came back. Needs stock:read.",
      }),
    allowedActions: z
      .array(z.enum(["update", "move", "retire", "reinstate", "delete"]))
      .openapi({
        description:
          "What the caller may do now. A unit with jobs or returns can't be deleted, only retired.",
      }),
  })
  .openapi("ServiceUnitDetail");

export const deletedUnitSchema = z.object({ id: z.string() });
