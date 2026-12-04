import { and, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { assetTable } from "../database/schema";
import { ATTACHMENT_SURFACE } from "../task-attachment/queries";
import type { Reader } from "./queries";
import type {
  InspectionAnswerValues,
  InspectionItem,
  InspectionResult,
} from "./types";

export type AnswerInput = {
  result?: InspectionResult | null;
  numberValue?: number | null;
  textValue?: string | null;
  photoIds?: string[];
  comment?: string | null;
};

export const EMPTY_ANSWER: InspectionAnswerValues = {
  result: null,
  numberValue: null,
  textValue: null,
  photoIds: [],
  comment: null,
};

const blank = (value: string | null | undefined) =>
  value === undefined ? undefined : value?.trim() ? value : null;

/**
 * The answer after applying `input` to `existing`: omitted fields keep their
 * value, fields that do not apply to the item's kind are refused. Pure.
 */
export function mergeAnswer(
  item: InspectionItem,
  existing: InspectionAnswerValues | undefined,
  input: AnswerInput,
): InspectionAnswerValues {
  const base = existing ?? EMPTY_ANSWER;
  const refuse = (field: string) => {
    throw new HTTPException(400, {
      message: `${field} does not apply to a ${item.kind} item`,
    });
  };

  if (input.result !== undefined && input.result !== null) {
    if (item.kind === "text" || item.kind === "photo") refuse("result");
    if (item.kind === "number" && input.result !== "na") {
      throw new HTTPException(400, {
        message: "A number item takes a value; result can only be na",
      });
    }
  }
  if (
    input.numberValue !== undefined &&
    input.numberValue !== null &&
    item.kind !== "number"
  ) {
    refuse("numberValue");
  }
  if (
    input.textValue !== undefined &&
    input.textValue !== null &&
    item.kind !== "text"
  ) {
    refuse("textValue");
  }

  const next: InspectionAnswerValues = {
    result: input.result === undefined ? base.result : input.result,
    numberValue:
      input.numberValue === undefined ? base.numberValue : input.numberValue,
    textValue:
      input.textValue === undefined
        ? base.textValue
        : (blank(input.textValue) ?? null),
    photoIds:
      input.photoIds === undefined
        ? base.photoIds
        : [...new Set(input.photoIds)],
    comment:
      input.comment === undefined
        ? base.comment
        : (blank(input.comment) ?? null),
  };
  // A value and N/A exclude each other on number items: the newest wins.
  if (item.kind === "number") {
    if (input.numberValue !== undefined && input.numberValue !== null) {
      next.result = null;
    } else if (input.result === "na") {
      next.numberValue = null;
    }
  }
  return next;
}

export function sameAnswer(
  a: InspectionAnswerValues,
  b: InspectionAnswerValues,
): boolean {
  return (
    a.result === b.result &&
    a.numberValue === b.numberValue &&
    a.textValue === b.textValue &&
    a.comment === b.comment &&
    a.photoIds.length === b.photoIds.length &&
    a.photoIds.every((id, index) => b.photoIds[index] === id)
  );
}

/** 400 unless every id is an attachment of the task. */
export async function assertTaskPhotos(
  taskId: string,
  photoIds: readonly string[],
  reader: Reader = db,
) {
  if (photoIds.length === 0) return;
  const rows = await reader
    .select({ id: assetTable.id })
    .from(assetTable)
    .where(
      and(
        inArray(assetTable.id, [...photoIds]),
        eq(assetTable.taskId, taskId),
        eq(assetTable.surface, ATTACHMENT_SURFACE),
      ),
    );
  if (rows.length !== new Set(photoIds).size) {
    throw new HTTPException(400, {
      message: "A photo is not an attachment of this inspection's task",
    });
  }
}
