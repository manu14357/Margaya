import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "@/fetchers/purchasing/suppliers";
import { HttpError } from "@/lib/http-error";
import { fileNameFromDisposition } from "@/lib/task-export/file-name";

/** A printable document of a record, rendered by the API in the reader's language. */
export async function downloadRecordPdf(input: {
  workspaceId: string;
  recordType: string;
  recordId: string;
  document: string;
  locale?: string;
  /** One-off text printed at the top of this copy only; never stored. */
  note?: string;
}) {
  const response = await client.workspace[":workspaceId"].records[
    ":recordType"
  ][":recordId"].pdf[":document"].$get({
    param: {
      workspaceId: input.workspaceId,
      recordType: input.recordType,
      recordId: input.recordId,
      document: input.document,
    },
    query: {
      ...(input.locale ? { locale: input.locale } : {}),
      ...(input.note ? { note: input.note } : {}),
    },
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  const blob = await response.blob();
  const fileName = fileNameFromDisposition(
    response.headers.get("Content-Disposition"),
    `${input.recordType}-${input.document}.pdf`,
  );
  return { blob, fileName };
}

const recordPdf = () =>
  client.workspace[":workspaceId"].records[":recordType"][":recordId"].pdf[
    ":document"
  ];
type RecordPdf = ReturnType<typeof recordPdf>;

export type RecordPdfRef = {
  workspaceId: string;
  recordType: string;
  recordId: string;
  document: string;
};
export type RecordPdfEmailDraft = InferResponseType<
  RecordPdf["email"]["$get"],
  200
>;
export type EmailRecordPdfInput = InferRequestType<
  RecordPdf["email"]["$post"]
>["json"];

/** What the send dialog of a customer document starts with. */
export async function getRecordPdfEmailDraft(
  param: RecordPdfRef,
  locale: string,
) {
  return json<RecordPdfEmailDraft>(
    await recordPdf().email.$get({ param, query: { locale } }),
  );
}

/** Emails the document as a PDF; 409 asks before sending again. */
export async function emailRecordPdf(
  param: RecordPdfRef,
  input: EmailRecordPdfInput,
) {
  return json<InferResponseType<RecordPdf["email"]["$post"], 200>>(
    await recordPdf().email.$post({ param, json: input }),
  );
}
