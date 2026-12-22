import { mkdir, stat } from 'node:fs/promises';
import { DESK_PROP_CATALOG } from '../src/assets/propCatalog';

const MODELS_DIR = 'models/props';
const OUT_DIR = 'resources/props';

async function fileMtimeMs(path: string): Promise<number | null> {
  try {
    const s = await stat(path);
    return s.mtimeMs;
  } catch {
    return null;
  }
}

async function compileModel(slug: string, force: boolean): Promise<{
  slug: string;
  skipped: boolean;
  bytes: number;
  ms: number;
}> {
  const srcPath = `${MODELS_DIR}/${slug}.sculta`;
  const outPath = `${OUT_DIR}/${slug}.glb`;

  const srcMtime = await fileMtimeMs(srcPath);
  if (srcMtime === null) {
    throw new Error(`Missing Sculta source: ${srcPath}`);
  }

  if (!force) {
    const outMtime = await fileMtimeMs(outPath);
    if (outMtime !== null && outMtime >= srcMtime) {
      const size = (await stat(outPath)).size;
      return { slug, skipped: true, bytes: size, ms: 0 };
    }
  }

  const t0 = performance.now();
  const proc = Bun.spawn(['sculta', 'eval', '--strict', '--scene', '--out', outPath, srcPath], {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  const ms = performance.now() - t0;

  if (exitCode !== 0) {
    throw new Error(
      `Sculta strict compile failed for ${srcPath} (exit ${exitCode}):\n${stdout}\n${stderr}`.trim(),
    );
  }

  const size = (await stat(outPath)).size;
  return { slug, skipped: false, bytes: size, ms };
}

async function main(): Promise<void> {
  const force = process.argv.includes('--force');
  await mkdir(OUT_DIR, { recursive: true });

  const tStart = performance.now();
  const results: Array<{ slug: string; skipped: boolean; bytes: number; ms: number }> = [];
  const failures: string[] = [];

  // Compile in parallel batches of 6 for fast builds without overwhelming CPU
  const batchSize = 6;
  for (let i = 0; i < DESK_PROP_CATALOG.length; i += batchSize) {
    const batch = DESK_PROP_CATALOG.slice(i, i + batchSize);
    const settled = await Promise.allSettled(
      batch.map((entry) => compileModel(entry.slug, force)),
    );
    for (let j = 0; j < settled.length; j++) {
      const res = settled[j]!;
      if (res.status === 'fulfilled') {
        results.push(res.value);
      } else {
        failures.push(String(res.reason));
      }
    }
  }

  if (failures.length > 0) {
    for (const msg of failures) {
      console.error(msg);
    }
    process.exit(1);
  }

  const compiled = results.filter((r) => !r.skipped);
  const skipped = results.length - compiled.length;
  const totalBytes = results.reduce((acc, r) => acc + r.bytes, 0);
  const elapsedMs = performance.now() - tStart;

  console.log(
    `Compiled ${compiled.length}/${results.length} Sculta prop models (${skipped} up-to-date) -> ${OUT_DIR}/ (${(totalBytes / 1024).toFixed(1)} KB total in ${elapsedMs.toFixed(0)} ms)`,
  );
}

await main();
