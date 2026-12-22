import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { PersistentCache, RivoDiagnosticError } from '../../core/src/index.js';
import { createResolver, normalizeId } from '../../resolver/src/index.js';
import { minifyCss, minifyJs, transformModule } from '../../compiler/src/index.js';
import { createPluginContainer } from '../../plugin-api/src/index.js';

function shortHash(content) {
  return crypto.createHash('sha256').update(content).digest('hex').slice(0, 8);
}

function gzipSize(bufferOrString) {
  const buf = Buffer.isBuffer(bufferOrString) ? bufferOrString : Buffer.from(bufferOrString, 'utf8');
  return zlib.gzipSync(buf).length;
}

function copyDirRecursive(src, dest) {
  if (!fs.existsSync(src)) return 0;
  fs.mkdirSync(dest, { recursive: true });
  let count = 0;
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      count += copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
      count++;
    }
  }
  return count;
}

/**
 * Strip import/export keywords when concatenating modules into a single ordered bundle.
 */
function scopeModuleForBundle(code, modId) {
  let out = code;
  // Remove static imports (already ordered before this module)
  out = out.replace(/^\s*import\s+[\s\S]*?\s+from\s+['"][^'"]+['"];?\s*$/gm, '');
  out = out.replace(/^\s*import\s+['"][^'"]+['"];?\s*$/gm, '');
  // Convert `export default` -> `const __default_<id> =`
  const safeId = shortHash(modId);
  out = out.replace(/\bexport\s+default\s+/g, `const __rivo_default_${safeId} = `);
  // Strip `export` keyword from declarations
  out = out.replace(/^\s*export\s+(?=(?:async\s+)?(?:function|class|const|let|var)\b)/gm, '');
  // Remove bare export lists like `export { foo, bar };`
  out = out.replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
  return `// --- module: ${path.basename(modId)} ---\n${out.trim()}\n`;
}

/**
 * Run a full production build for a Rivo project.
 * Supports HTML entry points, JS/TS/CSS/JSON modules, library mode,
 * content hashing, minification, manifest generation, and persistent caching.
 */
