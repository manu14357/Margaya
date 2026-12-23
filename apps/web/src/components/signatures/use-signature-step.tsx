import { type ReactNode, useRef, useState } from "react";
import type {
  SignatureInput,
  SignatureMeaning,
} from "@/fetchers/signature/signature";
import { useSignatureSettings } from "@/hooks/queries/signature/use-signatures";
import { errorCode } from "@/lib/ai/schedules";
import { SignDialog } from "./sign-dialog";
import { signatureErrorKey } from "./signature-errors";

/** The record kinds a workspace can ask signatures for (signature/kinds.ts). */
export type SignatureKind =
  | "change_request"
  | "work_instruction"
  | "controlled_document"
  | "inspection_review"
  | "supplier_bill"
  | "quality_issue_close"
  | "quality_disposition"
  | "calibration_record"
  | "inspection_decision";

type Open = {
  meanings: readonly SignatureMeaning[];
  /** Runs the action with the signature; the dialog shows its refusals. */
  action: (signature: SignatureInput) => Promise<unknown>;
  resolve: (signed: boolean) => void;
  reject: (error: unknown) => void;
};

/**
 * The signing step of an action. While the workspace has signatures off for
 * the kind (the default), `run` calls the action at once without one.
 * Otherwise it asks for the password and meaning first, runs the action
 * with them, and keeps the dialog open on a wrong password.
 *
 *   const step = useSignatureStep(workspaceId, "change_request");
 *   …{step.dialog}
 *   await step.run(["released"], (signature) => release({ …, signature }));
 */
export function useSignatureStep(
  workspaceId: string | undefined,
  kind: SignatureKind,
) {
  const settings = useSignatureSettings(workspaceId);
  const asks = (data: typeof settings.data) =>
    Boolean(data?.kinds.find((entry) => entry.kind === kind)?.required);
  const required = asks(settings.data);
  const [open, setOpen] = useState<Open | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const openRef = useRef<Open | null>(null);
  openRef.current = open;

  /** Asks the server when the setting isn't here yet; rejects if it can't. */
  const needed = async () => {
    if (settings.data) return required;
    const { data, error: failure } = await settings.refetch();
    if (!data) throw failure ?? new Error("No signature settings");
    return asks(data);
  };

  const ask = (
    meanings: readonly SignatureMeaning[],
    action: (signature: SignatureInput) => Promise<unknown>,
  ) => {
    setError(null);
    return new Promise<boolean>((resolve, reject) => {
      setOpen({ meanings, action, resolve, reject });
    });
  };

  /**
   * Runs the action, signed when the workspace asks for it. Resolves true
   * when it ran, false when the person closed the dialog; other errors of
   * the action reject.
   */
  const run = async (
    meanings: readonly SignatureMeaning[],
    action: (signature: SignatureInput | undefined) => Promise<unknown>,
  ): Promise<boolean> => {
    if (await needed()) return ask(meanings, action);
    try {
      await action(undefined);
      return true;
    } catch (caught) {
      // Turned on a moment ago: nothing ran, so ask for the signature now.
      if (errorCode(caught) !== "SIGNATURE_REQUIRED") throw caught;
      void settings.refetch();
      return ask(meanings, action);
    }
  };

  /** Only the signature, for flows that send it themselves; null: closed. */
  const request = async (
    meaning: SignatureMeaning,
  ): Promise<SignatureInput | null> => {
    if (!(await needed())) return null;
    let captured: SignatureInput | null = null;
    const signed = await ask([meaning], async (signature) => {
      captured = signature;
    });
    return signed ? captured : null;
  };

  const submit = async (signature: SignatureInput) => {
    const current = openRef.current;
    if (!current) return;
    setPending(true);
    setError(null);
    try {
      await current.action(signature);
      setOpen(null);
      current.resolve(true);
    } catch (caught) {
      const key = signatureErrorKey(caught);
      if (key) {
        setError(key);
      } else {
        setOpen(null);
        current.reject(caught);
      }
    } finally {
      setPending(false);
    }
  };

  const cancel = () => {
    const current = openRef.current;
    setOpen(null);
    current?.resolve(false);
  };

  const dialog: ReactNode = open ? (
    <SignDialog
      meanings={open.meanings}
      pending={pending}
      errorKey={error}
      onSubmit={submit}
      onCancel={cancel}
    />
  ) : null;

  return { required, isLoading: settings.isPending, run, request, dialog };
}
