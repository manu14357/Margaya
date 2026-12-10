import {
  type AppRecordType,
  type RecordViewer,
  visibleSummaries,
} from "../../app-record/registry";

// App records in global search: each readable record type's own search
// (number and title), filtered by the app switch and the read permission
// before it runs (search/index.ts). An exact number scores like a task key.

export type AppRecordSearchResult = {
  id: string;
  type: "record";
  recordType: string;
  title: string;
  status?: string;
  path: string;
  workspaceId: string;
  createdAt: Date;
  relevanceScore: number;
};

const EXACT_NUMBER_SCORE = 10;
const TITLE_SCORE = 3;

export async function searchAppRecords(input: {
  workspaceId: string;
  query: string;
  limit: number;
  recordTypes: readonly AppRecordType[];
  viewer: RecordViewer;
}): Promise<AppRecordSearchResult[]> {
  const text = input.query.trim();
  if (!text) return [];
  const lists = await Promise.all(
    input.recordTypes.map(async (definition) => {
      if (!definition.search) return [];
      const hits = await visibleSummaries(
        definition,
        input.viewer,
        await definition.search(input.workspaceId, text, input.limit),
      );
      return hits.map(
        (hit, index): AppRecordSearchResult => ({
          id: hit.id,
          type: "record",
          recordType: definition.type,
          title: hit.number ? `${hit.number} ${hit.title}` : hit.title,
          ...(hit.status ? { status: hit.status } : {}),
          path: hit.path,
          workspaceId: input.workspaceId,
          createdAt: hit.createdAt ?? new Date(0),
          relevanceScore:
            hit.number && hit.number.toLowerCase() === text.toLowerCase()
              ? EXACT_NUMBER_SCORE
              : TITLE_SCORE + 0.9 - Math.min(index, 89) / 100,
        }),
      );
    }),
  );
  return lists.flat();
}
