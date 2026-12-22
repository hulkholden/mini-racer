import { mkdir } from 'node:fs/promises';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { packAssetBundle, type AssetBundleInput } from '../src/assets/assetBundle';
import { extractMeshAssetTemplate } from '../src/assets/meshAssetLoader';
import { DESK_PROP_CATALOG } from '../src/assets/propCatalog';

const PROPS_GLB_DIR = 'resources/props';
const BUNDLE_OUT_PATH = 'public/assets/desk-props.bin';

async function main(): Promise<void> {
  await mkdir('public/assets', { recursive: true });

  const loader = new GLTFLoader();
  const inputs: AssetBundleInput[] = [];
  const missing: string[] = [];

  let totalVisualTris = 0;
  let totalWallTris = 0;
  let totalGroundTris = 0;

  for (const entry of DESK_PROP_CATALOG) {
    const filePath = `${PROPS_GLB_DIR}/${entry.slug}.glb`;
    const file = Bun.file(filePath);
    if (!(await file.exists())) {
      missing.push(filePath);
      continue;
    }

    const arrayBuf = await file.arrayBuffer();
    const bytes = new Uint8Array(arrayBuf);
    inputs.push({ id: entry.id, bytes });

    // Validate GLB structure & report visual vs collider triangle breakdown
    const gltf = await loader.parseAsync(arrayBuf, '');
    const tpl = extractMeshAssetTemplate(entry.id, gltf.scene);
    totalVisualTris += tpl.stats.visualTriangles;
    totalWallTris += tpl.stats.wallColliderTriangles;
    totalGroundTris += tpl.stats.groundColliderTriangles;
  }

  if (missing.length > 0) {
    console.error(`Missing compiled prop GLB(s): ${missing.join(', ')}`);
    console.error('Run `bun run build:models` to compile Sculta sources first.');
    process.exit(1);
  }

  const packed = packAssetBundle(inputs);
  await Bun.write(BUNDLE_OUT_PATH, packed);

  const totalColTris = totalWallTris + totalGroundTris;
  console.log(
    `Packed ${inputs.length} prop assets into ${BUNDLE_OUT_PATH} (${(packed.byteLength / 1024).toFixed(1)} KB)`,
  );
  console.log(
    `  Geometry budget: visual=${totalVisualTris} tris | colliders=${totalColTris} tris (wall=${totalWallTris}, ground=${totalGroundTris})`,
  );
}

await main();
