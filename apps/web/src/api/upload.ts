import { apiFetch } from "./client";

// The answer of POST .../upload-url: a signed S3 form for ONE file, valid 5 minutes.
type UploadForm = { uploadId: string; url: string; fields: Record<string, string>; maxBytes: number; expiresAt: string };

// An image upload in three steps. `base` is the image's API path: /orgs/{orgId}/logo or /orgs/{orgId}/events/{eventId}/cover.
//   1. POST {base}/upload-url {contentType}: the API hands out a signed form (it refuses if the image could never be saved).
//   2. The browser posts the file straight to S3 with that form: every form field first, the file LAST (S3 ignores fields
//      after the file). S3 answers 204.
//   3. POST {base} {uploadId}: the API checks the file by its content and makes it the image.
export const uploadImage = async (base: string, file: File): Promise<unknown> => {
  const form = await apiFetch<UploadForm>(`${base}/upload-url`, { method: "POST", body: { contentType: file.type } });
  if (file.size > form.maxBytes) throw new Error("The image is too large.");
  const data = new FormData();
  for (const [name, value] of Object.entries(form.fields)) data.append(name, value);
  data.append("file", file);
  const res = await fetch(form.url, { method: "POST", body: data });
  if (!res.ok) throw new Error(`The upload was refused (${res.status}). Please try again.`);
  return apiFetch<unknown>(base, { method: "POST", body: { uploadId: form.uploadId } });
};
