/**
 * MetaScrub Pro — Pure-JS Binary Metadata Inspector & Lossless Scrubber
 * Supports JPEG (EXIF/GPS/XMP/IPTC/ICC/COM), PNG (tEXt/zTXt/iTXt/eXIf/tIME/CRC32),
 * and WebP (RIFF VP8X/EXIF/XMP/ICCP).
 *
 * 100% offline, zero external dependencies, byte-level lossless stripping.
 */

import { sha256Hex } from "./conversion.js";

const ASCII = new TextDecoder("latin1");
const UTF8 = new TextDecoder("utf-8", { fatal: false });

// --- CRC32 for PNG chunk verification ---
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes, start = 0, end = bytes.length) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function readU16(bytes, offset, littleEndian) {
  if (offset + 2 > bytes.length) return 0;
  return littleEndian
    ? bytes[offset] | (bytes[offset + 1] << 8)
    : (bytes[offset] << 8) | bytes[offset + 1];
}

function readU32(bytes, offset, littleEndian) {
  if (offset + 4 > bytes.length) return 0;
  return littleEndian
    ? (bytes[offset] |
        (bytes[offset + 1] << 8) |
        (bytes[offset + 2] << 16) |
        (bytes[offset + 3] << 24)) >>> 0
    : ((bytes[offset] << 24) |
        (bytes[offset + 1] << 16) |
        (bytes[offset + 2] << 8) |
        bytes[offset + 3]) >>> 0;
}

function writeU32LE(bytes, offset, value) {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
  bytes[offset + 2] = (value >>> 16) & 0xff;
  bytes[offset + 3] = (value >>> 24) & 0xff;
}

function readAscii(bytes, start, length) {
  const slice = bytes.subarray(start, Math.min(bytes.length, start + length));
  return ASCII.decode(slice).replace(/\0+$/g, "").trim();
}

function readFourCC(bytes, start) {
  return ASCII.decode(bytes.subarray(start, Math.min(bytes.length, start + 4)));
}

export function detectImageFormat(bytes) {
  if (!bytes || bytes.length < 12) return "UNKNOWN";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "JPEG";
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "PNG";
  }
  if (
    readAscii(bytes, 0, 4) === "RIFF" &&
    readAscii(bytes, 8, 4) === "WEBP"
  ) {
    return "WEBP";
  }
  return "UNKNOWN";
}

// --- EXIF TIFF Parser (used by JPEG APP1, PNG eXIf, WebP EXIF) ---
const TIFF_TAGS = {
  0x010f: "Make",
  0x0110: "Model",
  0x0112: "Orientation",
  0x0131: "Software",
  0x0132: "DateTime",
  0x013b: "Artist",
  0x8298: "Copyright",
  0x8769: "ExifIFDPointer",
  0x8825: "GPSInfoIFDPointer",
};

const EXIF_SUBTAGS = {
  0x9003: "DateTimeOriginal",
  0x9004: "DateTimeDigitized",
  0x9286: "UserComment",
  0xa431: "BodySerialNumber",
  0xa434: "LensModel",
  0x8827: "ISO",
};

const TYPE_SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

function readTagValue(tiff, type, count, valueFieldOffset, le) {
  const unitSize = TYPE_SIZES[type] || 1;
  const totalBytes = unitSize * count;
  const dataOffset =
    totalBytes <= 4 ? valueFieldOffset : readU32(tiff, valueFieldOffset, le);
  if (dataOffset + totalBytes > tiff.length) return null;

  if (type === 2) {
    return readAscii(tiff, dataOffset, count);
  }
  if (type === 3) {
    return readU16(tiff, dataOffset, le);
  }
  if (type === 4) {
    return readU32(tiff, dataOffset, le);
  }
  if (type === 5) {
    const out = [];
    for (let i = 0; i < count; i++) {
      const num = readU32(tiff, dataOffset + i * 8, le);
      const den = readU32(tiff, dataOffset + i * 8 + 4, le);
      out.push(den === 0 ? 0 : num / den);
    }
    return count === 1 ? out[0] : out;
  }
  return null;
}

