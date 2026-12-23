import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  getItem,
  getItemSettings,
  getSupersession,
  getTaskItems,
  type ItemListQuery,
  listCategories,
  listItems,
  listItemTasks,
} from "@/fetchers/item/item";

// Every Items query of a workspace starts with ["items", workspaceId], so
// the ITEMS_CHANGED hint and the mutations refresh them with one prefix.
export const itemKeys = {
  all: (workspaceId: string) => ["items", workspaceId] as const,
  lists: (workspaceId: string) => ["items", workspaceId, "list"] as const,
  list: (workspaceId: string, query: ItemListQuery) =>
    ["items", workspaceId, "list", query] as const,
  item: (workspaceId: string, itemId: string) =>
    ["items", workspaceId, "item", itemId] as const,
  tasks: (workspaceId: string, itemId: string) =>
    ["items", workspaceId, "item", itemId, "tasks"] as const,
  supersession: (workspaceId: string, itemId: string) =>
    ["items", workspaceId, "item", itemId, "supersession"] as const,
  categories: (workspaceId: string, includeArchived: boolean) =>
    ["items", workspaceId, "categories", includeArchived] as const,
  settings: (workspaceId: string) =>
    ["items", workspaceId, "settings"] as const,
  task: (workspaceId: string, taskId: string) =>
    ["items", workspaceId, "task", taskId] as const,
};

export function useItems(
  workspaceId: string,
  query: ItemListQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: itemKeys.list(workspaceId, query),
    queryFn: () => listItems(workspaceId, query),
    enabled: enabled && Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function useItem(workspaceId: string, itemId: string) {
  return useQuery({
    queryKey: itemKeys.item(workspaceId, itemId),
    queryFn: () => getItem(itemId),
    enabled: Boolean(workspaceId && itemId),
  });
}

export function useItemTasks(
  workspaceId: string,
  itemId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: itemKeys.tasks(workspaceId, itemId),
    queryFn: () => listItemTasks(itemId),
    enabled: enabled && Boolean(workspaceId && itemId),
  });
}

export function useItemSupersession(
  workspaceId: string,
  itemId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: itemKeys.supersession(workspaceId, itemId),
    queryFn: () => getSupersession(itemId),
    enabled: enabled && Boolean(workspaceId && itemId),
  });
}

export function useItemCategories(
  workspaceId: string,
  includeArchived = false,
  enabled = true,
) {
  return useQuery({
    queryKey: itemKeys.categories(workspaceId, includeArchived),
    queryFn: () => listCategories(workspaceId, includeArchived),
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useItemSettings(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: itemKeys.settings(workspaceId),
    queryFn: () => getItemSettings(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useTaskItems(
  workspaceId: string,
  taskId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: itemKeys.task(workspaceId, taskId),
    queryFn: () => getTaskItems(taskId),
    enabled: enabled && Boolean(workspaceId && taskId),
  });
}
