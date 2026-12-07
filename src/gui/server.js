import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { listProfiles, discoverLocalVortexExtensions } from '../core/profiles.js';
import { analyzeProject, buildPackage, inspectArchive } from '../core/packager.js';
import { loadManifest, saveManifest, MANIFEST_FILENAME } from '../core/manifest.js';

const __dirname = typeof __filename === 'string'
  ? path.dirname(__filename)
  : path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function readJsonBody(req, maxBytes = 64 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/**
 * Native Windows Folder / File picker dialog via PowerShell WinForms (zero npm dependencies).
 */
function pickPathWindows(mode = 'folder') {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') {
      reject(new Error('Native picker is supported on Windows; paste a path directly on macOS/Linux.'));
      return;
    }
    const psScript = mode === 'file'
      ? `Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.OpenFileDialog; $d.Filter = "Mod Archives & Manifests (*.zip;vortex-package.json)|*.zip;*.json|All Files (*.*)|*.*"; $d.Title = "Select Mod Archive or Manifest"; if ($d.ShowDialog() -eq "OK") { Write-Output $d.FileName }`
      : `Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = "Select Mod Source or Output Folder"; $d.UseDescriptionForTitle = $true; if ($d.ShowDialog() -eq "OK") { Write-Output $d.SelectedPath }`;

    execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', psScript], { windowsHide: false }, (err, stdout) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(stdout.trim() || null);
    });
  });
}

function revealInExplorer(targetPath) {
  if (process.platform === 'win32') {
    spawn('explorer.exe', [`/select,${path.resolve(targetPath)}`], { detached: true, stdio: 'ignore' }).unref();
  }
}

async function openDesktopWindow(url) {
  if (process.platform === 'win32') {
    const candidates = [
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ];
    for (const exe of candidates) {
      const exists = await fs.stat(exe).then(() => true).catch(() => false);
      if (exists) {
        spawn(exe, [`--app=${url}`, '--window-size=1320,880'], { detached: true, stdio: 'ignore' }).unref();
        return;
      }
    }
    spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

export async function startGuiServer({ port = 4780, openBrowser = true } = {}) {
  const dropSessionRoot = path.join(os.tmpdir(), 'vmp-drop-sessions');
  await fs.mkdir(dropSessionRoot, { recursive: true });

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url, `http://${req.headers.host}`);
      const pathname = urlObj.pathname;

      // API Routes
      if (pathname === '/api/profiles' && req.method === 'GET') {
        const [profiles, localExtensions] = await Promise.all([
          Promise.resolve(listProfiles()),
          discoverLocalVortexExtensions(),
        ]);
        return sendJson(res, 200, { profiles, localExtensions, defaultOutDir: path.join(os.homedir(), 'Downloads') });
      }

      if (pathname === '/api/pick-path' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const picked = await pickPathWindows(body.mode === 'file' ? 'file' : 'folder');
        return sendJson(res, 200, { path: picked });
      }

      if (pathname === '/api/reveal' && req.method === 'POST') {
        const body = await readJsonBody(req);
        if (body.path) revealInExplorer(body.path);
        return sendJson(res, 200, { ok: true });
      }

      if (pathname === '/api/upload-drop' && req.method === 'POST') {
        const body = await readJsonBody(req, 128 * 1024 * 1024);
        const files = Array.isArray(body.files) ? body.files : [];
        if (files.length === 0) return sendJson(res, 400, { error: 'No files provided' });

        const sessionName = (body.rootName || 'DroppedMod').replace(/[^A-Za-z0-9._-]/g, '_') + '-' + Date.now();
        const sessionDir = path.join(dropSessionRoot, sessionName);
        await fs.mkdir(sessionDir, { recursive: true });

        for (const f of files) {
          const safeRel = String(f.relPath || f.name || 'file').replace(/\\/g, '/').replace(/^\/+/, '');
          const dest = path.resolve(sessionDir, safeRel);
          if (!dest.startsWith(path.resolve(sessionDir))) continue; // Prevent path traversal
          await fs.mkdir(path.dirname(dest), { recursive: true });
          await fs.writeFile(dest, Buffer.from(f.base64 || '', 'base64'));
        }
        return sendJson(res, 200, { sourceDir: sessionDir, fileCount: files.length });
      }

      if (pathname === '/api/analyze' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const analysis = await analyzeProject(body);
        const { _internalFiles, ...pub } = analysis;
        return sendJson(res, 200, pub);
      }

      if (pathname === '/api/inspect' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const result = await inspectArchive(body.sourceDir, body.gameProfile || 'generic', {
          allowProtected: Boolean(body.allowProtected),
        });
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/build' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const result = await buildPackage(body);
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/manifest/save' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const target = body.manifestPath || path.join(body.sourceDir || process.cwd(), MANIFEST_FILENAME);
        const saved = await saveManifest(target, body.manifest || body);
        return sendJson(res, 200, { path: target, manifest: saved });
      }

      if (pathname === '/api/manifest/load' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const loaded = await loadManifest(body.manifestPath);
        return sendJson(res, 200, { manifest: loaded });
      }

      // Static files (supports embedded assets when packaged as a standalone .exe)
      const reqFile = pathname === '/' ? '/index.html' : pathname;
      const embeddedAssets = globalThis.__VMP_EMBEDDED_ASSETS__;
      if (embeddedAssets && Object.prototype.hasOwnProperty.call(embeddedAssets, reqFile)) {
        const ext = path.extname(reqFile).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        res.end(embeddedAssets[reqFile]);
        return;
      }

      const safePath = path.resolve(PUBLIC_DIR, '.' + reqFile);
      if (!safePath.startsWith(PUBLIC_DIR)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      const data = await fs.readFile(safePath);
      const ext = path.extname(safePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      res.end(data);
    } catch (err) {
      sendJson(res, 400, {
        error: err.message || String(err),
        validation: err.validation || null,
      });
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        server.listen(0, '127.0.0.1', resolve);
      } else {
        reject(err);
      }
    });
    server.listen(port, '127.0.0.1', resolve);
  });

  const addr = server.address();
  const actualUrl = `http://127.0.0.1:${addr.port}`;
  console.log(`Vortex Mod Packager GUI running at ${actualUrl}`);
  console.log('Press Ctrl+C to stop the server.');

  if (openBrowser) {
    await openDesktopWindow(actualUrl);
  }

  return { server, url: actualUrl, port: addr.port };
}