function parseIfd(tiff, ifdOffset, le, tagMap) {
  const result = {};
  if (!ifdOffset || ifdOffset + 2 > tiff.length) return result;
  const count = readU16(tiff, ifdOffset, le);
  for (let i = 0; i < count; i++) {
    const entryOffset = ifdOffset + 2 + i * 12;
    if (entryOffset + 12 > tiff.length) break;
    const tag = readU16(tiff, entryOffset, le);
    const type = readU16(tiff, entryOffset + 2, le);
    const valCount = readU32(tiff, entryOffset + 4, le);
    const name = tagMap[tag];
    if (!name) continue;
    const val = readTagValue(tiff, type, valCount, entryOffset + 8, le);
    if (val !== null && val !== "") {
      result[name] = val;
    }
  }
  return result;
}

export function parseExifTiff(tiffBytes) {
  const out = { tags: {}, gps: null };
  if (!tiffBytes || tiffBytes.length < 16) return out;
  const byteOrder = readAscii(tiffBytes, 0, 2);
  if (byteOrder !== "II" && byteOrder !== "MM") return out;
  const le = byteOrder === "II";
  if (readU16(tiffBytes, 2, le) !== 42) return out;

  const ifd0Offset = readU32(tiffBytes, 4, le);
  const ifd0 = parseIfd(tiffBytes, ifd0Offset, le, TIFF_TAGS);
  Object.assign(out.tags, ifd0);

  if (typeof ifd0.ExifIFDPointer === "number") {
    const exifSub = parseIfd(tiffBytes, ifd0.ExifIFDPointer, le, EXIF_SUBTAGS);
    Object.assign(out.tags, exifSub);
  }

  if (typeof ifd0.GPSInfoIFDPointer === "number") {
    const gpsTags = parseIfd(tiffBytes, ifd0.GPSInfoIFDPointer, le, {
      0x0001: "GPSLatitudeRef",
      0x0002: "GPSLatitude",
      0x0003: "GPSLongitudeRef",
      0x0004: "GPSLongitude",
      0x0006: "GPSAltitude",
    });
    if (Array.isArray(gpsTags.GPSLatitude) && Array.isArray(gpsTags.GPSLongitude)) {
      const toDeg = (dms, ref) => {
        const deg = (dms[0] || 0) + (dms[1] || 0) / 60 + (dms[2] || 0) / 3600;
        return ref === "S" || ref === "W" ? -deg : deg;
      };
      const lat = Number(toDeg(gpsTags.GPSLatitude, gpsTags.GPSLatitudeRef).toFixed(6));
      const lon = Number(toDeg(gpsTags.GPSLongitude, gpsTags.GPSLongitudeRef).toFixed(6));
      out.gps = {
        lat,
        lon,
        altitude: typeof gpsTags.GPSAltitude === "number" ? Number(gpsTags.GPSAltitude.toFixed(1)) : null,
      };
    }
  }

  delete out.tags.ExifIFDPointer;
  delete out.tags.GPSInfoIFDPointer;
  return out;
}

