// Regenerates app/favicon.ico, apple-icon.png, opengraph-image.png and twitter-image.png
// from app/icon.svg (the .bk-brand-mark). Run: node scripts/generate-icons.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const appDir = join(dirname(fileURLToPath(import.meta.url)), "..", "app");
const svg = readFileSync(join(appDir, "icon.svg"));
const png = (size) => sharp(svg, { density: 384 }).resize(size, size).png().toBuffer();

// favicon.ico with PNG-compressed 16, 32, 48 entries
const sizes = [16, 32, 48];
const images = await Promise.all(sizes.map(png));
const header = Buffer.alloc(6);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = 6 + 16 * sizes.length;
const entries = sizes.map((s, i) => {
  const e = Buffer.alloc(16);
  e.writeUInt8(s, 0);
  e.writeUInt8(s, 1);
  e.writeUInt16LE(1, 4);
  e.writeUInt16LE(32, 6);
  e.writeUInt32LE(images[i].length, 8);
  e.writeUInt32LE(offset, 12);
  offset += images[i].length;
  return e;
});
writeFileSync(join(appDir, "favicon.ico"), Buffer.concat([header, ...entries, ...images]));

// apple touch icon: full-bleed square, iOS rounds the corners itself
const flat = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#005c55"/><rect x="7" y="7" width="18" height="18" rx="2.3" fill="#fff" fill-opacity="0.81"/></svg>`,
);
writeFileSync(join(appDir, "apple-icon.png"), await sharp(flat, { density: 1152 }).resize(180, 180).png().toBuffer());

// social card 1200x630: brand mark on primary background
const mark = await png(240);
const card = await sharp({ create: { width: 1200, height: 630, channels: 4, background: "#005c55" } })
  .composite([{ input: mark, left: 480, top: 195 }])
  .png()
  .toBuffer();
writeFileSync(join(appDir, "opengraph-image.png"), card);
writeFileSync(join(appDir, "twitter-image.png"), card);
