import path from 'node:path';
import indexHtml from '../index.html';

const publicDir = path.resolve(import.meta.dir, '../public');
const port = Number(process.env.PORT ?? 3000);

const server = Bun.serve({
  port,
  routes: {
    '/': indexHtml,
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
      }
      return new Response(file, { headers });
    },
  },
  development: {
    hmr: true,
    console: true,
  },
});

console.log(`Mini Racer dev server running at ${server.url}`);
