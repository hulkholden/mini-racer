import path from 'node:path';
import indexHtml from '../index.html';
import { packAssetBundle, type AssetBundleInput } from './assets/assetBundle';
import { DESK_PROP_CATALOG } from './assets/propCatalog';
import { packSfxBundle, stripId3Tags, type SfxBundleInput } from './audio/sfxBundle';
import { getSfxVariantFilenames, SFX_ASSET_IDS } from './audio/sfxCatalog';

const publicDir = path.resolve(import.meta.dir, '../public');
const sfxDir = path.resolve(import.meta.dir, '../resources/sfx');
const propsDir = path.resolve(import.meta.dir, '../resources/props');
const port = Number(process.env.PORT ?? 3000);

async function handleDeskPropsBundleRequest(): Promise<Response> {
  const inputs: AssetBundleInput[] = [];
  for (const entry of DESK_PROP_CATALOG) {
    const file = Bun.file(path.join(propsDir, `${entry.slug}.glb`));
    if (!(await file.exists())) {
      return new Response(`Missing compiled prop GLB: ${entry.slug}.glb`, { status: 500 });
    }
    inputs.push({ id: entry.id, bytes: new Uint8Array(await file.arrayBuffer()) });
  }
  const packed = packAssetBundle(inputs);
  return new Response(new Uint8Array(packed), {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Cache-Control': 'no-store',
    },
  });
}

async function handleSfxBundleRequest(): Promise<Response> {
  const fileNames = SFX_ASSET_IDS.flatMap(getSfxVariantFilenames);
  const inputs: SfxBundleInput[] = [];
  for (const fileName of fileNames) {
    const file = Bun.file(path.join(sfxDir, fileName));
    if (!(await file.exists())) continue;
    const raw = new Uint8Array(await file.arrayBuffer());
    inputs.push({ file: fileName, bytes: stripId3Tags(raw) });
  }
  const packed = packSfxBundle(inputs);
  return new Response(new Uint8Array(packed), {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Cache-Control': 'no-store',
    },
  });
}

const server = Bun.serve({
  port,
  routes: {
    '/': indexHtml,
    '/assets/sfx-bundle.bin': () => handleSfxBundleRequest(),
    '/assets/desk-props.bin': () => handleDeskPropsBundleRequest(),
    '/assets/*': async (req) => {
      const url = new URL(req.url);
      const relPath = url.pathname.replace(/^\/+/, '');
      const fullPath = path.resolve(publicDir, relPath);
      if (!fullPath.startsWith(publicDir + path.sep)) {
        return new Response('Forbidden', { status: 403 });
      }
      const file = Bun.file(fullPath);
      if (!(await file.exists())) {
        return new Response('Not Found', { status: 404 });
      }
      const headers: Record<string, string> = {
        'Cache-Control': 'no-cache',
      };
      if (fullPath.endsWith('.glb')) {
        headers['Content-Type'] = 'model/gltf-binary';
      } else if (fullPath.endsWith('.bin')) {
        headers['Content-Type'] = 'application/octet-stream';
      } else if (fullPath.endsWith('.mp3')) {
        headers['Content-Type'] = 'audio/mpeg';
      }
      return new Response(await file.arrayBuffer(), { headers });
    },
  },
  development: {
    hmr: true,
    console: true,
  },
});

console.log(`Mini Racer dev server running at ${server.url}`);
