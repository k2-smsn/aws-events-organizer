import { imageFileProblem, MAX_IMAGE_BYTES, shrinkSize, shrinkType } from "../lib/images";
import { apiFetch } from "./client";

// The answer of POST upload-url for a logo or a cover: a signed S3 form for ONE file, valid 5 minutes.
type UploadForm = { uploadId: string; url: string; fields: Record<string, string>; maxBytes: number; expiresAt: string };

const loadImage = (file: File): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("This file could not be read as an image."));
    };
    img.src = url;
  });

const encode = (canvas: HTMLCanvasElement, type: string): Promise<Blob> =>
  new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The image could not be resized."))), type, 0.85));

// A phone photo is often 3 to 5 MB and 4000 px wide. A picture over 2 MB or over maxSide pixels is redrawn on a canvas
// (an <img> applies the photo's rotation, so it comes out upright) and saved again: a PNG as PNG, anything else as JPEG.
// A PNG that is still over 2 MB is saved as JPEG on a white background instead (JPEG has no transparency).
export const shrinkImage = async (file: File, maxSide: number): Promise<File> => {
  const img = await loadImage(file);
  const size = shrinkSize(img.naturalWidth, img.naturalHeight, file.size, maxSide);
  if (!size) return file;
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("The image could not be resized.");
  let type = shrinkType(file.type);
  if (type === "image/jpeg") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, size.width, size.height);
  }
  ctx.drawImage(img, 0, 0, size.width, size.height);
  let blob = await encode(canvas, type);
  if (blob.size > MAX_IMAGE_BYTES && type === "image/png") {
    type = "image/jpeg";
    ctx.globalCompositeOperation = "destination-over"; // paint white BEHIND the picture already drawn
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, size.width, size.height);
    blob = await encode(canvas, type);
  }
  const name = file.name.replace(/\.[^.]*$/, "") + (blob.type === "image/png" ? ".png" : ".jpg");
  return new File([blob], name, { type: blob.type });
};

// An image upload in three parts, after shrinking a big picture. `base` is the image's API path, /orgs/{orgId}/logo or
// /orgs/{orgId}/events/{eventId}/cover.
// First POST {base}/upload-url with the contentType. The API hands out a signed form, and refuses if the image could never be saved.
// Then the browser posts the file straight to S3 with that form: every form field first and the file LAST, because S3
// ignores fields after the file. S3 answers 204.
// Last POST {base} with the uploadId. The API checks the file by its content and makes it the image.
export const uploadImage = async (base: string, picked: File, maxSide: number): Promise<unknown> => {
  const file = await shrinkImage(picked, maxSide);
  const problem = imageFileProblem(file);
  if (problem) throw new Error(problem);
  const form = await apiFetch<UploadForm>(`${base}/upload-url`, { method: "POST", body: { contentType: file.type } });
  if (file.size > form.maxBytes) throw new Error("The image is too large.");
  const data = new FormData();
  for (const [name, value] of Object.entries(form.fields)) data.append(name, value);
  data.append("file", file);
  const res = await fetch(form.url, { method: "POST", body: data });
  if (!res.ok) throw new Error(`The upload was refused (${res.status}). Please try again.`);
  return apiFetch<unknown>(base, { method: "POST", body: { uploadId: form.uploadId } });
};