export async function build(config) {
  const startTime = performance.now();
  const root = path.resolve(config.root);
  const outDir = path.resolve(root, config.build.outDir || 'dist');
  const assetsDirName = config.build.assetsDir || 'assets';
  const assetsDir = path.join(outDir, assetsDirName);
  const resolver = createResolver(config);
  const plugins = createPluginContainer(config.plugins, config);
  const cache = new PersistentCache(config.cacheDir, 'build-transforms');

  await plugins.buildStart();

  if (config.build.emptyOutDir !== false && fs.existsSync(outDir)) {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
  fs.mkdirSync(assetsDir, { recursive: true });

  const isLibMode = Boolean(config.build.lib?.entry);
  const htmlEntryPath = path.resolve(root, config.build.entry || 'index.html');
  let entryFiles = [];
  let htmlContent = null;

  if (isLibMode) {
    entryFiles = [path.resolve(root, config.build.lib.entry)];
  } else if (fs.existsSync(htmlEntryPath)) {
    htmlContent = fs.readFileSync(htmlEntryPath, 'utf8');
    htmlContent = await plugins.transformIndexHtml(htmlContent, { filename: htmlEntryPath });
    const scriptRe = /<script\b[^>]*type=["']module["'][^>]*src=["']([^"']+)["'][^>]*><\/script>/gi;
    let match;
    while ((match = scriptRe.exec(htmlContent)) !== null) {
      const resolved = resolver.resolve(match[1], htmlEntryPath);
      if (resolved?.file) entryFiles.push(resolved.file);
    }
  } else {
    throw new RivoDiagnosticError({
      category: 'build',
      message: `Build entry not found: ${htmlEntryPath}`,
      file: htmlEntryPath,
      suggestion: 'Create an index.html file or configure build.lib.entry in rivo.config.js.',
    });
  }

  // Dependency graph walk (DFS post-order for deterministic bundling)
  const visited = new Set();
  const orderedModules = [];
  const cssChunks = [];
  const moduleRecords = new Map();

  async function visitModule(filePath, importChain = []) {
    if (visited.has(filePath)) return;
    visited.add(filePath);

    if (!fs.existsSync(filePath)) {
      throw new RivoDiagnosticError({
        category: 'build',
        message: `Missing module: ${filePath}`,
        file: filePath,
        importChain,
        suggestion: 'Verify the import path or alias configuration.',
      });
    }

    const stat = fs.statSync(filePath);
    const cacheKey = cache.hashKey([
      filePath,
      String(stat.mtimeMs),
      String(stat.size),
      config.mode,
      JSON.stringify(config.env || {}),
    ]);

    let compiled = cache.get(cacheKey);
    if (!compiled) {
      let source = fs.readFileSync(filePath, 'utf8');
      const loaded = await plugins.load(filePath);
      if (loaded?.code !== undefined) source = loaded.code;

      const transformed = await plugins.transform(source, filePath);
      if (transformed?.code !== undefined) source = transformed.code;

      compiled = transformModule(source, filePath, {
        mode: 'build',
        env: config.env,
        define: config.define,
      });
      cache.set(cacheKey, compiled, { filePath });
    }

    if (compiled.css) {
      cssChunks.push({ filePath, css: compiled.css });
    }

    for (const imp of compiled.imports || []) {
      if ((config.build.external || []).includes(imp.specifier)) continue;
      const resolved = resolver.resolve(imp.specifier, filePath);
      if (resolved?.file) {
        await visitModule(resolved.file, [...importChain, normalizeId(path.relative(root, filePath))]);
      }
    }

    moduleRecords.set(filePath, compiled);
    orderedModules.push(filePath);
  }

  for (const entry of entryFiles) {
    await visitModule(entry, []);
  }

  // Also capture standalone <link rel="stylesheet"> in HTML
  if (htmlContent) {
    const linkRe = /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*>/gi;
    let m;
    while ((m = linkRe.exec(htmlContent)) !== null) {
      const resolved = resolver.resolve(m[1], htmlEntryPath);
      if (resolved?.file && fs.existsSync(resolved.file)) {
        cssChunks.push({ filePath: resolved.file, css: fs.readFileSync(resolved.file, 'utf8') });
      }
    }
  }

  const emittedFiles = [];
  const manifest = {};

  // Assemble JS bundle
  let jsBundle = orderedModules
    .filter((f) => !f.endsWith('.css'))
    .map((f) => scopeModuleForBundle(moduleRecords.get(f)?.code || '', f))
    .join('\n');

  const format = config.build.lib?.formats?.[0] || config.build.format || 'esm';
  if (format === 'iife') {
    const name = config.build.lib?.name || 'RivoBundle';
    jsBundle = `(() => {\n${jsBundle}\n})();\n/* global ${name} */\n`;
  } else if (format === 'cjs') {
    jsBundle = `'use strict';\n${jsBundle}\n`;
  }

  if (config.build.minify) {
    jsBundle = minifyJs(jsBundle);
  }

  const jsHash = shortHash(jsBundle);
  const jsFileName = isLibMode
    ? `${config.build.lib.fileName || 'index'}.${format === 'cjs' ? 'cjs' : 'js'}`
    : `${assetsDirName}/index-${jsHash}.js`;
  const jsOutPath = path.join(outDir, jsFileName);
  fs.mkdirSync(path.dirname(jsOutPath), { recursive: true });
  fs.writeFileSync(jsOutPath, jsBundle, 'utf8');

  emittedFiles.push({
    file: normalizeId(jsFileName),
    size: Buffer.byteLength(jsBundle, 'utf8'),
    gzipSize: gzipSize(jsBundle),
    type: 'js',
  });
  manifest['index.js'] = {
    file: normalizeId(jsFileName),
    isEntry: true,
    format,
  };

  // Assemble CSS bundle if any CSS was discovered
  let cssFileName = null;
  if (cssChunks.length > 0) {
    let cssBundle = cssChunks.map((c) => c.css).join('\n');
    if (config.build.minify) cssBundle = minifyCss(cssBundle);
    const cssHash = shortHash(cssBundle);
    cssFileName = `${assetsDirName}/index-${cssHash}.css`;
    const cssOutPath = path.join(outDir, cssFileName);
    fs.writeFileSync(cssOutPath, cssBundle, 'utf8');
    emittedFiles.push({
      file: normalizeId(cssFileName),
      size: Buffer.byteLength(cssBundle, 'utf8'),
      gzipSize: gzipSize(cssBundle),
      type: 'css',
    });
    manifest['index.css'] = { file: normalizeId(cssFileName) };
  }

  // Emit processed HTML entry
  if (htmlContent && !isLibMode) {
    let outHtml = htmlContent
      .replace(/<script\b[^>]*type=["']module["'][^>]*src=["'][^"']+["'][^>]*><\/script>/gi, '')
      .replace(/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["'][^"']+["'][^>]*>/gi, '');

    const basePrefix = config.base || '/';
    const cssTag = cssFileName ? `  <link rel="stylesheet" href="${basePrefix}${normalizeId(cssFileName)}">\n` : '';
    const scriptTag = `  <script type="module" src="${basePrefix}${normalizeId(jsFileName)}"></script>\n`;

    outHtml = outHtml.includes('</head>')
      ? outHtml.replace('</head>', `${cssTag}${scriptTag}</head>`)
      : `${cssTag}${scriptTag}${outHtml}`;

    const outHtmlPath = path.join(outDir, 'index.html');
    fs.writeFileSync(outHtmlPath, outHtml, 'utf8');
    emittedFiles.push({
      file: 'index.html',
      size: Buffer.byteLength(outHtml, 'utf8'),
      gzipSize: gzipSize(outHtml),
      type: 'html',
    });
  }

  // Copy public directory assets
  const publicDir = path.resolve(root, config.publicDir || 'public');
  const copiedPublicCount = copyDirRecursive(publicDir, outDir);

  // Write manifest
  if (config.build.manifest !== false) {
    const manifestDir = path.join(outDir, '.rivo');
    fs.mkdirSync(manifestDir, { recursive: true });
    fs.writeFileSync(path.join(manifestDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  }

  await plugins.buildEnd();

  const durationMs = Number((performance.now() - startTime).toFixed(1));
  return {
    outDir,
    files: emittedFiles,
    manifest,
    moduleCount: orderedModules.length,
    copiedPublicCount,
    durationMs,
    cacheStats: cache.stats(),
    pluginTimings: plugins.getTimings(),
  };
}
