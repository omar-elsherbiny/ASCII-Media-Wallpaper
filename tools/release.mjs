import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const outDir = path.resolve(root, '..', 'ascii_media_dist');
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

// Preserve Steam Workshop metadata across future release updates once published.
const existingProjectPath = path.join(outDir, 'project.json');
let existingWorkshop = {};
if (fs.existsSync(existingProjectPath)) {
  try {
    const prev = JSON.parse(fs.readFileSync(existingProjectPath, 'utf8'));
    if (prev.workshopid) existingWorkshop.workshopid = prev.workshopid;
    if (prev.workshopurl) existingWorkshop.workshopurl = prev.workshopurl;
    if (prev.version !== undefined) existingWorkshop.version = prev.version;
    if (prev.visibility) existingWorkshop.visibility = prev.visibility;
  } catch {
    // Ignore unreadable prior manifest
  }
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

let totalBytes = 0;
for (const file of runtimeFiles) {
  const src = path.join(root, file);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing required release file: ${file}`);
  }
  const dst = path.join(outDir, file);
  if (file === 'project.json' && Object.keys(existingWorkshop).length > 0) {
    const merged = { ...project, ...existingWorkshop };
    fs.writeFileSync(dst, JSON.stringify(merged, null, '\t') + '\n', 'utf8');
  } else {
    fs.copyFileSync(src, dst);
  }
  totalBytes += fs.statSync(dst).size;
}

console.log(
  `Release bundle ready in ${outDir} (${runtimeFiles.length} files, ${(totalBytes / 1024).toFixed(1)} KB)`
);
