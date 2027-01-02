/**
 * MetaScrub Pro — Pure-JS Spec-Compliant Stored ZIP Builder
 * Zero dependencies, UTF-8 filename flag (bit 11), IEEE 802.3 CRC-32.
 */

import { crc32 } from "./metadata-engine.js";

const UTF8_ENC = new TextEncoder();

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear()) - 1980;
  const dosDate = ((year & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f);
  const dosTime =
    ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() >> 1) & 0x1f);
  return { dosDate, dosTime };
}

function writeU16LE(view, offset, val) {
  view.setUint16(offset, val & 0xffff, true);
}

function writeU32LE(view, offset, val) {
  view.setUint32(offset, val >>> 0, true);
}

/**
 * Build a valid ZIP archive Uint8Array from entries: [{ name: string, data: Uint8Array | string }]
 */
export function buildZipArchive(entries, date = new Date()) {
  const { dosDate, dosTime } = dosDateTime(date);
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;

  for (const entry of entries) {
    const cleanName = String(entry.name || "file.bin").replace(/^\/+/, "");
    const nameBytes = UTF8_ENC.encode(cleanName);
    const dataBytes =
      entry.data instanceof Uint8Array
        ? entry.data
        : typeof entry.data === "string"
          ? UTF8_ENC.encode(entry.data)
          : new Uint8Array(entry.data);
    const crc = crc32(dataBytes);
    const size = dataBytes.length;

    // Local File Header (30 bytes + name)
    const lfh = new Uint8Array(30 + nameBytes.length);
    const lfhView = new DataView(lfh.buffer);
    writeU32LE(lfhView, 0, 0x04034b50); // signature
    writeU16LE(lfhView, 4, 20); // version needed
    writeU16LE(lfhView, 6, 0x0800); // UTF-8 flag
    writeU16LE(lfhView, 8, 0); // method: stored
    writeU16LE(lfhView, 10, dosTime);
    writeU16LE(lfhView, 12, dosDate);
    writeU32LE(lfhView, 14, crc);
    writeU32LE(lfhView, 18, size);
    writeU32LE(lfhView, 22, size);
    writeU16LE(lfhView, 26, nameBytes.length);
    writeU16LE(lfhView, 28, 0);
    lfh.set(nameBytes, 30);

    localParts.push(lfh, dataBytes);

    // Central Directory Header (46 bytes + name)
    const cdh = new Uint8Array(46 + nameBytes.length);
    const cdhView = new DataView(cdh.buffer);
    writeU32LE(cdhView, 0, 0x02014b50); // signature
    writeU16LE(cdhView, 4, 20); // version made by
    writeU16LE(cdhView, 6, 20); // version needed
    writeU16LE(cdhView, 8, 0x0800); // UTF-8 flag
    writeU16LE(cdhView, 10, 0); // method: stored
    writeU16LE(cdhView, 12, dosTime);
    writeU16LE(cdhView, 14, dosDate);
    writeU32LE(cdhView, 16, crc);
    writeU32LE(cdhView, 20, size);
    writeU32LE(cdhView, 24, size);
    writeU16LE(cdhView, 28, nameBytes.length);
    writeU16LE(cdhView, 30, 0);
    writeU16LE(cdhView, 32, 0);
    writeU16LE(cdhView, 34, 0);
    writeU16LE(cdhView, 36, 0);
    writeU32LE(cdhView, 38, 0);
    writeU32LE(cdhView, 42, localOffset);
    cdh.set(nameBytes, 46);

    centralParts.push(cdh);
    localOffset += lfh.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  writeU32LE(eocdView, 0, 0x06054b50);
  writeU16LE(eocdView, 4, 0);
  writeU16LE(eocdView, 6, 0);
  writeU16LE(eocdView, 8, entries.length);
  writeU16LE(eocdView, 10, entries.length);
  writeU32LE(eocdView, 12, centralSize);
  writeU32LE(eocdView, 16, localOffset);
  writeU16LE(eocdView, 20, 0);

  const totalSize = localOffset + centralSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const p of localParts) {
    out.set(p, pos);
    pos += p.length;
  }
  for (const p of centralParts) {
    out.set(p, pos);
    pos += p.length;
  }
  out.set(eocd, pos);
  return out;
}
