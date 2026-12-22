import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { ModuleGraph, encodeTextFrame, decodeFrame } from '../packages/hmr/src/index.js';
import { loadConfig } from '../packages/core/src/index.js';
import { createDevServer, createPreviewServer } from '../packages/dev-server/src/index.js';
import { scaffoldProject } from '../packages/create-rivo/src/index.js';
import { build } from '../packages/bundler/src/index.js';

function httpGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const cb = (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    };
    const req = typeof url === 'string' ? http.get(url, { headers }, cb) : http.get({ ...url, headers }, cb);
    req.on('error', reject);
  });
}

describe('Rivo HMR — ModuleGraph & WebSocket frames', () => {
  it('propagates updates to self-accepting boundaries and handles cycles', () => {
    const graph = new ModuleGraph();
    graph.updateModuleInfo('/app.js', ['/leaf.js'], { isSelfAccepting: true, url: '/app.js' });
    graph.updateModuleInfo('/leaf.js', ['/app.js'], { isSelfAccepting: false, url: '/leaf.js' });

    const evt = graph.propagateUpdate('/leaf.js');
    assert.equal(evt.type, 'update');
    assert.equal(evt.updates[0].acceptedPath, '/app.js');

    graph.updateModuleInfo('/style.css', [], { url: '/style.css' });
    const cssEvt = graph.propagateUpdate('/style.css');
    assert.equal(cssEvt.updates[0].type, 'css-update');
  });

  it('encodes and decodes RFC 6455 text frames', () => {
    const frame = encodeTextFrame('hello-rivo');
    const decoded = decodeFrame(frame);
    assert.equal(decoded.opcode, 0x01);
    assert.equal(decoded.payload.toString('utf8'), 'hello-rivo');
  });
});

describe('Rivo Dev Server & Preview Server', () => {
  it('serves HTML with HMR client, transforms ESM/CSS/JSON, supports ETag 304, and blocks traversal', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rivo-server-test-'));
    let server;
    let preview;
    try {
      scaffoldProject({ targetDir: dir, name: 'test-app', template: 'vanilla' });
      fs.writeFileSync(path.join(dir, 'src/data.json'), '{"version":1}');
      const cfg = await loadConfig({
        root: dir,
        mode: 'development',
        inlineConfig: { server: { port: 0, hmr: true }, logLevel: 'silent' },
      });
      server = await createDevServer(cfg);
      await server.listen();

      const html = await httpGet(`${server.resolvedUrl}`);
      assert.equal(html.status, 200);
      assert.ok(html.body.includes('/@rivo/client'));

      const js = await httpGet(`${server.resolvedUrl}src/main.js`);
      assert.equal(js.status, 200);
      assert.ok(js.body.includes('createHotContext'));
      assert.ok(js.headers.etag);

      const notModified = await httpGet(`${server.resolvedUrl}src/main.js`, { 'If-None-Match': js.headers.etag });
      assert.equal(notModified.status, 304);

      const css = await httpGet(`${server.resolvedUrl}src/style.css`);
      assert.equal(css.status, 200);
      assert.ok(css.body.includes('document.createElement(\'style\')'));

      const json = await httpGet(`${server.resolvedUrl}src/data.json`);
      assert.equal(json.status, 200);
      assert.ok(json.body.includes('export default {"version":1};'));

      const traversal = await httpGet({ hostname: '127.0.0.1', port: server.resolvedPort, path: '/%2e%2e/%2e%2e/etc/passwd' });
      assert.ok(traversal.status === 403 || traversal.status === 404);

      const graphRes = await httpGet(`${server.resolvedUrl}@rivo/graph`);
      assert.equal(graphRes.status, 200);
      const graphJson = JSON.parse(graphRes.body);
      assert.ok(graphJson.moduleCount >= 2);

      // Build and verify Preview Server
      const buildCfg = await loadConfig({
        root: dir,
        mode: 'production',
        command: 'build',
        inlineConfig: { preview: { port: 0 } },
      });
      await build(buildCfg);
      preview = await createPreviewServer(buildCfg);
      const prevHtml = await httpGet(preview.resolvedUrl);
      assert.equal(prevHtml.status, 200);
      assert.ok(prevHtml.body.includes('/assets/index-'));
    } finally {
      if (server) await server.close();
      if (preview) await preview.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
