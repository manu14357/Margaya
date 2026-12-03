export const importRunQueryKeys = {
  all: () => ["import-runs"] as const,
  list: (projectId: string) => ["import-runs", projectId] as const,
  detail: (id: string) => ["import-run", id] as const,
};
