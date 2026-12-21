import { PenLine } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import type {
  SignatureInput,
  SignatureMeaning,
} from "@/fetchers/signature/signature";
import { authClient } from "@/lib/auth-client";

export const MEANING_KEYS: Record<SignatureMeaning, string> = {
  approved: "signatures:meanings.approved",
  reviewed: "signatures:meanings.reviewed",
  released: "signatures:meanings.released",
};

/** Asks for the password again and what the signature means. */
export function SignDialog({
  meanings,
  pending,
  errorKey,
  onSubmit,
  onCancel,
}: {
  meanings: readonly SignatureMeaning[];
  pending: boolean;
  errorKey: string | null;
  onSubmit: (signature: SignatureInput) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const { data: session } = authClient.useSession();
  const [meaning, setMeaning] = useState<SignatureMeaning>(
    meanings[0] ?? "approved",
  );
  const [password, setPassword] = useState("");
  const [comment, setComment] = useState("");
  const ids = {
    password: useId(),
    comment: useId(),
    meaning: useId(),
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!password) return;
    onSubmit({
      password,
      meaning,
      comment: comment.trim() ? comment.trim() : null,
    });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onCancel()}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <PenLine className="size-4" aria-hidden />
              {t("signatures:dialog.title")}
            </DialogTitle>
            <DialogDescription>
              {t("signatures:dialog.description", {
                name: session?.user?.name ?? "",
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            {meanings.length > 1 ? (
              <div className="space-y-1.5">
                <Label id={ids.meaning}>{t("signatures:dialog.meaning")}</Label>
                <RadioGroup
                  aria-labelledby={ids.meaning}
                  value={meaning}
                  onValueChange={(value) => {
                    const next = meanings.find((item) => item === value);
                    if (next) setMeaning(next);
                  }}
                  className="flex flex-wrap gap-4"
                >
                  {meanings.map((item) => (
                    <Label
                      key={item}
                      className="flex items-center gap-2 font-normal"
                    >
                      <RadioGroupItem value={item} />
                      {t(MEANING_KEYS[item])}
                    </Label>
                  ))}
                </RadioGroup>
              </div>
            ) : (
              <p className="text-sm">
                {t("signatures:dialog.meaningIs", {
                  meaning: t(MEANING_KEYS[meaning]),
                })}
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={ids.password}>
                {t("signatures:dialog.password")}
              </Label>
              <Input
                id={ids.password}
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                maxLength={512}
                required
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.comment}>
                {t("signatures:dialog.comment")}
              </Label>
              <Textarea
                id={ids.comment}
                value={comment}
                onChange={(event) => setComment(event.target.value)}
                maxLength={500}
                rows={2}
              />
            </div>
            {errorKey && (
              <Alert variant="error">
                <AlertDescription>{t(errorKey)}</AlertDescription>
              </Alert>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={onCancel}
              disabled={pending}
            >
              {t("signatures:dialog.cancel")}
            </Button>
            <Button type="submit" loading={pending} disabled={!password}>
              {t("signatures:dialog.sign")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
