import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

let wawoff2;
try {
  ({ default: wawoff2 } = await import("wawoff2"));
} catch {
  console.error("Missing dependency: wawoff2\nRun: npm install --no-save wawoff2");
  process.exit(1);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fontsDir = path.resolve(__dirname, "../fonts");

if (!fs.existsSync(fontsDir)) {
  console.error("No fonts directory found at", fontsDir);
  process.exit(1);
}

let converted = 0;

for (const file of fs.readdirSync(fontsDir)) {
  if (!/\.(ttf|otf)$/i.test(file)) continue;

  const src = path.join(fontsDir, file);
  const outName = file.replace(/\.(ttf|otf)$/i, ".woff2");
  const dest = path.join(fontsDir, outName);

  const input = fs.readFileSync(src);
  const output = await wawoff2.compress(input);
  fs.writeFileSync(dest, Buffer.from(output));

  converted++;
  console.log(`Converted ${file} -> ${outName}`);
}

const woff2Files = fs
  .readdirSync(fontsDir)
  .filter((f) => /\.woff2$/i.test(f))
  .sort();

fs.writeFileSync(path.join(fontsDir, "fonts.json"), JSON.stringify(woff2Files, null, 2) + "\n");
console.log(`Done. Converted: ${converted}, fonts.json: ${woff2Files.length} fonts`);
