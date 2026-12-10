// Kept apart from the query hook so the user socket can import the keys
// without loading the fetchers.
export const floorOperatorKeys = {
  all: ["floor-operators"] as const,
  workspace: (workspaceId: string) =>
    ["floor-operators", "workspace", workspaceId] as const,
};
