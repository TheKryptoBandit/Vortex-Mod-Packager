import fs from 'node:fs/promises';
import path from 'node:path';
import { readZipEntries } from './zip.js';

export const JUNK_FILENAMES = new Set([
  '.ds_store',
  'thumbs.db',
  'desktop.ini',
  'ehthumbs.db',
  '.spotlight-v100',
  '.trashes',
]);

export const JUNK_DIRNAMES = new Set([
  '__macosx',
  '.git',
  '.svn',
  '.hg',
  '.vscode',
  '.idea',
  'node_modules',
]);

export const JUNK_EXTENSIONS = new Set(['.bak', '.tmp', '.orig', '.swp', '.swo']);

/**
 * Known proprietary / original game & middleware DLLs that must NEVER be
 * redistributed on Nexus Mods without explicit rights-holder permission.
 */
export const PROTECTED_BINARIES = [
  { pattern: /^bink2?w(32|64)_?\.dll$/i, vendor: 'RAD Game Tools / Epic Games Tools', note: 'Original Bink Video library (or renamed proxy backup like bink2w64_.dll). Note: custom open-source proxy DLLs named bink2w64.dll are only flagged if they contain RAD Game Tools version info.' },
  { pattern: /^steam_api(64)?\.dll$/i, vendor: 'Valve Corporation', note: 'Steamworks runtime binary' },
  { pattern: /^eossdk-win(32|64)-shipping\.dll$/i, vendor: 'Epic Games', note: 'Epic Online Services SDK binary' },
  { pattern: /^oo2core_\d+_win(32|64)\.dll$/i, vendor: 'RAD Game Tools (Oodle)', note: 'Proprietary Oodle compression library' },
  { pattern: /^amd_ags_x(64|86)\.dll$/i, vendor: 'AMD', note: 'AMD GPU Services library' },
  { pattern: /^anselsdk(32|64)\.dll$/i, vendor: 'NVIDIA', note: 'NVIDIA Ansel SDK library' },
  { pattern: /^nvngx_dlss\.dll$/i, vendor: 'NVIDIA', note: 'NVIDIA DLSS runtime binary' },
  { pattern: /^physx.*\.dll$/i, vendor: 'NVIDIA', note: 'NVIDIA PhysX engine binary' },
  { pattern: /^fmod(studio)?(64)?\.dll$/i, vendor: 'Firelight Technologies', note: 'FMOD audio engine binary' },
  { pattern: /^wwise.*\.dll$/i, vendor: 'Audiokinetic', note: 'Wwise audio engine binary' },
  { pattern: /^galaxy(64)?\.dll$/i, vendor: 'GOG.com', note: 'GOG Galaxy SDK binary' },
];

export const PROTECTED_VENDORS = [
  'RAD Game Tools',
  'Valve Corporation',
  'Warner Bros',
  'Monolith Productions',
  'Bethesda Softworks',
  'ZeniMax',
  'CD PROJEKT',
  'Larian Studios',
  'NVIDIA Corporation',
  'Advanced Micro Devices',
  'Epic Games',
  'Electronic Arts',
  'Ubisoft',
  'Capcom',
  'FromSoftware',
  'Rockstar Games',
  'Sony Interactive',
  'Microsoft Corporation',
];

/**
 * Extracts UTF-16LE VS_VERSION_INFO fields (CompanyName, ProductName, FileDescription, OriginalFilename)
 * directly from a Windows PE (.dll / .exe) buffer with zero external dependencies.
 */
export function inspectPeMetadata(buf) {
  if (!buf || buf.length < 64) return null;
  if (buf[0] !== 0x4d || buf[1] !== 0x5a) return null; // Not 'MZ'

  // Decode UTF-16LE string table region (cap scan to last 2MB where .rsrc typically lives, or whole file if <= 4MB)
  const scanSlice = buf.length > 4 * 1024 * 1024
    ? buf.subarray(buf.length - 2 * 1024 * 1024)
    : buf;
  const utf16 = scanSlice.toString('utf16le');

  const extractField = (key) => {
    const idx = utf16.indexOf(key + '\0');
    if (idx === -1) return null;
    let pos = idx + key.length + 1;
    // Skip null padding between key and value (DWORD aligned in VS_VERSION_INFO)
    while (pos < utf16.length && utf16.charCodeAt(pos) === 0 && pos - (idx + key.length) < 8) {
      pos++;
    }
    let end = pos;
    while (end < utf16.length && utf16.charCodeAt(end) !== 0 && end - pos < 160) {
      end++;
    }
    const val = utf16.slice(pos, end).replace(/[\x00-\x1f]/g, '').trim();
    return val.length >= 2 ? val : null;
  };

  const companyName = extractField('CompanyName');
  const productName = extractField('ProductName');
  const fileDescription = extractField('FileDescription');
  const originalFilename = extractField('OriginalFilename');
  const legalCopyright = extractField('LegalCopyright');

  if (!companyName && !productName && !fileDescription && !originalFilename && !legalCopyright) {
    return { isPe: true };
  }

  return {
    isPe: true,
    companyName,
    productName,
    fileDescription,
    originalFilename,
    legalCopyright,
  };
}