// --- JPEG Inspector & Lossless Scrubber ---
function inspectJpeg(bytes) {
  const findings = [];
  let width = 0;
  let height = 0;
  let gps = null;
  let camera = "";
  let dateTaken = "";
  let software = "";
  let removableBytes = 0;

  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) break;
    const marker = bytes[offset++];

    if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS (image scan begins)
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;

    if (offset + 2 > bytes.length) break;
    const segLen = readU16(bytes, offset, false);
    if (segLen < 2 || offset + segLen > bytes.length) break;
    const payloadStart = offset + 2;
    const payloadLen = segLen - 2;
    const totalSegmentBytes = segLen + 2;

    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      height = readU16(bytes, payloadStart + 1, false);
      width = readU16(bytes, payloadStart + 3, false);
    } else if (marker === 0xe1) {
      // APP1: EXIF or XMP
      const header6 = readAscii(bytes, payloadStart, 6);
      if (header6 === "Exif") {
        removableBytes += totalSegmentBytes;
        const tiff = bytes.subarray(payloadStart + 6, payloadStart + payloadLen);
        const parsed = parseExifTiff(tiff);
        if (parsed.gps) {
          gps = parsed.gps;
          findings.push({
            category: "GPS",
            severity: "high",
            label: "GPS Coordinates",
            detail: `${parsed.gps.lat}, ${parsed.gps.lon}`,
            bytes: totalSegmentBytes,
          });
        }
        const make = parsed.tags.Make || "";
        const model = parsed.tags.Model || "";
        if (make || model) {
          camera = `${make} ${model}`.trim();
          findings.push({
            category: "DEVICE",
            severity: "medium",
            label: "Camera / Device",
            detail: camera,
            bytes: 0,
          });
        }
        if (parsed.tags.DateTimeOriginal || parsed.tags.DateTime) {
          dateTaken = String(parsed.tags.DateTimeOriginal || parsed.tags.DateTime);
          findings.push({
            category: "TIMESTAMP",
            severity: "medium",
            label: "Capture Timestamp",
            detail: dateTaken,
            bytes: 0,
          });
        }
        if (parsed.tags.Software) {
          software = String(parsed.tags.Software);
          findings.push({
            category: "SOFTWARE",
            severity: "low",
            label: "Editing Software",
            detail: software,
            bytes: 0,
          });
        }
        if (parsed.tags.Artist || parsed.tags.Copyright || parsed.tags.BodySerialNumber) {
          findings.push({
            category: "AUTHOR",
            severity: "high",
            label: "Author / Serial Metadata",
            detail: [parsed.tags.Artist, parsed.tags.Copyright, parsed.tags.BodySerialNumber]
              .filter(Boolean)
              .join(" · "),
            bytes: 0,
          });
        }
        if (findings.length === 0) {
          findings.push({
            category: "EXIF",
            severity: "medium",
            label: "APP1 EXIF Header",
            detail: `${totalSegmentBytes} bytes`,
            bytes: totalSegmentBytes,
          });
        }
      } else if (readAscii(bytes, payloadStart, 29).startsWith("http://ns.adobe.com/xap/1.0/")) {
        removableBytes += totalSegmentBytes;
        findings.push({
          category: "XMP",
          severity: "medium",
          label: "Adobe XMP Metadata Packet",
          detail: `${totalSegmentBytes} bytes`,
          bytes: totalSegmentBytes,
        });
      } else {
        removableBytes += totalSegmentBytes;
        findings.push({
          category: "APP1",
          severity: "low",
          label: "APP1 Extended Metadata",
          detail: `${totalSegmentBytes} bytes`,
          bytes: totalSegmentBytes,
        });
      }
    } else if (marker === 0xed) {
      removableBytes += totalSegmentBytes;
      findings.push({
        category: "IPTC",
        severity: "medium",
        label: "Photoshop / IPTC Metadata (APP13)",
        detail: `${totalSegmentBytes} bytes`,
        bytes: totalSegmentBytes,
      });
    } else if (marker === 0xfe) {
      removableBytes += totalSegmentBytes;
      const comment = UTF8.decode(bytes.subarray(payloadStart, payloadStart + Math.min(payloadLen, 80))).trim();
      findings.push({
        category: "COMMENT",
        severity: "medium",
        label: "JPEG Comment (COM)",
        detail: comment || `${totalSegmentBytes} bytes`,
        bytes: totalSegmentBytes,
      });
    } else if (marker === 0xe2) {
      findings.push({
        category: "ICC",
        severity: "info",
        label: "ICC Color Profile (APP2)",
        detail: `${totalSegmentBytes} bytes (preserved by default)`,
        bytes: totalSegmentBytes,
      });
    }

    offset += segLen;
  }

  return { format: "JPEG", width, height, findings, gps, camera, dateTaken, software, removableBytes };
}

