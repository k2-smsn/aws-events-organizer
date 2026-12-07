// The public address of a stored image, an org logo or an event cover, or null when there is none.
// Terraform sets MEDIA_URL, https://<media distribution domain>, on every Lambda that answers with an image URL.
// Its own file with no imports on purpose, so the handlers that only SHOW images do not bundle the upload code.
// Example: media/5b1f gives https://d123.cloudfront.net/media/5b1f.
export const mediaUrl = (key: unknown): string | null =>
  typeof key === "string" && key !== "" ? `${process.env.MEDIA_URL}/${key}` : null;
