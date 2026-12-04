import { Camera, FileText, Paperclip, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { megabytes } from "@/lib/intake-sources";
import {
  addPickedFiles,
  prepareFormFile,
  REQUEST_FORM_ACCEPT,
} from "@/lib/request-form-files";

/** A small preview of a picked photo, released when it goes away. */
function Thumbnail({ file }: { file: File }) {
  const url = useMemo(
    () => (file.type.startsWith("image/") ? URL.createObjectURL(file) : null),
    [file],
  );
  useEffect(() => () => (url ? URL.revokeObjectURL(url) : undefined), [url]);
  if (!url) {
    return (
      <FileText className="size-6 text-muted-foreground" aria-hidden="true" />
    );
  }
  return <img src={url} alt="" className="size-full object-cover" />;
}

/**
 * Photos and PDFs for the public form: "Take photo" opens the camera on a
 * phone, "Choose files" the usual picker. Large targets for gloved hands.
 */
export function FormFilesField({
  files,
  onChange,
  required,
  maxFiles,
  maxBytes,
}: {
  files: File[];
  onChange: (files: File[]) => void;
  required: boolean;
  maxFiles: number;
  maxBytes: number;
}) {
  const { t } = useTranslation();
  const id = useId();
  const cameraRef = useRef<HTMLInputElement>(null);
  const pickerRef = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const size = megabytes(maxBytes);

  const pick = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const prepared = await Promise.all(
      [...list].map((file) => prepareFormFile(file, maxBytes)),
    );
    const result = addPickedFiles(files, prepared, { maxFiles, maxBytes });
    onChange(result.files);
    const found = result.problem;
    setProblem(
      !found
        ? null
        : found.kind === "tooMany"
          ? t("intake:publicForm.tooManyFiles", { count: found.count })
          : found.kind === "tooLarge"
            ? t("intake:publicForm.fileTooLarge", { name: found.name, size })
            : t("intake:publicForm.fileType", { name: found.name }),
    );
  };

  const full = files.length >= maxFiles;

  return (
    <div className="space-y-2">
      <Label id={`${id}-label`}>
        {t("intake:publicForm.photosLabel")}
        {required && <span aria-hidden="true"> *</span>}
      </Label>
      <p id={`${id}-hint`} className="text-muted-foreground text-xs">
        {t("intake:publicForm.photosHint", { count: maxFiles, size })}
      </p>
      {/* biome-ignore lint/a11y/useSemanticElements: two buttons that open file pickers, not form inputs a fieldset would group */}
      <div
        className="flex flex-wrap gap-2"
        role="group"
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-hint`}
      >
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={full}
          onClick={() => cameraRef.current?.click()}
        >
          <Camera className="size-4" />
          {t("intake:publicForm.takePhoto")}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={full}
          onClick={() => pickerRef.current?.click()}
        >
          <Paperclip className="size-4" />
          {t("intake:publicForm.chooseFiles")}
        </Button>
      </div>
      {/* Hidden inputs: the buttons above are their labels. */}
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          void pick(event.target.files);
          event.target.value = "";
        }}
      />
      <input
        ref={pickerRef}
        type="file"
        accept={REQUEST_FORM_ACCEPT}
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          void pick(event.target.files);
          event.target.value = "";
        }}
      />
      {problem && (
        <p role="alert" className="text-destructive text-sm">
          {problem}
        </p>
      )}
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {files.map((file, index) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: two picks may share a name
              key={`${file.name}-${index}`}
              className="relative flex size-20 items-center justify-center overflow-hidden rounded-md border bg-muted"
              title={file.name}
            >
              <Thumbnail file={file} />
              <Button
                type="button"
                variant="secondary"
                size="icon-xs"
                className="absolute top-1 right-1"
                aria-label={t("intake:publicForm.removeFile", {
                  name: file.name,
                })}
                onClick={() => {
                  onChange(files.filter((_, at) => at !== index));
                  setProblem(null);
                }}
              >
                <X className="size-3" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