export function stripJpegMetadata(bytes, options = {}) {
  const preserveIcc = options.preserveColorProfile !== false;
  if (detectImageFormat(bytes) !== "JPEG") {
    throw new Error("Input is not a valid JPEG binary");
  }

  const parts = [bytes.subarray(0, 2)]; // SOI
  const removedItems = [];
  let removedBytes = 0;

  let offset = 2;
  while (offset + 2 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      parts.push(bytes.subarray(offset));
      break;
    }
    const markerStart = offset;
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) break;
    const marker = bytes[offset++];

    if (marker === 0xda) {
      // SOS + compressed scan data through EOI — copy verbatim (100% lossless!)
      parts.push(bytes.subarray(markerStart));
      break;
    }
    if (marker === 0xd9) {
      parts.push(bytes.subarray(markerStart, offset));
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push(bytes.subarray(markerStart, offset));
      continue;
    }

    if (offset + 2 > bytes.length) {
      parts.push(bytes.subarray(markerStart));
      break;
    }
    const segLen = readU16(bytes, offset, false);
    const segEnd = offset + segLen;
    if (segLen < 2 || segEnd > bytes.length) {
      parts.push(bytes.subarray(markerStart));
      break;
    }

    const totalLen = segEnd - markerStart;
    const isRemovableApp =
      marker === 0xe1 ||
      marker === 0xed ||
      marker === 0xee ||
      marker === 0xfe ||
      (!preserveIcc && marker === 0xe2);

    if (isRemovableApp) {
      const label =
        marker === 0xe1
          ? "JPEG APP1 (EXIF/GPS/XMP)"
          : marker === 0xed
            ? "JPEG APP13 (IPTC/Photoshop)"
            : marker === 0xfe
              ? "JPEG COM (Comment)"
              : marker === 0xe2
                ? "JPEG APP2 (ICC Profile)"
                : `JPEG Marker 0x${marker.toString(16).toUpperCase()}`;
      removedItems.push(label);
      removedBytes += totalLen;
    } else {
      parts.push(bytes.subarray(markerStart, segEnd));
    }

    offset = segEnd;
  }

  const totalOut = parts.reduce((acc, p) => acc + p.length, 0);
  const cleanedBytes = new Uint8Array(totalOut);
  let pos = 0;
  for (const p of parts) {
    cleanedBytes.set(p, pos);
    pos += p.length;
  }
  return { cleanedBytes, removedItems, removedBytes };
}

// --- PNG Inspector & Lossless Scrubber ---
const PNG_PRIVACY_CHUNKS = new Set(["tEXt", "zTXt", "iTXt", "eXIf", "tIME"]);
const PNG_COLOR_CHUNKS = new Set(["iCCP", "sRGB", "gAMA", "cHRM"]);

function inspectPng(bytes) {
  const findings = [];
  let width = 0;
  let height = 0;
  let gps = null;
  let camera = "";
  let dateTaken = "";
  let software = "";
  let removableBytes = 0;

  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const len = readU32(bytes, offset, false);
    const type = readAscii(bytes, offset + 4, 4);
    const dataStart = offset + 8;
    const chunkTotal = 12 + len;
    if (offset + chunkTotal > bytes.length) break;

    if (type === "IHDR" && len >= 8) {
      width = readU32(bytes, dataStart, false);
      height = readU32(bytes, dataStart + 4, false);
    } else if (type === "tEXt" || type === "iTXt" || type === "zTXt") {
      removableBytes += chunkTotal;
      let nullIdx = dataStart;
      while (nullIdx < dataStart + len && bytes[nullIdx] !== 0) nullIdx++;
      const keyword = readAscii(bytes, dataStart, nullIdx - dataStart) || "Text";
      const valPreview =
        type === "tEXt"
          ? UTF8.decode(bytes.subarray(nullIdx + 1, Math.min(dataStart + len, nullIdx + 65))).trim()
          : `${len} bytes (${type})`;
      if (keyword.toLowerCase() === "software") software = valPreview;
      findings.push({
        category: "PNG_TEXT",
        severity: keyword.toLowerCase().includes("prompt") || keyword.toLowerCase().includes("author") ? "high" : "medium",
        label: `PNG ${type}: ${keyword}`,
        detail: valPreview || `${len} bytes`,
        bytes: chunkTotal,
      });
    } else if (type === "eXIf") {
      removableBytes += chunkTotal;
      const parsed = parseExifTiff(bytes.subarray(dataStart, dataStart + len));
      if (parsed.gps) {
        gps = parsed.gps;
        findings.push({
          category: "GPS",
          severity: "high",
          label: "PNG eXIf GPS Coordinates",
          detail: `${parsed.gps.lat}, ${parsed.gps.lon}`,
          bytes: chunkTotal,
        });
      } else {
        findings.push({
          category: "EXIF",
          severity: "medium",
          label: "PNG eXIf Chunk",
          detail: `${len} bytes`,
          bytes: chunkTotal,
        });
      }
      if (parsed.tags.Make || parsed.tags.Model) {
        camera = `${parsed.tags.Make || ""} ${parsed.tags.Model || ""}`.trim();
      }
      if (parsed.tags.DateTimeOriginal || parsed.tags.DateTime) {
        dateTaken = String(parsed.tags.DateTimeOriginal || parsed.tags.DateTime);
      }
    } else if (type === "tIME" && len === 7) {
      removableBytes += chunkTotal;
      const yr = readU16(bytes, dataStart, false);
      const mo = String(bytes[dataStart + 2]).padStart(2, "0");
      const dy = String(bytes[dataStart + 3]).padStart(2, "0");
      const hr = String(bytes[dataStart + 4]).padStart(2, "0");
      const mn = String(bytes[dataStart + 5]).padStart(2, "0");
      dateTaken = dateTaken || `${yr}-${mo}-${dy} ${hr}:${mn}`;
      findings.push({
        category: "TIMESTAMP",
        severity: "low",
        label: "PNG Last-Modified Time (tIME)",
        detail: `${yr}-${mo}-${dy} ${hr}:${mn} UTC`,
        bytes: chunkTotal,
      });
    }

    offset += chunkTotal;
    if (type === "IEND") break;
  }

  return { format: "PNG", width, height, findings, gps, camera, dateTaken, software, removableBytes };
}

