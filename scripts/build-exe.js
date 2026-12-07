import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { rcedit } from 'rcedit';
import { ZipBuilder } from '../src/core/zip.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BUILD_DIR = path.join(ROOT, 'build');
const DIST_DIR = path.join(ROOT, 'dist');
const PUBLIC_DIR = path.join(ROOT, 'src', 'gui', 'public');

async function findSigntool() {
  const base = 'C:\\Program Files (x86)\\Windows Kits\\10\\bin';
  let dirs;
  try {
    dirs = await fs.readdir(base);
  } catch {
    return null;
  }
  const versions = dirs.filter((d) => /^\d+\.\d+/.test(d)).sort().reverse();
  for (const v of versions) {
    const candidate = path.join(base, v, 'x64', 'signtool.exe');
    const ok = await fs.stat(candidate).then((s) => s.isFile()).catch(() => false);
    if (ok) return candidate;
  }
  return null;
}

function run(cmd, args, opts = {}) {
  console.log(`> ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { stdio: 'inherit', cwd: ROOT, ...opts });
}

async function main() {
  const pkg = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8'));
  await fs.mkdir(BUILD_DIR, { recursive: true });
  await fs.mkdir(DIST_DIR, { recursive: true });

  // 1. Read GUI static assets and embed them directly BEFORE loading bin/vmp.js
  //    (Use CommonJS require() so statements are NOT hoisted above globalThis initialization!)
  const [html, css, js, logoPng, faviconIco] = await Promise.all([
    fs.readFile(path.join(PUBLIC_DIR, 'index.html'), 'utf8'),
    fs.readFile(path.join(PUBLIC_DIR, 'styles.css'), 'utf8'),
    fs.readFile(path.join(PUBLIC_DIR, 'app.js'), 'utf8'),
    fs.readFile(path.join(PUBLIC_DIR, 'logo.png')),
    fs.readFile(path.join(PUBLIC_DIR, 'favicon.ico')),
  ]);

  const entrySource = `
globalThis.__VMP_IS_SEA__ = true;
globalThis.__VMP_EMBEDDED_ASSETS__ = {
  '/index.html': ${JSON.stringify(html)},
  '/styles.css': ${JSON.stringify(css)},
  '/app.js': ${JSON.stringify(js)},
  '/logo.png': Buffer.from(${JSON.stringify(logoPng.toString('base64'))}, 'base64'),
  '/favicon.ico': Buffer.from(${JSON.stringify(faviconIco.toString('base64'))}, 'base64'),
};
require('../bin/vmp.js');
`;
  const entryPath = path.join(BUILD_DIR, 'sea-entry.cjs');
  await fs.writeFile(entryPath, entrySource, 'utf8');

  // 2. Bundle into a single CommonJS file using esbuild
  const bundlePath = path.join(BUILD_DIR, 'vmp-bundle.cjs');
  const esbuildBin = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild');
  run(esbuildBin, [
    entryPath,
    '--bundle',
    '--platform=node',
    '--format=cjs',
    '--target=node22',
    `--outfile=${bundlePath}`,
  ], { shell: process.platform === 'win32' });

  // 3. Generate Node.js Single Executable Application (SEA) preparation blob
  const blobPath = path.join(BUILD_DIR, 'sea-prep.blob');
  const seaConfigPath = path.join(BUILD_DIR, 'sea-config.json');
  await fs.writeFile(seaConfigPath, JSON.stringify({
    main: bundlePath,
    output: blobPath,
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: true,
  }, null, 2), 'utf8');

  run(process.execPath, ['--experimental-sea-config', seaConfigPath]);

  // 4. Copy node.exe -> dist/VortexModPackager.exe
  const exePath = path.join(DIST_DIR, 'VortexModPackager.exe');
  await fs.copyFile(process.execPath, exePath);

  // 5. Remove Authenticode signature on Windows and embed app icon + PE version metadata
  if (process.platform === 'win32') {
    const signtool = await findSigntool();
    if (signtool) {
      run(signtool, ['remove', '/s', exePath]);
    } else {
      console.warn('Warning: signtool.exe not found; continuing without signature removal.');
    }

    const icoPath = path.join(ROOT, 'assets', 'logo.ico');
    const hasIco = await fs.stat(icoPath).then((s) => s.isFile()).catch(() => false);
    console.log(`> rcedit ${exePath} (icon + version metadata)`);
    await rcedit(exePath, {
      icon: hasIco ? icoPath : undefined,
      'file-version': pkg.version,
      'product-version': pkg.version,
      'version-string': {
        ProductName: 'Vortex Mod Packager',
        FileDescription: 'Vortex Mod Packager (vmp) - Desktop GUI & CLI',
        OriginalFilename: 'VortexModPackager.exe',
        InternalName: 'VortexModPackager',
        CompanyName: 'Vortex Mod Packager',
      },
    });
  }

  // 6. Inject SEA blob into the executable via postject
  const postjectBin = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'postject.cmd' : 'postject');
  run(postjectBin, [
    exePath,
    'NODE_SEA_BLOB',
    blobPath,
    '--sentinel-fuse',
    'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
  ], { shell: process.platform === 'win32' });

  const exeStat = await fs.stat(exePath);
  console.log(`\nBuilt standalone executable: ${exePath} (${(exeStat.size / (1024 * 1024)).toFixed(2)} MB)`);

  // 7. Create a clean Nexus-ready release .zip containing VortexModPackager.exe + README.md
  const zipPath = path.join(DIST_DIR, `VortexModPackager-v${pkg.version}-win64.zip`);
  const zip = new ZipBuilder();
  await zip.addFile('VortexModPackager/VortexModPackager.exe', exePath);
  await zip.addFile('VortexModPackager/README.md', path.join(ROOT, 'README.md'));
  const zipRes = await zip.writeToFile(zipPath);
  console.log(`Built release ZIP:           ${zipRes.path} (${(zipRes.size / (1024 * 1024)).toFixed(2)} MB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
