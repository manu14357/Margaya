import { useTranslation } from "react-i18next";
import { PresenceAvatars } from "@/components/page/collab/presence-stack";
import type { BoardPresence } from "@/lib/whiteboards/board-presence";

type BoardPresenceStackProps = {
  presence: readonly BoardPresence[];
  /** The signed-in user, left out (their other tabs count as one). */
  currentUserId: string | undefined;
};

/**
 * Who else has the board open, in its header: the same avatar stack as
 * pages, ringed in each person's cursor colour. Following someone stays on
 * the canvas.
 */
export default function BoardPresenceStack({
  presence,
  currentUserId,
}: BoardPresenceStackProps) {
  const { t } = useTranslation();
  const people = presence
    .filter((entry) => entry.userId !== currentUserId)
    .map((entry) => ({
      userId: entry.userId,
      name: entry.name,
      image: entry.image,
      ringColor: entry.color,
    }));
  return (
    <PresenceAvatars
      people={people}
      label={t("whiteboards:screen.presence", {
        names: people.map((person) => person.name).join(", "),
      })}
    />
  );
}
