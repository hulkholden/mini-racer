const BUNDLE_MAGIC_0 = 0x4d; // 'M'
const BUNDLE_MAGIC_1 = 0x53; // 'S'
const BUNDLE_MAGIC_2 = 0x46; // 'F'
const BUNDLE_MAGIC_3 = 0x58; // 'X'
const BUNDLE_PREFIX_BYTES = 8; // 4-byte magic + 4-byte uint32 LE JSON header length

const ID3V2_HEADER_BYTES = 10;
const ID3V2_FOOTER_FLAG = 0x10;
const ID3V1_FOOTER_BYTES = 128;

export interface SfxBundleInput {
  readonly file: string;
  readonly bytes: Uint8Array;
}

interface SfxBundleIndexEntry {
  file: string;
  offset: number;
  length: number;
}

interface SfxBundleHeader {
  entries: SfxBundleIndexEntry[];
}

/**
 * Losslessly strips leading ID3v2 metadata tags (including ElevenLabs' ~17.6 KB
 * C2PA manifest header) and optional trailing ID3v1 tags from an MP3 buffer
 * without touching or re-encoding the MPEG audio frames.
 */
export function stripId3Tags(bytes: Uint8Array): Uint8Array {
  let start = 0;
  let end = bytes.byteLength;

  // Strip one or more leading ID3v2 tags: "ID3" + ver(2) + flags(1) + synchsafe size(4).
  while (end - start >= ID3V2_HEADER_BYTES) {
    if (
      bytes[start] !== 0x49 || // 'I'
      bytes[start + 1] !== 0x44 || // 'D'
      bytes[start + 2] !== 0x33 // '3'
    ) {
      break;
    }
    const verMajor = bytes[start + 3]!;
    const verRev = bytes[start + 4]!;
    const flags = bytes[start + 5]!;
    const s0 = bytes[start + 6]!;
    const s1 = bytes[start + 7]!;
    const s2 = bytes[start + 8]!;
    const s3 = bytes[start + 9]!;
    if (verMajor === 0xff || verRev === 0xff || (s0 | s1 | s2 | s3) >= 0x80) {
      break;
    }
    const tagSize = (s0 << 21) | (s1 << 14) | (s2 << 7) | s3;
    const footerBytes = (flags & ID3V2_FOOTER_FLAG) !== 0 ? ID3V2_HEADER_BYTES : 0;
    const nextStart = start + ID3V2_HEADER_BYTES + tagSize + footerBytes;
    if (nextStart >= end) {
      break;
    }
    start = nextStart;
  }

  // Strip optional trailing 128-byte ID3v1 tag starting with "TAG".
  if (
    end - start > ID3V1_FOOTER_BYTES &&
    bytes[end - ID3V1_FOOTER_BYTES] === 0x54 && // 'T'
    bytes[end - ID3V1_FOOTER_BYTES + 1] === 0x41 && // 'A'
    bytes[end - ID3V1_FOOTER_BYTES + 2] === 0x47 // 'G'
  ) {
    end -= ID3V1_FOOTER_BYTES;
  }

  return start === 0 && end === bytes.byteLength ? bytes : bytes.subarray(start, end);
}

/**
 * Packs multiple audio files into a single length-prefixed binary bundle:
 * `[ "MSFX" (4B) | headerLen uint32 LE (4B) | UTF-8 JSON index | raw audio payloads ]`.
 */
export function packSfxBundle(files: readonly SfxBundleInput[]): Uint8Array {
  const entries: SfxBundleIndexEntry[] = [];
  let payloadTotal = 0;
  for (const item of files) {
    entries.push({
      file: item.file,
      offset: payloadTotal,
      length: item.bytes.byteLength,
    });
    payloadTotal += item.bytes.byteLength;
  }

  const headerJson = JSON.stringify({ entries } satisfies SfxBundleHeader);
  const headerBytes = new TextEncoder().encode(headerJson);
  const out = new Uint8Array(BUNDLE_PREFIX_BYTES + headerBytes.byteLength + payloadTotal);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  out[0] = BUNDLE_MAGIC_0;
  out[1] = BUNDLE_MAGIC_1;
  out[2] = BUNDLE_MAGIC_2;
  out[3] = BUNDLE_MAGIC_3;
  view.setUint32(4, headerBytes.byteLength, true);
  out.set(headerBytes, BUNDLE_PREFIX_BYTES);

  const payloadStart = BUNDLE_PREFIX_BYTES + headerBytes.byteLength;
  for (let i = 0; i < files.length; i++) {
    out.set(files[i]!.bytes, payloadStart + entries[i]!.offset);
  }

  return out;
}

/**
 * Unpacks an `MSFX` binary bundle into a `Map<filename, ArrayBuffer>` where each
 * entry is an independent `ArrayBuffer` slice ready for `AudioContext.decodeAudioData()`.
 */
export function unpackSfxBundle(buffer: ArrayBuffer): Map<string, ArrayBuffer> {
  if (buffer.byteLength < BUNDLE_PREFIX_BYTES) {
    throw new Error('SFX bundle truncated: missing prefix');
  }
  const bytes = new Uint8Array(buffer);
  if (
    bytes[0] !== BUNDLE_MAGIC_0 ||
    bytes[1] !== BUNDLE_MAGIC_1 ||
    bytes[2] !== BUNDLE_MAGIC_2 ||
    bytes[3] !== BUNDLE_MAGIC_3
  ) {
    throw new Error('Invalid SFX bundle magic');
  }

  const view = new DataView(buffer);
  const headerLen = view.getUint32(4, true);
  const payloadStart = BUNDLE_PREFIX_BYTES + headerLen;
  if (payloadStart > buffer.byteLength) {
    throw new Error('SFX bundle truncated: header exceeds buffer length');
  }

  const headerText = new TextDecoder().decode(bytes.subarray(BUNDLE_PREFIX_BYTES, payloadStart));
  const parsed = JSON.parse(headerText) as Partial<SfxBundleHeader>;
  if (!Array.isArray(parsed.entries)) {
    throw new Error('Invalid SFX bundle header: missing entries array');
  }

  const payloadBytes = buffer.byteLength - payloadStart;
  const result = new Map<string, ArrayBuffer>();
  for (const entry of parsed.entries) {
    if (
      typeof entry?.file !== 'string' ||
      typeof entry.offset !== 'number' ||
      typeof entry.length !== 'number' ||
      !Number.isInteger(entry.offset) ||
      !Number.isInteger(entry.length) ||
      entry.offset < 0 ||
      entry.length < 0 ||
      entry.offset + entry.length > payloadBytes
    ) {
      throw new Error(`Invalid SFX bundle entry for "${String(entry?.file)}"`);
    }
    const absStart = payloadStart + entry.offset;
    result.set(entry.file, buffer.slice(absStart, absStart + entry.length));
  }

  return result;
}
