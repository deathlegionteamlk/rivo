import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  defineConfig,
  loadConfig,
  parseEnvFile,
  loadEnv,
  PersistentCache,
  RivoDiagnosticError,
  formatDiagnostic,
} from '../packages/core/src/index.js';

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'rivo-core-test-'));
}

describe('Rivo Core — env', () => {
  it('parses comments, quotes, and escapes accurately', () => {
    const parsed = parseEnvFile(`
      # comment
      RIVO_APP="Rivo Engine"
      SECRET_KEY='super-secret'
      PORT=5173 # inline comment
    `);
    assert.equal(parsed.RIVO_APP, 'Rivo Engine');
    assert.equal(parsed.SECRET_KEY, 'super-secret');
    assert.equal(parsed.PORT, '5173');
  });

  it('protects private variables and expands public references', () => {
    const dir = makeTmpDir();
    try {
      fs.writeFileSync(
        path.join(dir, '.env'),
        'HOST=example.local\nRIVO_API=https://$HOST/api\nDB_PASSWORD=topsecret\n'
      );
      fs.writeFileSync(path.join(dir, '.env.production'), 'RIVO_MODE_TAG=prod\n');
      const res = loadEnv('production', dir, ['RIVO_', 'VITE_']);
      assert.equal(res.publicEnv.RIVO_API, 'https://example.local/api');
      assert.equal(res.publicEnv.RIVO_MODE_TAG, 'prod');
      assert.equal('DB_PASSWORD' in res.publicEnv, false);
      assert.ok(res.privateKeys.includes('DB_PASSWORD'));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Rivo Core — config', () => {
  it('loads default config and enforces validation', async () => {
    const dir = makeTmpDir();
    try {
      const cfg = await loadConfig({ root: dir, mode: 'development' });
      assert.equal(cfg.base, '/');
      assert.equal(cfg.env.DEV, true);
      assert.equal(cfg.env.PROD, false);
      await assert.rejects(
        () => loadConfig({ root: dir, inlineConfig: { server: { port: 99999 } } }),
        (err) => err instanceof RivoDiagnosticError && err.category === 'config'
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('supports defineConfig function configs', async () => {
    const dir = makeTmpDir();
    try {
      fs.writeFileSync(
        path.join(dir, 'rivo.config.mjs'),
        `export default ({ mode }) => ({ base: '/app', server: { port: mode === 'production' ? 4000 : 5200 } });`
      );
      const cfg = await loadConfig({ root: dir, mode: 'development' });
      assert.equal(cfg.base, '/app/');
      assert.equal(cfg.server.port, 5200);
      assert.deepEqual(defineConfig({ base: '/x/' }), { base: '/x/' });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Rivo Core — persistent cache & diagnostics', () => {
  it('stores, retrieves, invalidates, and tracks hit rate', () => {
    const dir = makeTmpDir();
    try {
      const cache = new PersistentCache(dir, 'unit');
      const key = cache.hashKey(['a.js', 'v1']);
      assert.equal(cache.get(key), null);
      cache.set(key, { code: 'export const x = 1;' });
      assert.deepEqual(cache.get(key), { code: 'export const x = 1;' });
      assert.equal(cache.stats().hits, 1);
      assert.equal(cache.stats().misses, 1);
      cache.invalidate(key);
      assert.equal(cache.get(key), null);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('formats structured diagnostics', () => {
    const err = new RivoDiagnosticError({
      category: 'build',
      message: 'Missing module',
      file: 'src/main.js',
      line: 12,
      column: 4,
      importChain: ['index.html', 'src/main.js'],
      suggestion: 'Check path',
    });
    const text = formatDiagnostic(err);
    assert.ok(text.includes('(build) Missing module'));
    assert.ok(text.includes('src/main.js:12:4'));
    assert.ok(text.includes('index.html -> src/main.js'));
  });
});