/**
 * Detects whether a .ini file is a ReShade preset.
 */
export function isReshadePresetContent(text) {
  if (!text) return false;
  return /(^|\r?\n)\s*(Techniques|TechniqueSorting|PreprocessorDefinitions)\s*=/i.test(text);
}

/**
 * Checks if a file is considered OS/editor junk that should be excluded from releases.
 */
export function isJunkPath(relPosixPath) {
  const parts = relPosixPath.split('/').filter(Boolean);
  for (let i = 0; i < parts.length - 1; i++) {
    if (JUNK_DIRNAMES.has(parts[i].toLowerCase())) return true;
  }
  const base = (parts[parts.length - 1] || '').toLowerCase();
  if (JUNK_FILENAMES.has(base)) return true;
  const ext = path.posix.extname(base);
  if (JUNK_EXTENSIONS.has(ext)) return true;
  return false;
}

/**
 * Evaluates whether a scanned binary looks like a copyrighted original game/vendor file.
 */
export function evaluateBinaryProtection(filename, peMeta) {
  const base = path.posix.basename(filename);
  const company = peMeta?.companyName || '';
  const product = peMeta?.productName || '';
  const copyright = peMeta?.legalCopyright || '';
  const combinedMeta = `${company} ${product} ${copyright}`;

  const matchedVendor = PROTECTED_VENDORS.find((v) =>
    combinedMeta.toLowerCase().includes(v.toLowerCase())
  );

  // Special case: renamed vanilla backup like bink2w64_.dll is ALWAYS a copyrighted game binary
  if (/^bink2?w(32|64)_\.dll$/i.test(base)) {
    return {
      isProtected: true,
      severity: 'error',
      vendor: matchedVendor || 'RAD Game Tools / Game Publisher',
      reason: `${base} is a renamed copy of the game's original Bink Video DLL. Redistributing original game files violates Nexus Mods ToS.`,
    };
  }

  // If PE version metadata matches a known commercial vendor
  if (matchedVendor) {
    return {
      isProtected: true,
      severity: 'error',
      vendor: matchedVendor,
      reason: `Binary "${base}" contains proprietary PE metadata (${[company, product].filter(Boolean).join(' — ')}). Redistributing commercial/game binaries violates Nexus Mods ToS.`,
    };
  }

  // Known protected runtime filenames (except bink2w64.dll which might be a custom open-source proxy DLL if no RAD metadata)
  for (const rule of PROTECTED_BINARIES) {
    if (rule.pattern.test(base)) {
      if (/^bink2?w(32|64)\.dll$/i.test(base)) {
        return {
          isProtected: false,
          severity: 'warning',
          vendor: 'Custom Proxy DLL',
          reason: `"${base}" is a proxy DLL (no RAD Game Tools metadata detected). Ensure you have the author's permission/license to redistribute it.`,
        };
      }
      return {
        isProtected: true,
        severity: 'error',
        vendor: rule.vendor,
        reason: `"${base}" matches protected runtime library (${rule.vendor} — ${rule.note}).`,
      };
    }
  }

  return { isProtected: false };
}

/**
 * Recursively scans a source directory (or an existing .zip file) into a normalized descriptor.
 */
