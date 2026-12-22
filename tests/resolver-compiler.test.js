import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createResolver, isPathInside } from '../packages/resolver/src/index.js';
import {
  extractImports,
  stripTypeScript,
  transformJsx,
  transformCssModule,
  replaceDefines,
  minifyCss,
  transformModule,
} from '../packages/compiler/src/index.js';
import { createPluginContainer, sortPlugins } from '../packages/plugin-api/src/index.js';

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'rivo-rc-test-'));
}

describe('Rivo Resolver', () => {
  it('resolves aliases, relative paths, and bare node_modules packages', () => {
    const dir = makeTmpDir();
    try {
      fs.mkdirSync(path.join(dir, 'src/utils'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'src/utils/math.js'), 'export const add = (a, b) => a + b;');
      fs.mkdirSync(path.join(dir, 'node_modules/tiny-lib'), { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'node_modules/tiny-lib/package.json'),
        JSON.stringify({ name: 'tiny-lib', exports: { '.': './index.mjs' } })
      );
      fs.writeFileSync(path.join(dir, 'node_modules/tiny-lib/index.mjs'), 'export const ok = true;');

      const resolver = createResolver({ root: dir, resolve: { alias: { '@': 'src' } } });
      const byAlias = resolver.resolve('@/utils/math');
      assert.ok(byAlias?.file.endsWith('math.js'));

      const byBare = resolver.resolve('tiny-lib', path.join(dir, 'src/main.js'));
      assert.ok(byBare?.file.endsWith('index.mjs'));

      assert.equal(isPathInside(path.join(dir, 'src/a.js'), dir), true);
      assert.equal(isPathInside(path.resolve(dir, '../escape.js'), dir), false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Rivo Compiler', () => {
  it('extracts static and dynamic imports while ignoring comments', () => {
    const src = `
      // import fake from 'ignored';
      import a from './a.js';
      import './style.css';
      const load = () => import('./lazy.js');
    `;
    const list = extractImports(src).map((i) => i.specifier);
    assert.deepEqual(list, ['./a.js', './style.css', './lazy.js']);
  });

  it('strips TypeScript syntax and transforms JSX', () => {
    const tsCode = `
      import type { Foo } from './types';
      interface User { name: string; }
      export function greet(name: string): string {
        return name as string;
      }
      const count: number = 42;
    `;
    const stripped = stripTypeScript(tsCode);
    assert.equal(stripped.includes('interface User'), false);
    assert.equal(stripped.includes('import type'), false);
    assert.ok(stripped.includes('const count = 42;'));

    const jsx = `const el = <div class="card">Hello</div>;`;
    const out = transformJsx(jsx);
    assert.ok(out.includes('h("div", { "class": "card" }, "Hello")'));
  });

  it('scopes CSS modules, replaces import.meta.env, and minifies CSS', () => {
    const cssMod = transformCssModule('.btn { color: red; }', 'src/btn.module.css');
    assert.ok(cssMod.exports.btn.startsWith('btn_'));
    assert.ok(cssMod.css.includes(`.${cssMod.exports.btn}`));

    const replaced = replaceDefines(
      'const mode = import.meta.env.MODE; const secret = import.meta.env.DB_PASS;',
      { MODE: 'production' },
      { __VER__: '"1.0"' }
    );
    assert.ok(replaced.includes('"production"'));
    assert.ok(replaced.includes('undefined'));
    assert.equal(minifyCss('body { color: red; /* c */ }'), 'body{color:red}');

    const jsonRes = transformModule('{"ok":true}', 'data.json');
    assert.ok(jsonRes.code.includes('export default {"ok":true};'));
  });
});

describe('Rivo Plugin API', () => {
  it('orders pre/normal/post plugins and tracks timings', async () => {
    const order = [];
    const plugins = [
      { name: 'post', enforce: 'post', transform: (c) => { order.push('post'); return `${c}//post`; } },
      { name: 'normal', transform: (c) => { order.push('normal'); return `${c}//normal`; } },
      { name: 'pre', enforce: 'pre', transform: (c) => { order.push('pre'); return `${c}//pre`; } },
    ];
    assert.deepEqual(sortPlugins(plugins).map((p) => p.name), ['pre', 'normal', 'post']);
    const container = createPluginContainer(plugins);
    const res = await container.transform('x', 'a.js');
    assert.deepEqual(order, ['pre', 'normal', 'post']);
    assert.equal(res.code, 'x//pre//normal//post');
    assert.equal(container.getTimings().length, 3);
  });
});
