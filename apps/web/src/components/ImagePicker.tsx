import type { QueryKey } from "@tanstack/react-query";
import { useState, type ChangeEvent } from "react";
import { useImageChange } from "../api/mutations";
import { imageTypeProblem } from "../lib/images";
import { actionError } from "../lib/org-page";
import { dangerButton, ErrorBox, secondaryButton } from "./ui";

type Props = {
  base: string; // the image's API path: /orgs/{orgId}/logo or /orgs/{orgId}/events/{eventId}/cover
  url: string | null; // the current image
  refresh: QueryKey[];
  hint: string;
  previewClass: string; // size and shape of the preview
  canUpload?: boolean; // false: the image may only be removed (a recalled event's cover)
  maxSide: number; // a bigger picture is shrunk to this many pixels on its longest side before upload
};

// Shows the current image with Choose and Remove. A chosen file is checked here first (its type), then shrunk if big and
// uploaded.
export const ImagePicker = ({ base, url, refresh, hint, previewClass, canUpload = true, maxSide }: Props) => {
  const change = useImageChange(base, refresh, maxSide);
  const [problem, setProblem] = useState<string | null>(null);

  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // the same file can be picked again after an error
    if (!file) return;
    const bad = imageTypeProblem(file.type);
    setProblem(bad);
    if (!bad) change.mutate(file);
  };

  return (
    <div className="space-y-2">
      {url ? (
        <img src={url} alt="" className={`${previewClass} rounded-md border border-slate-200 object-cover`} />
      ) : (
        <div className={`${previewClass} flex items-center justify-center rounded-md border border-dashed border-slate-300 text-xs text-slate-400`}>No image</div>
      )}
      <div className="flex flex-wrap gap-2">
        {canUpload && (
          <label className={`${secondaryButton} cursor-pointer ${change.isPending ? "pointer-events-none opacity-50" : ""}`}>
            {change.isPending ? "Saving..." : url ? "Change image" : "Choose image"}
            <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={pick} disabled={change.isPending} />
          </label>
        )}
        {url && (
          <button type="button" className={dangerButton} disabled={change.isPending} onClick={() => window.confirm("Remove this image?") && change.mutate(null)}>
            Remove
          </button>
        )}
      </div>
      <p className="text-xs text-slate-500">{hint}</p>
      {(problem || change.error) && <ErrorBox>{problem ?? actionError(change.error)}</ErrorBox>}
    </div>
  );
};