export function stripPngMetadata(bytes, options = {}) {
  const preserveColorProfile = options.preserveColorProfile !== false;
  if (detectImageFormat(bytes) !== "PNG") {
    throw new Error("Input is not a valid PNG binary");
  }

  const parts = [bytes.subarray(0, 8)]; // PNG signature
  const removedItems = [];
  let removedBytes = 0;

  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const len = readU32(bytes, offset, false);
    const type = readAscii(bytes, offset + 4, 4);
    const chunkTotal = 12 + len;
    if (offset + chunkTotal > bytes.length) break;

    const drop =
      PNG_PRIVACY_CHUNKS.has(type) ||
      (!preserveColorProfile && PNG_COLOR_CHUNKS.has(type));

    if (drop) {
      removedItems.push(`PNG ${type} (${chunkTotal} B)`);
      removedBytes += chunkTotal;
    } else {
      parts.push(bytes.subarray(offset, offset + chunkTotal));
    }

    offset += chunkTotal;
    if (type === "IEND") break;
  }

  const totalOut = parts.reduce((acc, p) => acc + p.length, 0);
  const cleanedBytes = new Uint8Array(totalOut);
  let pos = 0;
  for (const p of parts) {
    cleanedBytes.set(p, pos);
    pos += p.length;
  }
  return { cleanedBytes, removedItems, removedBytes };
}

// --- WebP Inspector & Lossless Scrubber ---
function inspectWebp(bytes) {
  const findings = [];
  let width = 0;
  let height = 0;
  let gps = null;
  let camera = "";
  let dateTaken = "";
  let software = "";
  let removableBytes = 0;

  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const fourCC = readFourCC(bytes, offset);
    const chunkSize = readU32(bytes, offset + 4, true);
    const padded = chunkSize + (chunkSize % 2);
    const chunkTotal = 8 + padded;
    const dataStart = offset + 8;
    if (offset + 8 + chunkSize > bytes.length) break;

    if (fourCC === "VP8X" && chunkSize >= 10) {
      width = 1 + (bytes[dataStart + 4] | (bytes[dataStart + 5] << 8) | (bytes[dataStart + 6] << 16));
      height = 1 + (bytes[dataStart + 7] | (bytes[dataStart + 8] << 8) | (bytes[dataStart + 9] << 16));
    } else if (fourCC === "EXIF") {
      removableBytes += chunkTotal;
      const slice = bytes.subarray(dataStart, dataStart + chunkSize);
      const tiffStart = readAscii(slice, 0, 6) === "Exif" ? 6 : 0;
      const parsed = parseExifTiff(slice.subarray(tiffStart));
      if (parsed.gps) {
        gps = parsed.gps;
        findings.push({
          category: "GPS",
          severity: "high",
          label: "WebP EXIF GPS Coordinates",
          detail: `${parsed.gps.lat}, ${parsed.gps.lon}`,
          bytes: chunkTotal,
        });
      } else {
        findings.push({
          category: "EXIF",
          severity: "medium",
          label: "WebP EXIF Chunk",
          detail: `${chunkSize} bytes`,
          bytes: chunkTotal,
        });
      }
      if (parsed.tags.Make || parsed.tags.Model) {
        camera = `${parsed.tags.Make || ""} ${parsed.tags.Model || ""}`.trim();
      }
      if (parsed.tags.DateTimeOriginal || parsed.tags.DateTime) {
        dateTaken = String(parsed.tags.DateTimeOriginal || parsed.tags.DateTime);
      }
    } else if (fourCC === "XMP ") {
      removableBytes += chunkTotal;
      findings.push({
        category: "XMP",
        severity: "medium",
        label: "WebP XMP Metadata Chunk",
        detail: `${chunkSize} bytes`,
        bytes: chunkTotal,
      });
    }

    offset += chunkTotal;
  }

  return { format: "WEBP", width, height, findings, gps, camera, dateTaken, software, removableBytes };
}

