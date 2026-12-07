// The public address of a stored image (an org logo, an event cover), or null when there is none.
// MEDIA_URL (https://<media distribution domain>) is set by Terraform on every Lambda that answers with an image URL.
// Its own file with no imports on purpose: the handlers that only SHOW images do not bundle the upload code.
// Example: "media/5b1f..." -> "https://d123.cloudfront.net/media/5b1f...".
export const mediaUrl = (key: unknown): string | null =>
  typeof key === "string" && key !== "" ? `${process.env.MEDIA_URL}/${key}` : null;
