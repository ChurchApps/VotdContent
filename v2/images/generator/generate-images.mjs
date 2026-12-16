import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

let sharp;
try {
  ({ default: sharp } = await import("sharp"));
} catch {
  console.error("Missing dependency: sharp\nRun: npm install --no-save sharp");
  process.exit(1);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const imagesDir = path.resolve(__dirname, "..");
const force = process.argv.includes("--force");

const ORIGINAL_RE = /^original\.(jpe?g|png|webp|avif|tiff?)$/i;

const OUTPUTS = [
  { name: "4k.webp", maxSize: 3840, quality: 88 },
  { name: "hd.webp", maxSize: 1920, quality: 85 }, // Full HD (1080p)
  { name: "thumb.webp", maxSize: 480, quality: 70 },
];

let generated = 0;
let skipped = 0;

for (const entry of fs.readdirSync(imagesDir, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;

  const dir = path.join(imagesDir, entry.name);
  const originalFile = fs.readdirSync(dir).find((f) => ORIGINAL_RE.test(f));
  if (!originalFile) continue;

  const src = path.join(dir, originalFile);

  for (const out of OUTPUTS) {
    const dest = path.join(dir, out.name);
    if (!force && fs.existsSync(dest)) {
      skipped++;
      continue;
    }

    await sharp(src)
      .resize(out.maxSize, out.maxSize, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: out.quality })
      .toFile(dest);

    generated++;
    console.log(`Generated ${entry.name}/${out.name}`);
  }
}

console.log(`Done. Generated: ${generated}, Skipped: ${skipped}`);
