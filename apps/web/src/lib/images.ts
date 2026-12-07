import type { ConfirmText } from "./format";

// IMAGE FILES PICKED FOR UPLOAD
// An org logo or an event cover. The API checks the real file by its content. This only stops an obvious mistake and
// shrinks big phone photos before anything is sent, because the upload form allows at most 2 MB.

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
// The longest side a picture is shrunk to. Both stay well above the API's minimum (cover 200 px, logo 64 px).
export const COVER_MAX_SIDE = 2000;
export const LOGO_MAX_SIDE = 1024;

// No promise of a new upload: a recalled event may lose its cover but not get a new one.
export const removeImageConfirm = (what: "logo" | "cover"): ConfirmText => ({
  title: `Remove the ${what}?`,
  body: `The ${what} is deleted for good. Some visitors may still see the old picture for a little while.`,
  confirmLabel: `Remove ${what}`,
  danger: true,
});

export const imageTypeProblem =(type: string): string | null => (IMAGE_TYPES.includes(type) ? null : "Choose a PNG, JPEG or WebP image.");

// The final check before sending (after any shrinking).
export const imageFileProblem = (file: { type: string; size: number }): string | null => {
  const badType = imageTypeProblem(file.type);
  if (badType) return badType;
  if (file.size === 0) return "This file is empty.";
  if (file.size > MAX_IMAGE_BYTES) return "The image must be 2 MB or smaller.";
  return null;
};

// The size to redraw a picture at, or null when it can be sent as it is (small enough in bytes AND pixels).
export const shrinkSize = (width: number, height: number, bytes: number, maxSide: number): { width: number; height: number } | null => {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  if (scale === 1 && bytes <= MAX_IMAGE_BYTES) return null;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
};

// The type a redrawn picture is saved as: a PNG stays PNG (it may be transparent, like most logos); everything else
// becomes JPEG, which every browser can write and which keeps photos small.
export const shrinkType = (type: string): "image/png" | "image/jpeg" => (type === "image/png" ? "image/png" : "image/jpeg");
