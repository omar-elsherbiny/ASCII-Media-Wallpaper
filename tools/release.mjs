import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, 'dist');
const project = JSON.parse(fs.readFileSync(path.join(root, 'project.json'), 'utf8'));
const previewFile = project.preview || 'preview.jpg';
const runtimeFiles = [
  'index.html',
  'style.css',
  'app.js',
  'color-thief.min.js',
  'project.json',
  previewFile,
];

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

let totalBytes = 0;
for (const file of runtimeFiles) {
  const src = path.join(root, file);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing required release file: ${file}`);
  }
  const dst = path.join(outDir, file);
  fs.copyFileSync(src, dst);
  totalBytes += fs.statSync(dst).size;
}

console.log(
  `Release bundle ready in dist/ (${runtimeFiles.length} files, ${(totalBytes / 1024).toFixed(1)} KB)`
);
