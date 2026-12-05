// ---- Image files picked for upload (org logo, event cover) ----
// The API checks the real file by its content; this only stops an obvious mistake before anything is sent.

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

export const imageFileProblem = (file: { type: string; size: number }): string | null => {
  if (!IMAGE_TYPES.includes(file.type)) return "Choose a PNG, JPEG or WebP image.";
  if (file.size === 0) return "This file is empty.";
  if (file.size > MAX_IMAGE_BYTES) return "The image must be 2 MB or smaller.";
  return null;
};
