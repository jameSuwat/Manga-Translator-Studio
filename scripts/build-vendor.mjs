// Copies the browser vendor files (JSZip + the Thai font faces used by the UI)
// from node_modules into public/vendor, so the app works as a static site on
// Vercel without any server rewriting node_modules paths.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'public', 'vendor');
const SRC = path.join(root, 'node_modules');

const fontCss = [
  'noto-serif-thai/400.css',
  'noto-serif-thai/700.css',
  'mali/500.css',
  'mali/700.css',
  'kanit/600.css',
  'kanit/700.css',
];

function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

let count = 0;
copyFile(path.join(SRC, 'jszip', 'dist', 'jszip.min.js'), path.join(out, 'jszip.min.js'));
count++;

for (const rel of fontCss) {
  const cssPath = path.join(SRC, '@fontsource', rel);
  if (!fs.existsSync(cssPath)) {
    console.warn('ข้ามฟอนต์ที่ไม่มี:', rel);
    continue;
  }
  const css = fs.readFileSync(cssPath, 'utf8');
  const destCss = path.join(out, 'fontsource', rel);
  copyFile(cssPath, destCss);
  count++;
  for (const m of css.matchAll(/url\(\.\/files\/([^)]+)\)/g)) {
    const file = m[1];
    const src = path.join(path.dirname(cssPath), 'files', file);
    if (!fs.existsSync(src)) continue;
    copyFile(src, path.join(path.dirname(destCss), 'files', file));
    count++;
  }
}

console.log(`คัดลอกไฟล์ vendor แล้ว ${count} ไฟล์ -> public/vendor`);