export async function scanSource(sourcePath) {
  const stat = await fs.stat(sourcePath);

  if (stat.isFile() && sourcePath.toLowerCase().endsWith('.zip')) {
    return scanZipSource(sourcePath);
  }
  if (!stat.isDirectory()) {
    throw new Error(`Source path must be a directory or .zip archive: ${sourcePath}`);
  }

  const rootResolved = path.resolve(sourcePath);
  const files = [];
  const directories = [];
  const emptyDirectories = [];

  async function walk(dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    let hasNonJunkChild = false;

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const relPosix = path.relative(rootResolved, fullPath).replace(/\\/g, '/');

      if (entry.isDirectory()) {
        if (JUNK_DIRNAMES.has(entry.name.toLowerCase())) {
          files.push({
            relPath: relPosix + '/',
            diskPath: fullPath,
            size: 0,
            isDir: true,
            isJunk: true,
          });
          continue;
        }
        directories.push(relPosix);
        const childHadFiles = await walk(fullPath);
        if (!childHadFiles) {
          emptyDirectories.push(relPosix);
        } else {
          hasNonJunkChild = true;
        }
      } else if (entry.isFile()) {
        const fstat = await fs.stat(fullPath);
        const junk = isJunkPath(relPosix);
        if (!junk) hasNonJunkChild = true;

        const ext = path.posix.extname(entry.name).toLowerCase();
        const item = {
          relPath: relPosix,
          name: entry.name,
          ext,
          diskPath: fullPath,
          size: fstat.size,
          mtime: fstat.mtime,
          isDir: false,
          isJunk: junk,
          isReshadePreset: false,
          peMeta: null,
          protection: null,
        };

        if (!junk && ext === '.ini' && fstat.size <= 512 * 1024) {
          const text = await fs.readFile(fullPath, 'utf8').catch(() => '');
          item.isReshadePreset = isReshadePresetContent(text);
        }

        if (!junk && (ext === '.dll' || ext === '.exe')) {
          const buf = await fs.readFile(fullPath).catch(() => null);
          item.peMeta = inspectPeMetadata(buf);
          item.protection = evaluateBinaryProtection(relPosix, item.peMeta);
        }

        files.push(item);
      }
    }

    return hasNonJunkChild;
  }

  await walk(rootResolved);

  const nonJunkFiles = files.filter((f) => !f.isDir && !f.isJunk);
  const junkFiles = files.filter((f) => f.isJunk);
  const hasFomod = nonJunkFiles.some(
    (f) => f.name.toLowerCase() === 'moduleconfig.xml' && path.posix.basename(path.posix.dirname(f.relPath)).toLowerCase() === 'fomod'
  );

  return {
    sourcePath: rootResolved,
    sourceKind: 'directory',
    rootName: path.basename(rootResolved),
    files: nonJunkFiles,
    junkFiles,
    directories,
    emptyDirectories,
    hasFomod,
    totalSize: nonJunkFiles.reduce((acc, f) => acc + f.size, 0),
  };
}

async function scanZipSource(zipPath) {
  const entries = await readZipEntries(zipPath);
  const files = [];
  const directories = [];
  const dirChildCounts = new Map();

  for (const e of entries) {
    const clean = e.name.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean) continue;

    if (e.isDir) {
      const d = clean.replace(/\/+$/, '');
      directories.push(d);
      if (!dirChildCounts.has(d)) dirChildCounts.set(d, 0);
      continue;
    }

    const junk = isJunkPath(clean);
    const parent = path.posix.dirname(clean);
    if (parent && parent !== '.') {
      const parts = parent.split('/');
      let acc = '';
      for (const p of parts) {
        acc = acc ? `${acc}/${p}` : p;
        dirChildCounts.set(acc, (dirChildCounts.get(acc) || 0) + (junk ? 0 : 1));
      }
    }

    const name = path.posix.basename(clean);
    const ext = path.posix.extname(name).toLowerCase();
    const item = {
      relPath: clean,
      name,
      ext,
      diskPath: null,
      zipEntry: e,
      size: e.uncompressedSize,
      isDir: false,
      isJunk: junk,
      isReshadePreset: false,
      peMeta: null,
      protection: null,
    };

    if (!junk && ext === '.ini' && e.uncompressedSize <= 512 * 1024) {
      try {
        const text = e.readData().toString('utf8');
        item.isReshadePreset = isReshadePresetContent(text);
      } catch { /* ignore */ }
    }

    if (!junk && (ext === '.dll' || ext === '.exe')) {
      try {
        const buf = e.readData();
        item.peMeta = inspectPeMetadata(buf);
        item.protection = evaluateBinaryProtection(clean, item.peMeta);
      } catch { /* ignore */ }
    }

    files.push(item);
  }

  const emptyDirectories = directories.filter((d) => (dirChildCounts.get(d) || 0) === 0);
  const nonJunkFiles = files.filter((f) => !f.isJunk);
  const junkFiles = files.filter((f) => f.isJunk);
  const hasFomod = nonJunkFiles.some(
    (f) => f.name.toLowerCase() === 'moduleconfig.xml' && path.posix.basename(path.posix.dirname(f.relPath)).toLowerCase() === 'fomod'
  );

  return {
    sourcePath: path.resolve(zipPath),
    sourceKind: 'zip',
    rootName: path.basename(zipPath, path.extname(zipPath)),
    files: nonJunkFiles,
    junkFiles,
    directories,
    emptyDirectories,
    hasFomod,
    totalSize: nonJunkFiles.reduce((acc, f) => acc + f.size, 0),
  };
}