export function stripWebpMetadata(bytes, options = {}) {
  const preserveColorProfile = options.preserveColorProfile !== false;
  if (detectImageFormat(bytes) !== "WEBP") {
    throw new Error("Input is not a valid WebP binary");
  }

  const keptChunks = [];
  const removedItems = [];
  let removedBytes = 0;

  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const fourCC = readFourCC(bytes, offset);
    const chunkSize = readU32(bytes, offset + 4, true);
    const padded = chunkSize + (chunkSize % 2);
    const chunkEnd = Math.min(bytes.length, offset + 8 + padded);
    const chunkBytes = bytes.slice(offset, chunkEnd);

    const drop =
      fourCC === "EXIF" ||
      fourCC === "XMP " ||
      (!preserveColorProfile && fourCC === "ICCP");

    if (drop) {
      removedItems.push(`WebP ${fourCC.trim()} (${chunkBytes.length} B)`);
      removedBytes += chunkBytes.length;
    } else {
      if (fourCC === "VP8X" && chunkBytes.length >= 12) {
        // Clear EXIF (bit 3 = 0x08), XMP (bit 2 = 0x04), and optionally ICCP (bit 5 = 0x20)
        chunkBytes[8] &= ~0x0c;
        if (!preserveColorProfile) chunkBytes[8] &= ~0x20;
      }
      keptChunks.push(chunkBytes);
    }

    offset = chunkEnd;
  }

  const payloadLen = 4 + keptChunks.reduce((acc, c) => acc + c.length, 0);
  const cleanedBytes = new Uint8Array(8 + payloadLen);
  cleanedBytes.set(bytes.subarray(0, 4), 0); // RIFF
  writeU32LE(cleanedBytes, 4, payloadLen);
  cleanedBytes.set(bytes.subarray(8, 12), 8); // WEBP
  let pos = 12;
  for (const c of keptChunks) {
    cleanedBytes.set(c, pos);
    pos += c.length;
  }
  return { cleanedBytes, removedItems, removedBytes };
}

// --- Unified Entry Points ---
export function inspectFileMetadata(inputBytes, fileName = "image") {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  const format = detectImageFormat(bytes);

  let parsed;
  if (format === "JPEG") parsed = inspectJpeg(bytes);
  else if (format === "PNG") parsed = inspectPng(bytes);
  else if (format === "WEBP") parsed = inspectWebp(bytes);
  else {
    parsed = {
      format: "UNKNOWN",
      width: 0,
      height: 0,
      findings: [],
      gps: null,
      camera: "",
      dateTaken: "",
      software: "",
      removableBytes: 0,
    };
  }

  const hasHigh = parsed.findings.some((f) => f.severity === "high");
  const hasMedium = parsed.findings.some((f) => f.severity === "medium");
  const riskLevel = hasHigh ? "HIGH" : hasMedium ? "MEDIUM" : parsed.findings.length > 0 ? "LOW" : "CLEAN";

  return {
    fileName,
    size: bytes.length,
    ...parsed,
    riskLevel,
  };
}

export async function scrubFileLossless(inputBytes, fileName = "image", options = {}) {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  const format = detectImageFormat(bytes);
  const sha256Before = await sha256Hex(bytes);

  let result;
  if (format === "JPEG") result = stripJpegMetadata(bytes, options);
  else if (format === "PNG") result = stripPngMetadata(bytes, options);
  else if (format === "WEBP") result = stripWebpMetadata(bytes, options);
  else throw new Error(`Unsupported binary format for lossless scrub: ${fileName}`);

  const sha256After = await sha256Hex(result.cleanedBytes);
  return {
    fileName,
    format,
    mode: "lossless-binary",
    beforeSize: bytes.length,
    afterSize: result.cleanedBytes.length,
    removedBytes: result.removedBytes,
    removedItems: result.removedItems,
    cleanedBytes: result.cleanedBytes,
    sha256Before,
    sha256After,
  };
}
