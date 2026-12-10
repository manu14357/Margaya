import { client } from "@margaya/libs";
import { HttpError } from "@/lib/http-error";
import { fileNameFromDisposition } from "@/lib/task-export/file-name";

/** A printable document of a record, rendered by the API in the reader's language. */
export async function downloadRecordPdf(input: {
  workspaceId: string;
  recordType: string;
  recordId: string;
  document: string;
  locale?: string;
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
    query: input.locale ? { locale: input.locale } : {},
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
