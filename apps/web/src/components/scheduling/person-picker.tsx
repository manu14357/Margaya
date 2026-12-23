import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxTrigger,
} from "@/components/ui/combobox";
import type {
  StaffingBoard,
  StaffingPerson,
} from "@/fetchers/scheduling/schedule";
import { type Candidate, candidates } from "@/lib/schedule/staffing";

/** "+" in a cell: who to put there, the ones who fit best first. */
export function PersonPicker({
  board,
  workCenterId,
  day,
  label,
  onPick,
}: {
  board: StaffingBoard;
  workCenterId: string;
  day: string;
  label: string;
  onPick: (person: StaffingPerson) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const list = open
    ? candidates(board.people, board.assignments, workCenterId, day)
    : [];
  const centerName = (id: string) =>
    board.workCenters.find((center) => center.id === id)?.name;
  const about = ({ person, away, at }: Candidate<StaffingPerson>) =>
    away === "day"
      ? t("scheduling:staffing.awayAllDay")
      : away !== null
        ? t("scheduling:staffing.awayHours", { hours: away })
        : at.length > 0
          ? t("scheduling:staffing.at", {
              workCenter: at.map(centerName).filter(Boolean).join(", "),
            })
          : person.workCenterId === workCenterId
            ? t("scheduling:staffing.usual")
            : person.departmentName;
  return (
    <Combobox<Candidate<StaffingPerson>>
      items={list}
      value={null}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch("");
      }}
      inputValue={search}
      onInputValueChange={setSearch}
      itemToStringLabel={({ person }) => person.name}
      isItemEqualToValue={(a, b) => a.person.id === b.person.id}
      onValueChange={(chosen) => {
        if (chosen) onPick(chosen.person);
      }}
    >
      <ComboboxTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            title={label}
            className="text-muted-foreground"
          />
        }
      >
        <Plus aria-hidden />
      </ComboboxTrigger>
      <ComboboxPopup
        aria-label={label}
        className="w-[min(18rem,var(--available-width))]"
        style={{ minWidth: 0 }}
      >
        <div className="border-b p-1.5">
          <ComboboxInput
            showTrigger={false}
            placeholder={t("scheduling:staffing.pick")}
            aria-label={t("scheduling:staffing.pick")}
          />
        </div>
        <ComboboxEmpty>{t("scheduling:staffing.noPeople")}</ComboboxEmpty>
        <ComboboxList>
          {(candidate: Candidate<StaffingPerson>) => (
            <ComboboxItem
              key={candidate.person.id}
              value={candidate}
              className="grid-cols-[1rem_minmax(0,1fr)] pointer-coarse:min-h-11"
            >
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="truncate">{candidate.person.name}</span>
                <span className="ms-auto shrink-0 text-muted-foreground text-xs">
                  {about(candidate)}
                </span>
              </span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}
