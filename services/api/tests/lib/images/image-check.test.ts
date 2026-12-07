import { describe, expect, it } from "vitest";
import { checkImage, isImageType, readImageInfo } from "../../../src/lib/images/image-check";

// Tiny hand-made files: only the header bytes the checker reads, padded with zeros.
const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));
const be16 = (n: number) => [n >> 8, n & 0xff];
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
const le16 = (n: number) => [n & 0xff, n >> 8];
const le24 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff];
const le32 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
const zeros = (n: number) => new Array<number>(n).fill(0);

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const pngFile = (w: number, h: number) => bytes(PNG_SIG, be32(13), "IHDR", be32(w), be32(h), [8, 6, 0, 0, 0], zeros(4));

const app0 = [0xff, 0xe0, ...be16(16), ...zeros(14)];
const dht = [0xff, 0xc4, ...be16(5), 0, 0, 0];
const sof = (marker: number, w: number, h: number) => [0xff, marker, ...be16(17), 8, ...be16(h), ...be16(w), 3, ...zeros(9)];
const jpegFile = (...segments: number[][]) => bytes([0xff, 0xd8], ...segments, [0xff, 0xd9]);

const riff = (chunk: string, body: number[]) => bytes("RIFF", le32(22), "WEBP", chunk, le32(10), body, zeros(4));
const vp8File = (w: number, h: number) => riff("VP8 ", [0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a, ...le16(w), ...le16(h)]);
const vp8lFile = (w: number, h: number) => riff("VP8L", [0x2f, ...le32((w - 1) | ((h - 1) << 14)), 0, 0, 0, 0, 0]);
const vp8xFile = (w: number, h: number) => riff("VP8X", [0, 0, 0, 0, ...le24(w - 1), ...le24(h - 1)]);

const RULES = { maxBytes: 2_097_152, minSide: 64, maxSide: 4096 };

describe("readImageInfo: the real format and size from the bytes", () => {
  it("PNG", () => {
    expect(readImageInfo(pngFile(512, 300))).toEqual({ type: "image/png", width: 512, height: 300 });
    expect(readImageInfo(pngFile(70000, 1))).toEqual({ type: "image/png", width: 70000, height: 1 }); // big numbers are read, then refused by the rules
  });

  it("a PNG whose first chunk is not IHDR is not accepted", () => {
    const file = pngFile(64, 64);
    file.set([..."IDAT"].map((c) => c.charCodeAt(0)), 12);
    expect(readImageInfo(file)).toBeNull();
  });

  it("JPEG: baseline, progressive, after other segments and fill bytes", () => {
    expect(readImageInfo(jpegFile(app0, sof(0xc0, 640, 480)))).toEqual({ type: "image/jpeg", width: 640, height: 480 });
    expect(readImageInfo(jpegFile(app0, dht, sof(0xc2, 800, 600)))).toEqual({ type: "image/jpeg", width: 800, height: 600 });
    expect(readImageInfo(jpegFile(app0, [0xff, 0xff], sof(0xc1, 100, 200)))).toEqual({ type: "image/jpeg", width: 100, height: 200 });
  });

  it("a JPEG that reaches the image data (SOS) or its end before a frame header has no size", () => {
    expect(readImageInfo(jpegFile(app0, [0xff, 0xda, ...be16(2)]))).toBeNull();
    expect(readImageInfo(jpegFile(app0))).toBeNull();
    expect(readImageInfo(bytes([0xff, 0xd8, 0xff, 0xe0, 0x00]))).toBeNull(); // cut short
  });

  it("WebP: lossy (VP8), lossless (VP8L) and extended (VP8X)", () => {
    expect(readImageInfo(vp8File(320, 240))).toEqual({ type: "image/webp", width: 320, height: 240 });
    expect(readImageInfo(vp8lFile(4096, 64))).toEqual({ type: "image/webp", width: 4096, height: 64 });
    expect(readImageInfo(vp8xFile(1000, 2000))).toEqual({ type: "image/webp", width: 1000, height: 2000 });
  });

  it("a WebP with a broken start code or signature is not accepted", () => {
    const lossy = vp8File(320, 240);
    lossy[23] = 0;
    expect(readImageInfo(lossy)).toBeNull();
    const lossless = vp8lFile(64, 64);
    lossless[20] = 0;
    expect(readImageInfo(lossless)).toBeNull();
    expect(readImageInfo(riff("ALPH", zeros(10)))).toBeNull();
  });

  it("other files are not images", () => {
    expect(readImageInfo(bytes("GIF89a", zeros(30)))).toBeNull();
    expect(readImageInfo(bytes("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(readImageInfo(bytes("%PDF-1.7", zeros(30)))).toBeNull();
    expect(readImageInfo(new Uint8Array())).toBeNull();
  });
});

describe("checkImage: the rules for an upload", () => {
  it("accepts a fitting image and returns what it is", () => {
    expect(checkImage(pngFile(512, 512), "image/png", RULES)).toEqual({ ok: true, info: { type: "image/png", width: 512, height: 512 } });
  });

  it("the side limits are inclusive", () => {
    expect(checkImage(pngFile(64, 4096), "image/png", RULES).ok).toBe(true);
    expect(checkImage(pngFile(63, 100), "image/png", RULES)).toEqual({ ok: false, error: "The image is 63 x 100 pixels; each side must be 64 to 4096" });
    expect(checkImage(pngFile(100, 4097), "image/png", RULES).ok).toBe(false);
  });

  it("refuses an empty or too large file", () => {
    expect(checkImage(new Uint8Array(), "image/png", RULES)).toEqual({ ok: false, error: "The file is empty" });
    expect(checkImage(pngFile(100, 100), "image/png", { ...RULES, maxBytes: 10 })).toEqual({ ok: false, error: "The file is larger than 10 bytes" });
  });

  it("refuses a file that is not an image, whatever type was declared", () => {
    expect(checkImage(bytes("<html>", zeros(40)), "image/png", RULES)).toEqual({ ok: false, error: "The file is not a PNG, JPEG or WebP image" });
  });

  it("refuses a real image of another type than declared", () => {
    expect(checkImage(jpegFile(sof(0xc0, 100, 100)), "image/png", RULES)).toEqual({ ok: false, error: "The file is image/jpeg, not image/png" });
    expect(checkImage(pngFile(100, 100), undefined, RULES).ok).toBe(false);
  });
});

describe("isImageType", () => {
  it("only the three accepted types", () => {
    expect(["image/png", "image/jpeg", "image/webp"].every(isImageType)).toBe(true);
    expect(["image/gif", "image/svg+xml", "IMAGE/PNG", "", null, 1].some(isImageType)).toBe(false);
  });
});
