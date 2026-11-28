import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type CreatePageTagRequest,
  createPageTag,
  deletePageTag,
  type PageTag,
  setPageTag,
  type UpdatePageTagRequest,
  updatePageTag,
} from "@/fetchers/page/page-tags";
import { pageQueryKeys } from "@/hooks/queries/page/page-query-keys";
import { pageCollectionKeys } from "@/hooks/queries/page/use-page-collections";
import { pageTagKeys } from "@/hooks/queries/page/use-page-tags";
import type { Page, PageSummary } from "@/types/page";

function sortTags(tags: PageTag[]) {
  return [...tags].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );
}

export function useCreatePageTag(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (json: CreatePageTagRequest) =>
      createPageTag(workspaceId, json),
    onSuccess: (tag) => {
      queryClient.setQueryData<PageTag[]>(
        pageTagKeys.list(workspaceId),
        (tags) =>
          tags ? sortTags([...tags.filter((t) => t.id !== tag.id), tag]) : tags,
      );
      void queryClient.invalidateQueries({
        queryKey: pageTagKeys.list(workspaceId),
      });
    },
  });
}

export function useUpdatePageTag(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      tagId,
      json,
    }: {
      tagId: string;
      json: UpdatePageTagRequest;
    }) => updatePageTag(tagId, json),
    onSuccess: (tag) => {
      queryClient.setQueryData<PageTag[]>(
        pageTagKeys.list(workspaceId),
        (tags) =>
          tags ? sortTags(tags.map((t) => (t.id === tag.id ? tag : t))) : tags,
      );
      void queryClient.invalidateQueries({
        queryKey: pageCollectionKeys.all(),
      });
    },
  });
}

/** Deleting a tag takes it off every page, so page lists refetch too. */
export function useDeletePageTag(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (tagId: string) => deletePageTag(tagId),
    onSuccess: ({ id }) => {
      queryClient.setQueryData<PageTag[]>(
        pageTagKeys.list(workspaceId),
        (tags) => tags?.filter((tag) => tag.id !== id),
      );
      void queryClient.invalidateQueries({ queryKey: pageQueryKeys.lists() });
      void queryClient.invalidateQueries({ queryKey: pageQueryKeys.all() });
      void queryClient.invalidateQueries({
        queryKey: pageCollectionKeys.all(),
      });
    },
  });
}

type SetTagVariables = {
  pageId: string;
  projectId: string;
  tagId: string;
  present: boolean;
};

type SetTagContext = { detail?: Page; list?: PageSummary[] };

function withTag(tagIds: string[], tagId: string, present: boolean) {
  if (present) return tagIds.includes(tagId) ? tagIds : [...tagIds, tagId];
  return tagIds.filter((id) => id !== tagId);
}

/**
 * Adds or removes one tag on a page. Shows at once in the page and the list
 * and rolls back if the server refuses; the server's list wins afterwards.
 */
export function useSetPageTag() {
  const queryClient = useQueryClient();
  return useMutation<
    Awaited<ReturnType<typeof setPageTag>>,
    Error,
    SetTagVariables,
    SetTagContext
  >({
    mutationFn: ({ pageId, tagId, present }) =>
      setPageTag(pageId, tagId, present),
    onMutate: async ({ pageId, projectId, tagId, present }) => {
      const detailKey = pageQueryKeys.detail(pageId);
      const listKey = pageQueryKeys.list(projectId);
      await Promise.all([
        queryClient.cancelQueries({ queryKey: detailKey, exact: true }),
        queryClient.cancelQueries({ queryKey: listKey }),
      ]);
      const detail = queryClient.getQueryData<Page>(detailKey);
      const list = queryClient.getQueryData<PageSummary[]>(listKey);
      queryClient.setQueryData<Page>(detailKey, (page) =>
        page ? { ...page, tagIds: withTag(page.tagIds, tagId, present) } : page,
      );
      queryClient.setQueryData<PageSummary[]>(listKey, (pages) =>
        pages?.map((page) =>
          page.id === pageId
            ? { ...page, tagIds: withTag(page.tagIds, tagId, present) }
            : page,
        ),
      );
      return { detail, list };
    },
    onError: (_error, { pageId, projectId }, context) => {
      if (context?.detail) {
        queryClient.setQueryData(pageQueryKeys.detail(pageId), context.detail);
      }
      if (context?.list) {
        queryClient.setQueryData(pageQueryKeys.list(projectId), context.list);
      }
    },
    onSuccess: ({ pageId, tagIds }, { projectId }) => {
      queryClient.setQueryData<Page>(pageQueryKeys.detail(pageId), (page) =>
        page ? { ...page, tagIds } : page,
      );
      queryClient.setQueryData<PageSummary[]>(
        pageQueryKeys.list(projectId),
        (pages) =>
          pages?.map((page) =>
            page.id === pageId ? { ...page, tagIds } : page,
          ),
      );
      void queryClient.invalidateQueries({
        queryKey: pageCollectionKeys.all(),
      });
    },
  });
}
