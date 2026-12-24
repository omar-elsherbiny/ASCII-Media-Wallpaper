import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const pfpDir = path.dirname(fileURLToPath(import.meta.url));
const imagesDir = path.join(pfpDir, 'images');
const outDir = path.join(pfpDir, 'out');
const presetsFile = path.join(pfpDir, 'presets.json');
const cutoutScript = path.join(pfpDir, 'cutout.py');
const port = Number(process.env.PORT) || 4173;

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const STATIC_FILES = new Map([
  ['/', { file: 'index.html', mime: 'text/html; charset=utf-8' }],
  ['/index.html', { file: 'index.html', mime: 'text/html; charset=utf-8' }],
  ['/style.css', { file: 'style.css', mime: 'text/css; charset=utf-8' }],
  ['/app.js', { file: 'app.js', mime: 'application/javascript; charset=utf-8' }],
]);

const MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

const MAX_BODY_BYTES = 25 * 1024 * 1024;
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function listImages() {
  if (!fs.existsSync(imagesDir)) return [];
  return fs
    .readdirSync(imagesDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && IMAGE_EXTS.has(path.extname(entry.name).toLowerCase()))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function runCutoutPython(inputBytes) {
  return new Promise((resolve, reject) => {
    const py = spawn('python', [cutoutScript, '-'], {
      cwd: pfpDir,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const outChunks = [];
    const errChunks = [];
    py.stdout.on('data', (c) => outChunks.push(c));
    py.stderr.on('data', (c) => errChunks.push(c));
    py.on('error', reject);
    py.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(Buffer.concat(errChunks).toString('utf8') || `cutout.py exited ${code}`));
        return;
      }
      resolve(Buffer.concat(outChunks));
    });
    py.stdin.end(inputBytes);
  });
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
  const pathname = reqUrl.pathname;

  if (req.method === 'GET' && STATIC_FILES.has(pathname)) {
    const entry = STATIC_FILES.get(pathname);
    const full = path.join(pfpDir, entry.file);
    if (!fs.existsSync(full)) {
      res.writeHead(404);
      res.end('Not built yet. Run npm run build inside pfp/.');
      return;
    }
    res.writeHead(200, { 'Content-Type': entry.mime, 'Cache-Control': 'no-store' });
    fs.createReadStream(full).pipe(res);
    return;
  }

  if (req.method === 'GET' && pathname === '/api/images') {
    sendJson(res, 200, { images: listImages(), cutoutSupported: fs.existsSync(cutoutScript) });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/presets') {
    try {
      if (!fs.existsSync(presetsFile)) {
        sendJson(res, 200, { presets: [] });
        return;
      }
      const parsed = JSON.parse(fs.readFileSync(presetsFile, 'utf8'));
      sendJson(res, 200, { presets: Array.isArray(parsed) ? parsed : [] });
    } catch {
      sendJson(res, 200, { presets: [] });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/presets') {
    try {
      const buf = await readBody(req, 512 * 1024);
      const parsed = JSON.parse(buf.toString('utf8'));
      const list = Array.isArray(parsed?.presets) ? parsed.presets : null;
      if (!list) {
        sendJson(res, 400, { error: 'Expected { presets: [...] }' });
        return;
      }
      fs.writeFileSync(presetsFile, JSON.stringify(list, null, 2) + '\n', 'utf8');
      sendJson(res, 200, { saved: list.length });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid JSON' });
    }
    return;
  }

  if (req.method === 'GET' && pathname.startsWith('/images/')) {
    const rawName = decodeURIComponent(pathname.slice('/images/'.length));
    const safeName = path.basename(rawName);
    const ext = path.extname(safeName).toLowerCase();
    if (safeName !== rawName || !IMAGE_EXTS.has(ext)) {
      res.writeHead(400);
      res.end('Invalid image name');
      return;
    }
    const full = path.join(imagesDir, safeName);
    if (!fs.existsSync(full)) {
      res.writeHead(404);
      res.end('Image not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME_BY_EXT[ext] || 'application/octet-stream' });
    fs.createReadStream(full).pipe(res);
    return;
  }

  // Local AI anime subject segmentation (returns grayscale PNG alpha mask).
  if ((req.method === 'GET' || req.method === 'POST') && pathname === '/api/cutout') {
    try {
      let inputBytes;
      const imageParam = reqUrl.searchParams.get('image');
      if (imageParam) {
        const safeName = path.basename(imageParam);
        const ext = path.extname(safeName).toLowerCase();
        if (safeName !== imageParam || !IMAGE_EXTS.has(ext)) {
          sendJson(res, 400, { error: 'Invalid image name' });
          return;
        }
        const full = path.join(imagesDir, safeName);
        if (!fs.existsSync(full)) {
          sendJson(res, 404, { error: 'Image not found' });
          return;
        }
        inputBytes = fs.readFileSync(full);
      } else {
        inputBytes = await readBody(req, MAX_BODY_BYTES);
      }

      if (!inputBytes || inputBytes.length < 16) {
        sendJson(res, 400, { error: 'Empty image payload' });
        return;
      }

      const maskPng = await runCutoutPython(inputBytes);
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Cache-Control': 'no-store',
      });
      res.end(maskPng);
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : 'Cutout failed' });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/export') {
    const rawName = reqUrl.searchParams.get('name') || 'export.png';
    const base = path.basename(rawName).replace(/[^a-zA-Z0-9._-]+/g, '_');
    const safeName = base.toLowerCase().endsWith('.png') ? base : `${base}.png`;

    try {
      const buf = await readBody(req, MAX_BODY_BYTES);
      if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIG)) {
        sendJson(res, 400, { error: 'Invalid PNG payload' });
        return;
      }
      fs.mkdirSync(outDir, { recursive: true });
      const target = path.join(outDir, safeName);
      fs.writeFileSync(target, buf);
      sendJson(res, 200, { saved: safeName, bytes: buf.length });
    } catch (err) {
      sendJson(res, 413, { error: err instanceof Error ? err.message : 'Export failed' });
    }
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

server.listen(port, '127.0.0.1', () => {
  console.log(`PFP Dither Studio running at http://127.0.0.1:${port}`);
  console.log(`Images folder: ${imagesDir} (${listImages().length} images)`);
  console.log(`Export folder: ${outDir}`);
});
