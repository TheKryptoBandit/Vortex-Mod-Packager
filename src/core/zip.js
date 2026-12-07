import zlib from 'node:zlib';
import fs from 'node:fs/promises';
import path from 'node:path';

// Standard IEEE 802.3 CRC-32 lookup table
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date = new Date()) {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  return { dosDate, dosTime };
}

function normalizeZipPath(entryPath, isDir = false) {
  let p = entryPath.replace(/\\/g, '/').replace(/^\/+/, '');
  p = p.replace(/\/+/g, '/');
  if (isDir && !p.endsWith('/')) p += '/';
  if (!isDir) p = p.replace(/\/+$/, '');
  return p;
}

/**
 * Pure-JS standard ZIP archive builder (no external dependencies).
 * Supports Deflate compression, explicit directory entries, UTF-8 filenames (EFS flag),
 * and clean forward-slash paths compatible with Vortex, 7-Zip, Windows Explorer, and macOS/Linux.
 */
export class ZipBuilder {
  constructor() {
    this.entries = new Map(); // normalizedPath -> { name, data, isDir, mtime }
  }

  addDirectory(dirPath, mtime = new Date()) {
    const norm = normalizeZipPath(dirPath, true);
    if (!norm || norm === '/') return;
    // Also ensure parent directories exist explicitly
    const parts = norm.slice(0, -1).split('/');
    let acc = '';
    for (const part of parts) {
      acc += part + '/';
      if (!this.entries.has(acc)) {
        this.entries.set(acc, { name: acc, data: Buffer.alloc(0), isDir: true, mtime });
      }
    }
  }

  addBuffer(entryPath, buffer, mtime = new Date()) {
    const norm = normalizeZipPath(entryPath, false);
    if (!norm) throw new Error('ZIP entry path cannot be empty');
    const lastSlash = norm.lastIndexOf('/');
    if (lastSlash > 0) {
      this.addDirectory(norm.slice(0, lastSlash), mtime);
    }
    const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    this.entries.set(norm, { name: norm, data: buf, isDir: false, mtime });
  }

  async addFile(entryPath, diskPath) {
    const [data, stat] = await Promise.all([fs.readFile(diskPath), fs.stat(diskPath)]);
    this.addBuffer(entryPath, data, stat.mtime);
  }

  toBuffer() {
    const localChunks = [];
    const centralChunks = [];
    let offset = 0;

    // Sort: directories first, then alphabetical for deterministic reproducible builds
    const sorted = Array.from(this.entries.values()).sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    for (const entry of sorted) {
      const nameBuf = Buffer.from(entry.name, 'utf8');
      const { dosDate, dosTime } = toDosDateTime(entry.mtime);
      const rawData = entry.data;
      const checksum = crc32(rawData);

      let method = 0; // STORE
      let compressed = rawData;
      if (!entry.isDir && rawData.length > 0) {
        const deflated = zlib.deflateRawSync(rawData, { level: 6 });
        if (deflated.length < rawData.length) {
          method = 8; // DEFLATE
          compressed = deflated;
        }
      }

      const flags = 0x0800; // UTF-8 filename encoding
      const externalAttrs = entry.isDir ? (0x10 | (0o040755 << 16)) : (0o100644 << 16);

      // Local File Header (30 bytes + name)
      const localHeader = Buffer.alloc(30);
      localHeader.writeUInt32LE(0x04034b50, 0); // signature
      localHeader.writeUInt16LE(20, 4);         // version needed (2.0)
      localHeader.writeUInt16LE(flags, 6);
      localHeader.writeUInt16LE(method, 8);
      localHeader.writeUInt16LE(dosTime, 10);
      localHeader.writeUInt16LE(dosDate, 12);
      localHeader.writeUInt32LE(checksum, 14);
      localHeader.writeUInt32LE(compressed.length, 18);
      localHeader.writeUInt32LE(rawData.length, 22);
      localHeader.writeUInt16LE(nameBuf.length, 26);
      localHeader.writeUInt16LE(0, 28);         // extra length

      localChunks.push(localHeader, nameBuf, compressed);

      // Central Directory Header (46 bytes + name)
      const centralHeader = Buffer.alloc(46);
      centralHeader.writeUInt32LE(0x02014b50, 0);
      centralHeader.writeUInt16LE((3 << 8) | 20, 4); // version made by (Unix, 2.0)
      centralHeader.writeUInt16LE(20, 6);            // version needed
      centralHeader.writeUInt16LE(flags, 8);
      centralHeader.writeUInt16LE(method, 10);
      centralHeader.writeUInt16LE(dosTime, 12);
      centralHeader.writeUInt16LE(dosDate, 14);
      centralHeader.writeUInt32LE(checksum, 16);
      centralHeader.writeUInt32LE(compressed.length, 20);
      centralHeader.writeUInt32LE(rawData.length, 24);
      centralHeader.writeUInt16LE(nameBuf.length, 28);
      centralHeader.writeUInt16LE(0, 30);            // extra length
      centralHeader.writeUInt16LE(0, 32);            // comment length
      centralHeader.writeUInt16LE(0, 34);            // disk number start
      centralHeader.writeUInt16LE(0, 36);            // internal attrs
      centralHeader.writeUInt32LE(externalAttrs >>> 0, 38);
      centralHeader.writeUInt32LE(offset, 42);

      centralChunks.push(centralHeader, nameBuf);
      offset += localHeader.length + nameBuf.length + compressed.length;
    }

    const centralBuf = Buffer.concat(centralChunks);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(sorted.length, 8);
    eocd.writeUInt16LE(sorted.length, 10);
    eocd.writeUInt32LE(centralBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localChunks, centralBuf, eocd]);
  }

  async writeToFile(outPath) {
    await fs.mkdir(path.dirname(outPath), { recursive: true });
    const buf = this.toBuffer();
    await fs.writeFile(outPath, buf);
    return { path: outPath, size: buf.length, entryCount: this.entries.size };
  }
}

/**
 * Pure-JS ZIP reader to inspect/validate existing .zip archives without external tools.
 */
export async function readZipEntries(zipPath) {
  const buf = await fs.readFile(zipPath);
  return parseZipBuffer(buf);
}

export function parseZipBuffer(buf) {
  // Locate End of Central Directory (EOCD) signature 0x06054b50
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP file: End of Central Directory not found');
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const entries = [];
  let pos = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error('Invalid ZIP Central Directory header');
    }
    const method = buf.readUInt16LE(pos + 10);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const uncompressedSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    const isDir = name.endsWith('/');

    entries.push({
      name,
      isDir,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      readData: () => {
        if (isDir) return Buffer.alloc(0);
        const lhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
        const lhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
        const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
        const slice = buf.subarray(dataStart, dataStart + compressedSize);
        if (method === 0) return Buffer.from(slice);
        if (method === 8) return zlib.inflateRawSync(slice);
        throw new Error(`Unsupported ZIP compression method: ${method}`);
      },
    });

    pos += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}
