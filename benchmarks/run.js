import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../packages/core/src/index.js';
import { build } from '../packages/bundler/src/index.js';
import { createDevServer } from '../packages/dev-server/src/index.js';
import { runInspect } from '../packages/inspect/src/index.js';

function generateBenchProject(dir, moduleCount = 40) {
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  const imports = [];
  for (let i = 0; i < moduleCount; i++) {
    fs.writeFileSync(
      path.join(dir, `src/mod_${i}.js`),
      `export const value_${i} = ${i};\nexport function compute_${i}(x) { return x + value_${i}; }\n`
    );
    imports.push(`import { compute_${i} } from './mod_${i}.js';`);
  }
  fs.writeFileSync(path.join(dir, 'src/style.css'), `body { font-family: system-ui; margin: 0; }\n`);
  fs.writeFileSync(
    path.join(dir, 'src/main.js'),
    `${imports.join('\n')}\nimport './style.css';\nexport const total = ${Array.from({ length: moduleCount }, (_, i) => `compute_${i}(1)`).join(' + ')};\n`
  );
  fs.writeFileSync(
    path.join(dir, 'index.html'),
    `<!doctype html><html><head><title>Bench</title></head><body><script type="module" src="/src/main.js"></script></body></html>`
  );
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rivo-bench-'));
try {
  const moduleCount = 40;
  generateBenchProject(dir, moduleCount);

  const buildCfg = await loadConfig({ root: dir, mode: 'production', command: 'build' });
  const cold = await build(buildCfg);
  const warm = await build(buildCfg);

  const devCfg = await loadConfig({
    root: dir,
    mode: 'development',
    inlineConfig: { server: { port: 0, hmr: false }, logLevel: 'silent' },
  });
  const server = await createDevServer(devCfg);
  await server.listen();
  const startupMs = server.startupMs;
  await server.close();

  const inspectReport = runInspect(process.cwd());

  const results = {
    environment: { node: process.version, platform: process.platform, arch: process.arch },
    workload: `${moduleCount} ESM modules + 1 CSS + 1 HTML entry`,
    coldBuildMs: cold.durationMs,
    warmBuildMs: warm.durationMs,
    warmCacheHitRate: warm.cacheStats.hitRate,
    bundleJsBytes: cold.files.find((f) => f.type === 'js')?.size ?? 0,
    bundleJsGzipBytes: cold.files.find((f) => f.type === 'js')?.gzipSize ?? 0,
    devServerStartupMs: startupMs,
    inspectScanMs: inspectReport.durationMs,
    inspectFilesScanned: inspectReport.filesScanned,
  };

  console.log(JSON.stringify(results, null, 2));
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
