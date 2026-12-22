const BUNDLE_MAGIC_0 = 0x4d; // 'M'
const BUNDLE_MAGIC_1 = 0x41; // 'A'
const BUNDLE_MAGIC_2 = 0x53; // 'S'
const BUNDLE_MAGIC_3 = 0x54; // 'T'
const BUNDLE_PREFIX_BYTES = 8; // 4-byte magic + 4-byte uint32 LE JSON header length
const BUNDLE_VERSION = 1;

export interface AssetBundleInput {
  /** Canonical logical asset key (e.g. "prop/textbook"). */
  readonly id: string;
  /** Raw binary payload (e.g. GLB bytes). */
  readonly bytes: Uint8Array;
}

export interface AssetBundleIndexEntry {
  id: string;
  offset: number;
  length: number;
}

export interface AssetBundleHeader {
  version: number;
  entries: AssetBundleIndexEntry[];
}

/**
 * Packs multiple binary 3D assets (GLBs) into a single length-prefixed binary pack:
 * `[ "MAST" (4B) | headerLen uint32 LE (4B) | UTF-8 JSON manifest | raw GLB payloads ]`.
 *
 * Allows an entire level's prop catalog to load in a single HTTP request while keeping
 * every source asset cleanly separated for authoring and inspection.
 */
export function packAssetBundle(files: readonly AssetBundleInput[]): Uint8Array {
  const entries: AssetBundleIndexEntry[] = [];
  let payloadTotal = 0;

  for (const item of files) {
    // 4-byte align each GLB payload offset for clean typed-array views
    const alignedOffset = (payloadTotal + 3) & ~3;
    entries.push({
      id: item.id,
      offset: alignedOffset,
      length: item.bytes.byteLength,
    });
    payloadTotal = alignedOffset + item.bytes.byteLength;
  }

  const headerJson = JSON.stringify({
    version: BUNDLE_VERSION,
    entries,
  } satisfies AssetBundleHeader);
  const headerBytes = new TextEncoder().encode(headerJson);

  // Pad header end to 4-byte boundary so every payload starts 4-byte aligned in the buffer
  const payloadStart = (BUNDLE_PREFIX_BYTES + headerBytes.byteLength + 3) & ~3;
  const out = new Uint8Array(payloadStart + payloadTotal);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  out[0] = BUNDLE_MAGIC_0;
  out[1] = BUNDLE_MAGIC_1;
  out[2] = BUNDLE_MAGIC_2;
  out[3] = BUNDLE_MAGIC_3;
  view.setUint32(4, headerBytes.byteLength, true);
  out.set(headerBytes, BUNDLE_PREFIX_BYTES);

  for (let i = 0; i < files.length; i++) {
    out.set(files[i]!.bytes, payloadStart + entries[i]!.offset);
  }

  return out;
}

/**
 * Unpacks an `MAST` binary asset bundle into a `Map<assetId, ArrayBuffer>` where each
 * entry is an independent `ArrayBuffer` slice ready for `GLTFLoader.parseAsync()`.
 */
export function unpackAssetBundle(buffer: ArrayBuffer): Map<string, ArrayBuffer> {
  if (buffer.byteLength < BUNDLE_PREFIX_BYTES) {
    throw new Error('Asset bundle truncated: missing prefix');
  }
  const bytes = new Uint8Array(buffer);
  if (
    bytes[0] !== BUNDLE_MAGIC_0 ||
    bytes[1] !== BUNDLE_MAGIC_1 ||
    bytes[2] !== BUNDLE_MAGIC_2 ||
    bytes[3] !== BUNDLE_MAGIC_3
  ) {
    throw new Error('Invalid asset bundle magic');
  }

  const view = new DataView(buffer);
  const headerLen = view.getUint32(4, true);
  const headerEnd = BUNDLE_PREFIX_BYTES + headerLen;
  const payloadStart = (headerEnd + 3) & ~3;
  if (headerEnd > buffer.byteLength || payloadStart > buffer.byteLength) {
    throw new Error('Asset bundle truncated: header exceeds buffer length');
  }

  const headerText = new TextDecoder().decode(bytes.subarray(BUNDLE_PREFIX_BYTES, headerEnd));
  const parsed = JSON.parse(headerText) as Partial<AssetBundleHeader>;
  if (parsed.version !== BUNDLE_VERSION) {
    throw new Error(`Unsupported asset bundle version: ${String(parsed.version)}`);
  }
  if (!Array.isArray(parsed.entries)) {
    throw new Error('Invalid asset bundle header: missing entries array');
  }

  const payloadBytes = buffer.byteLength - payloadStart;
  const result = new Map<string, ArrayBuffer>();
  for (const entry of parsed.entries) {
    if (
      typeof entry?.id !== 'string' ||
      typeof entry.offset !== 'number' ||
      typeof entry.length !== 'number' ||
      !Number.isInteger(entry.offset) ||
      !Number.isInteger(entry.length) ||
      entry.offset < 0 ||
      entry.length < 0 ||
      entry.offset + entry.length > payloadBytes
    ) {
      throw new Error(`Invalid asset bundle entry for "${String(entry?.id)}"`);
    }
    const absStart = payloadStart + entry.offset;
    result.set(entry.id, buffer.slice(absStart, absStart + entry.length));
  }

  return result;
}
