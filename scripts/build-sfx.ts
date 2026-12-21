import { mkdir, readdir } from 'node:fs/promises';
import { packSfxBundle, stripId3Tags, type SfxBundleInput } from '../src/audio/sfxBundle';
import { getSfxVariantFilenames, SFX_ASSET_IDS } from '../src/audio/sfxCatalog';

const SFX_DIR = 'resources/sfx';
const MANIFEST_PATH = `${SFX_DIR}/manifest.json`;
const BUNDLE_OUT_PATH = 'public/assets/sfx-bundle.bin';

interface ManifestVariant {
  file: string;
  bytes?: number;
}

interface ManifestAsset {
  file?: string;
  bytes?: number;
  variants?: ManifestVariant[];
}

interface SfxManifest {
  assets?: Record<string, ManifestAsset>;
}

async function main(): Promise<void> {
  await mkdir(SFX_DIR, { recursive: true });
  await mkdir('public/assets', { recursive: true });

  // 1. Losslessly strip ID3v2/ID3v1 tags (e.g. ElevenLabs' ~17.6 KB C2PA header) in place.
  const allMp3s = (await readdir(SFX_DIR)).filter((f) => f.endsWith('.mp3')).sort();
  let totalBefore = 0;
  let totalAfter = 0;
  let strippedCount = 0;
  const sizeByFile = new Map<string, number>();

  for (const fileName of allMp3s) {
    const filePath = `${SFX_DIR}/${fileName}`;
    const raw = new Uint8Array(await Bun.file(filePath).arrayBuffer());
    const stripped = stripId3Tags(raw);
    totalBefore += raw.byteLength;
    totalAfter += stripped.byteLength;
    sizeByFile.set(fileName, stripped.byteLength);

    if (stripped.byteLength < raw.byteLength) {
      await Bun.write(filePath, stripped);
      strippedCount++;
    }
  }

  // Keep manifest byte counts synchronized with stripped files on disk.
  const manifestFile = Bun.file(MANIFEST_PATH);
  if (await manifestFile.exists()) {
    const manifest = JSON.parse(await manifestFile.text()) as SfxManifest;
    if (manifest.assets) {
      for (const entry of Object.values(manifest.assets)) {
        if (entry.file && sizeByFile.has(entry.file)) {
          entry.bytes = sizeByFile.get(entry.file);
        }
        if (Array.isArray(entry.variants)) {
          for (const variant of entry.variants) {
            if (sizeByFile.has(variant.file)) {
              variant.bytes = sizeByFile.get(variant.file);
            }
          }
        }
      }
      await Bun.write(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
    }
  }

  // 2. Pack all registered SFX assets & variants into a single static binary bundle for Pages/web.
  const registeredFiles = SFX_ASSET_IDS.flatMap(getSfxVariantFilenames);
  const inputs: SfxBundleInput[] = [];
  const missing: string[] = [];

  for (const fileName of registeredFiles) {
    const file = Bun.file(`${SFX_DIR}/${fileName}`);
    if (!(await file.exists())) {
      missing.push(fileName);
      continue;
    }
    const raw = new Uint8Array(await file.arrayBuffer());
    inputs.push({ file: fileName, bytes: stripId3Tags(raw) });
  }

  const packed = packSfxBundle(inputs);
  await Bun.write(BUNDLE_OUT_PATH, packed);

  const savedKb = ((totalBefore - totalAfter) / 1024).toFixed(1);
  console.log(
    `Stripped ID3 tags from ${strippedCount}/${allMp3s.length} MP3s: ${(totalBefore / 1024).toFixed(1)} KB -> ${(totalAfter / 1024).toFixed(1)} KB (saved ${savedKb} KB)`,
  );
  console.log(
    `Packed ${inputs.length} SFX clips into ${BUNDLE_OUT_PATH} (${(packed.byteLength / 1024).toFixed(1)} KB)`,
  );
  if (missing.length > 0) {
    console.warn(`Warning: missing ${missing.length} registered SFX file(s): ${missing.join(', ')}`);
  }
}

await main();
