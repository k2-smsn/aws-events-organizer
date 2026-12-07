// Checks an uploaded file by its CONTENT, never by its name or the Content-Type the browser claimed: the first bytes
// ("magic numbers") say what the file really is, and the header says its size in pixels. Nothing is decoded, so a huge
// or broken image cannot make the Lambda run out of memory.
//   PNG:  89 50 4E 47 0D 0A 1A 0A, then the IHDR chunk: width and height as 4-byte big-endian numbers at bytes 16 and 20
//   JPEG: FF D8 FF, then markers; the first "start of frame" marker (SOF) holds height and width (2 bytes each)
//   WebP: "RIFF" <size> "WEBP", then a VP8 (lossy), VP8L (lossless) or VP8X (extended) chunk that holds the size
// Example: a 512 x 512 PNG logo -> { type: "image/png", width: 512, height: 512 }.

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];
export const isImageType = (value: unknown): value is ImageType =>
  typeof value === "string" && (IMAGE_TYPES as readonly string[]).includes(value);

export type ImageInfo = { type: ImageType; width: number; height: number };
export type ImageRules = { maxBytes: number; minSide: number; maxSide: number };

const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u16le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u24le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const u32be = (b: Uint8Array, i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
const startsWith = (b: Uint8Array, bytes: number[]) => bytes.every((v, i) => b[i] === v);

const png = (b: Uint8Array): ImageInfo | null => {
  if (b.length < 24 || !startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return null;
  if (ascii(b, 12, 4) !== "IHDR") return null; // IHDR must be the first chunk
  return { type: "image/png", width: u32be(b, 16), height: u32be(b, 20) };
};

// SOF0-SOF15 except DHT (C4), JPG (C8) and DAC (CC), which share the range but are not frames.
const isStartOfFrame = (m: number) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;

const jpeg = (b: Uint8Array): ImageInfo | null => {
  if (b.length < 4 || !startsWith(b, [0xff, 0xd8, 0xff])) return null;
  let i = 2; // just after the SOI marker (FF D8)
  while (i + 3 < b.length) {
    if (b[i] !== 0xff) return null; // every segment starts with FF
    while (b[i] === 0xff && i < b.length) i++; // FF fill bytes may repeat
    const marker = b[i];
    i++;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue; // markers without a length
    if (marker === 0xd9 || marker === 0xda) return null; // end of image / start of scan before any frame
    if (i + 1 >= b.length) return null;
    const length = u16be(b, i); // counts its own 2 bytes
    if (length < 2) return null;
    if (isStartOfFrame(marker)) {
      if (i + 6 >= b.length) return null;
      return { type: "image/jpeg", height: u16be(b, i + 3), width: u16be(b, i + 5) }; // length(2) precision(1) height width
    }
    i += length;
  }
  return null;
};

const webp = (b: Uint8Array): ImageInfo | null => {
  if (b.length < 30 || ascii(b, 0, 4) !== "RIFF" || ascii(b, 8, 4) !== "WEBP") return null;
  const chunk = ascii(b, 12, 4);
  if (chunk === "VP8 ") {
    if (!(b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a)) return null; // the key frame's start code
    return { type: "image/webp", width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
  }
  if (chunk === "VP8L") {
    if (b[20] !== 0x2f) return null; // the lossless signature byte
    const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24); // 14 bits width-1, then 14 bits height-1
    return { type: "image/webp", width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8X") return { type: "image/webp", width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
  return null;
};

// What the file really is, or null if it is none of the accepted formats (or its header is cut short).
export const readImageInfo = (bytes: Uint8Array): ImageInfo | null => png(bytes) ?? jpeg(bytes) ?? webp(bytes);

// The full check of an upload: size, real format, the format the uploader declared, and the pixel size.
export const checkImage = (
  bytes: Uint8Array,
  declaredType: string | undefined,
  rules: ImageRules
): { ok: true; info: ImageInfo } | { ok: false; error: string } => {
  if (bytes.length === 0) return { ok: false, error: "The file is empty" };
  if (bytes.length > rules.maxBytes) return { ok: false, error: `The file is larger than ${rules.maxBytes} bytes` };
  const info = readImageInfo(bytes);
  if (!info) return { ok: false, error: "The file is not a PNG, JPEG or WebP image" };
  if (info.type !== declaredType) return { ok: false, error: `The file is ${info.type}, not ${declaredType}` };
  const { width, height } = info;
  if (width < rules.minSide || height < rules.minSide || width > rules.maxSide || height > rules.maxSide) {
    return { ok: false, error: `The image is ${width} x ${height} pixels; each side must be ${rules.minSide} to ${rules.maxSide}` };
  }
  return { ok: true, info };
};
