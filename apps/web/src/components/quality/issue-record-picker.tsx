import { useQuery } from "@tanstack/react-query";
import { Check, Search } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import globalSearch from "@/fetchers/search/global-search";
import { cn } from "@/lib/cn";
import {
  LINK_RECORD_TYPES,
  type LinkRecordType,
  useQualityLabels,
} from "./quality-labels";

export type PickedRecord = { recordType: LinkRecordType; id: string };

/** Search results of one record type, matched by number or name. */
export function recordHits(
  results: readonly { id: string; title: string; recordType?: string }[],
  recordType: string,
) {
  return results
    .filter((result) => result.recordType === recordType)
    .slice(0, 8)
    .map((result) => ({ id: result.id, title: result.title }));
}

/**
 * Picks an app record for an NCR link: its kind, then a search by number or
 * name. Search answers only the records the caller may read.
 */
export function IssueRecordPicker({
  workspaceId,
  value,
  onChange,
}: {
  workspaceId: string;
  value: PickedRecord | null;
  onChange: (value: PickedRecord | null) => void;
}) {
  const { t } = useTranslation();
  const labels = useQualityLabels();
  const ids = { type: useId(), search: useId(), list: useId() };
  const [recordType, setRecordType] = useState<LinkRecordType>(
    value?.recordType ?? "work_order",
  );
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);
  const search = useQuery({
    queryKey: ["quality", workspaceId, "record-search", recordType, query],
    queryFn: () =>
      globalSearch({ q: query, type: "records", workspaceId, limit: 40 }),
    enabled: query.length >= 1,
  });
  const hits = recordHits(search.data?.results ?? [], recordType);

  return (
    <div className="grid min-w-0 gap-3 min-[480px]:grid-cols-[12rem_minmax(0,1fr)]">
      <div className="space-y-1.5">
        <Label htmlFor={ids.type}>{t("quality:links.recordKind")}</Label>
        <Select
          value={recordType}
          onValueChange={(next) => {
            setRecordType((next as LinkRecordType) ?? "work_order");
            onChange(null);
          }}
        >
          <SelectTrigger id={ids.type} className="w-full">
            <SelectValue>{labels.recordType[recordType]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {LINK_RECORD_TYPES.map((type) => (
              <SelectItem key={type} value={type}>
                {labels.recordType[type]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="min-w-0 space-y-1.5">
        <Label htmlFor={ids.search}>{t("quality:links.recordSearch")}</Label>
        <div className="relative">
          <Search className="-translate-y-1/2 pointer-events-none absolute z-10 start-2.5 top-1/2 size-3.5 text-muted-foreground" />
          <Input
            id={ids.search}
            value={text}
            className="ps-8"
            placeholder={t("quality:links.recordSearchPlaceholder")}
            aria-controls={ids.list}
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        {query.length > 0 && (
          <ul
            id={ids.list}
            aria-label={t("quality:links.recordResults")}
            className="max-h-48 space-y-0.5 overflow-y-auto rounded-md border p-1"
          >
            {search.isPending ? (
              <li className="px-2 py-1.5 text-muted-foreground text-xs">
                {t("quality:links.recordSearching")}
              </li>
            ) : hits.length === 0 ? (
              <li className="px-2 py-1.5 text-muted-foreground text-xs">
                {t("quality:links.recordNone")}
              </li>
            ) : (
              hits.map((hit) => {
                const picked =
                  value?.id === hit.id && value.recordType === recordType;
                return (
                  <li key={hit.id}>
                    <button
                      type="button"
                      aria-pressed={picked}
                      className={cn(
                        "flex min-h-9 w-full items-center gap-2 rounded px-2 py-1.5 text-start text-sm hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11",
                        picked && "bg-accent",
                      )}
                      onClick={() =>
                        onChange(picked ? null : { recordType, id: hit.id })
                      }
                    >
                      <span className="min-w-0 flex-1 break-words">
                        {hit.title}
                      </span>
                      {picked && <Check aria-hidden className="size-3.5" />}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        )}
      </div>
    </div>
  );
}
