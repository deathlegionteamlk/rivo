import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createLogger, PersistentCache } from '../../core/src/index.js';
import { createResolver, isPathInside, normalizeId } from '../../resolver/src/index.js';
import { transformModule } from '../../compiler/src/index.js';
import { createPluginContainer } from '../../plugin-api/src/index.js';
import { createWebSocketHub, getHmrClientCode, ModuleGraph } from '../../hmr/src/index.js';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.ts': 'application/javascript; charset=utf-8',
  '.mts': 'application/javascript; charset=utf-8',
  '.jsx': 'application/javascript; charset=utf-8',
  '.tsx': 'application/javascript; charset=utf-8',
  '.css': 'application/javascript; charset=utf-8',
  '.json': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
};

const RAW_ASSET_EXTS = new Set([
  '.svg', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.ico',
  '.woff', '.woff2', '.ttf', '.mp3', '.mp4', '.webm', '.wasm',
]);

function computeEtag(content) {
  return `"${crypto.createHash('sha1').update(content).digest('hex').slice(0, 16)}"`;
}

function rewriteImportsForBrowser(code, importerFile, resolver, base) {
  return code.replace(
    /((?:import|export)\s+(?:[^'"]*?\s+from\s+)?|import\s*\(\s*|import\s+)(['"])([^'"]+)\2/g,
    (full, prefix, quote, spec) => {
      if (
        spec.startsWith('http://') ||
        spec.startsWith('https://') ||
        spec.startsWith('data:') ||
        spec.startsWith('/@rivo/')
      ) {
        return full;
      }
      const resolved = resolver.resolve(spec, importerFile);
      if (!resolved || resolved.virtual) return full;
      const pubUrl = resolver.toPublicUrl(resolved.file, base) + (resolved.query || '') + (resolved.hash || '');
      return `${prefix}${quote}${pubUrl}${quote}`;
    }
  );
}

function injectHmrPreamble(code, moduleUrl, hmrClientUrl) {
  if (!code.includes('import.meta.hot')) return code;
  const header = `import { createHotContext as __rivo_createHotContext } from ${JSON.stringify(hmrClientUrl)};\nimport.meta.hot = __rivo_createHotContext(${JSON.stringify(moduleUrl)});\n`;
  return header + code;
}

function proxyRequest(req, res, targetBase) {
  const target = new URL(req.url, targetBase);
  const proxyReq = http.request(
    {
      hostname: target.hostname,
      port: target.port || 80,
      path: `${target.pathname}${target.search}`,
      method: req.method,
      headers: { ...req.headers, host: target.host },
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    }
  );
  proxyReq.on('error', (err) => {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: `Proxy error: ${err.message}` }));
  });
  req.pipe(proxyReq);
}

function applyHeaders(res, config) {
  if (config.server.cors) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');
  }
  for (const [k, v] of Object.entries(config.server.headers || {})) {
    res.setHeader(k, v);
  }
}

function listenWithFallback(server, port, host, strictPort) {
  return new Promise((resolve, reject) => {
    const attempt = (p) => {
      const onError = (err) => {
        if (err.code === 'EADDRINUSE' && !strictPort && p > 0 && p < 65535) {
          server.off('error', onError);
          attempt(p + 1);
        } else {
          reject(err);
        }
      };
      server.once('error', onError);
      server.listen(p, host, () => {
        server.off('error', onError);
        const addr = server.address();
        resolve(typeof addr === 'object' && addr ? addr.port : p);
      });
    };
    attempt(port);
  });
}

/**
 * Create and configure a real Rivo native-ESM development server.
 */
export async function createDevServer(config) {
  const startTime = performance.now();
  const logger = createLogger(config.logLevel);
  const resolver = createResolver(config);
  const plugins = createPluginContainer(config.plugins, config);
  const moduleGraph = new ModuleGraph();
  const cache = new PersistentCache(config.cacheDir, 'dev-transforms');
  const base = config.base || '/';
  const hmrClientUrl = `${base === '/' ? '' : base.slice(0, -1)}/@rivo/client`;
  const hmrWsPath = `${base === '/' ? '' : base.slice(0, -1)}/@rivo/hmr`;
  const publicDir = path.resolve(config.root, config.publicDir || 'public');
  const middlewares = [...(config.server.middlewares || [])];
  const closeHooks = [];

  async function transformRequest(urlPath) {
    const cleanUrl = urlPath.split('?')[0];
    let filePath = null;

    if (cleanUrl.startsWith('/@fs/')) {
      filePath = cleanUrl.slice('/@fs/'.length);
    } else {
      const rel = cleanUrl.startsWith('/') ? cleanUrl.slice(1) : cleanUrl;
      const candidate = path.resolve(config.root, rel);
      if (!isPathInside(candidate, config.root)) {
        const err = new Error(`Blocked path traversal attempt: ${cleanUrl}`);
        err.statusCode = 403;
        throw err;
      }
      filePath = candidate;
    }

    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      return null;
    }

    const ext = path.extname(filePath).toLowerCase();
    if (RAW_ASSET_EXTS.has(ext) && !urlPath.includes('?raw')) {
      return {
        body: fs.readFileSync(filePath),
        contentType: MIME_TYPES[ext] || 'application/octet-stream',
        filePath,
        isBinary: true,
      };
    }

    const stat = fs.statSync(filePath);
    const cacheKey = cache.hashKey([filePath, String(stat.mtimeMs), String(stat.size), config.mode]);
    const cached = cache.get(cacheKey);
    if (cached && moduleGraph.getModule(filePath)?.transformResult) {
      return {
        body: cached.code,
        contentType: MIME_TYPES[ext] || 'application/javascript; charset=utf-8',
        filePath,
        fromCache: true,
      };
    }

    let source = fs.readFileSync(filePath, 'utf8');
    const pluginLoaded = await plugins.load(filePath);
    if (pluginLoaded?.code !== undefined) source = pluginLoaded.code;

    const pluginTransformed = await plugins.transform(source, filePath);
    if (pluginTransformed?.code !== undefined) source = pluginTransformed.code;

    const compiled = transformModule(source, filePath, {
      mode: 'dev',
      env: config.env,
      define: config.define,
    });

    const isSelfAccepting = /\bimport\.meta\.hot\.accept\b/.test(compiled.code);
    const importedIds = [];
    for (const imp of compiled.imports || []) {
      const resolved = resolver.resolve(imp.specifier, filePath);
      if (resolved?.file) importedIds.push(resolved.file);
    }

    let finalCode = compiled.code;
    if (ext !== '.css' && ext !== '.json') {
      finalCode = rewriteImportsForBrowser(finalCode, filePath, resolver, base);
      finalCode = injectHmrPreamble(finalCode, cleanUrl, hmrClientUrl);
    }

    moduleGraph.updateModuleInfo(filePath, importedIds, {
      isSelfAccepting,
      url: resolver.toPublicUrl(filePath, base),
    });
    const modNode = moduleGraph.getModule(filePath);
    if (modNode) modNode.transformResult = finalCode;

    cache.set(cacheKey, { code: finalCode }, { filePath });

    return {
      body: finalCode,
      contentType: MIME_TYPES[ext] || 'application/javascript; charset=utf-8',
      filePath,
      fromCache: false,
    };
  }

  const server = http.createServer(async (req, res) => {
    try {
      applyHeaders(res, config);
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      const rawUrl = req.url || '/';
      const reqPath = rawUrl.split('?')[0];
      if (decodeURIComponent(reqPath).includes('..')) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Forbidden');
        return;
      }

      // Proxy rules
      for (const [prefix, target] of Object.entries(config.server.proxy || {})) {
        if (reqPath.startsWith(prefix)) {
          proxyRequest(req, res, typeof target === 'string' ? target : target.target);
          return;
        }
      }

      // Custom middlewares
      for (const mw of middlewares) {
        let calledNext = false;
        await new Promise((resolve, reject) => {
          try {
            const ret = mw(req, res, (err) => {
              if (err) reject(err);
              else {
                calledNext = true;
                resolve();
              }
            });
            if (ret && typeof ret.then === 'function') {
              ret.then(() => { if (!calledNext && res.writableEnded) resolve(); }).catch(reject);
            } else if (!calledNext && res.writableEnded) {
              resolve();
            }
          } catch (err) {
            reject(err);
          }
        });
        if (res.writableEnded) return;
      }

      // Built-in HMR client
      if (reqPath === hmrClientUrl) {
        const body = getHmrClientCode({ wsPath: hmrWsPath });
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(body);
        return;
      }

      // Diagnostics endpoint for module graph inspection
      if (reqPath === '/@rivo/graph') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(moduleGraph.toJSON(), null, 2));
        return;
      }

      // Strip base prefix
      let effectivePath = reqPath;
      if (base !== '/' && reqPath.startsWith(base.slice(0, -1))) {
        effectivePath = reqPath.slice(base.length - 1) || '/';
      }

      // Check public directory first
      if (effectivePath !== '/' && fs.existsSync(publicDir)) {
        const pubFile = path.resolve(publicDir, effectivePath.slice(1));
        if (isPathInside(pubFile, publicDir) && fs.existsSync(pubFile) && fs.statSync(pubFile).isFile()) {
          const ext = path.extname(pubFile).toLowerCase();
          const data = fs.readFileSync(pubFile);
          res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
          res.end(data);
          return;
        }
      }

      // HTML entry point (with SPA fallback)
      if (effectivePath === '/' || effectivePath.endsWith('.html') || !path.extname(effectivePath)) {
        const candidateHtml = effectivePath.endsWith('.html')
          ? path.resolve(config.root, effectivePath.slice(1))
          : path.resolve(config.root, 'index.html');

        if (!isPathInside(candidateHtml, config.root)) {
          res.writeHead(403, { 'Content-Type': 'text/plain' });
          res.end('Forbidden');
          return;
        }

        if (fs.existsSync(candidateHtml) && fs.statSync(candidateHtml).isFile()) {
          let html = fs.readFileSync(candidateHtml, 'utf8');
          html = await plugins.transformIndexHtml(html, { path: effectivePath, filename: candidateHtml });
          if (config.server.hmr !== false) {
            const scriptTag = `<script type="module" src="${hmrClientUrl}"></script>`;
            html = html.includes('</head>')
              ? html.replace('</head>', `  ${scriptTag}\n</head>`)
              : `${scriptTag}\n${html}`;
          }
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
          res.end(html);
          return;
        }
      }

      const result = await transformRequest(effectivePath);
      if (!result) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end(`Not Found: ${effectivePath}`);
        return;
      }

      const etag = computeEtag(result.body);
      if (req.headers['if-none-match'] === etag && !rawUrl.includes('t=')) {
        res.writeHead(304);
        res.end();
        return;
      }

      res.writeHead(200, {
        'Content-Type': result.contentType,
        'Cache-Control': result.isBinary ? 'public, max-age=3600' : 'no-cache',
        ETag: etag,
      });
      res.end(result.body);
    } catch (err) {
      const status = err.statusCode || 500;
      logger.error(err.message, err);
      wsHub.broadcast({
        type: 'error',
        err: {
          category: err.category || 'server',
          message: err.message,
          file: err.file || null,
          line: err.line || null,
        },
      });
      if (!res.headersSent) {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    }
  });

  const wsHub = createWebSocketHub(server, { path: hmrWsPath });

  // File watcher for HMR
  let watcher = null;
  if (config.server.hmr !== false) {
    try {
      watcher = fs.watch(config.root, { recursive: true }, (eventType, filename) => {
        if (!filename) return;
        const norm = normalizeId(filename);
        if (
          norm.includes('node_modules/') ||
          norm.startsWith('.git/') ||
          norm.startsWith('.rivo/') ||
          norm.startsWith('dist/')
        ) {
          return;
        }
        const fullPath = path.resolve(config.root, filename);
        if (fullPath.endsWith('.html')) {
          wsHub.broadcast({ type: 'full-reload', reason: 'html-changed', path: norm });
          return;
        }
        moduleGraph.invalidate(fullPath);
        const hmrEvent = moduleGraph.propagateUpdate(fullPath);
        wsHub.broadcast(hmrEvent);
        logger.debug(`HMR ${hmrEvent.type}: ${norm}`);
      });
    } catch {
      logger.warn('Recursive fs.watch is unavailable on this platform; HMR watching disabled.');
    }
  }

  const devServerApi = {
    config,
    httpServer: server,
    ws: wsHub,
    moduleGraph,
    cache,
    plugins,
    middlewares: {
      use(fn) {
        middlewares.push(fn);
      },
    },
    onClose(fn) {
      closeHooks.push(fn);
    },
    async listen() {
      const port = await listenWithFallback(
        server,
        config.server.port,
        config.server.host,
        config.server.strictPort
      );
      const startupMs = Number((performance.now() - startTime).toFixed(1));
      const url = `http://${config.server.host}:${port}${base}`;
      devServerApi.resolvedUrl = url;
      devServerApi.resolvedPort = port;
      devServerApi.startupMs = startupMs;
      return devServerApi;
    },
    async close() {
      if (watcher) {
        watcher.close();
        watcher = null;
      }
      wsHub.close();
      for (const hook of closeHooks) {
        await hook();
      }
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };

  await plugins.configureServer(devServerApi);
  return devServerApi;
}

/**
 * Static preview server for inspecting production builds in config.build.outDir.
 */
export async function createPreviewServer(config) {
  const outDir = path.resolve(config.root, config.build.outDir || 'dist');
  const server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    const rel = reqPath === '/' ? 'index.html' : reqPath.slice(1);
    let filePath = path.resolve(outDir, rel);

    if (!isPathInside(filePath, outDir)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      const fallback = path.join(outDir, 'index.html');
      if (fs.existsSync(fallback)) filePath = fallback;
      else {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = ext === '.css'
      ? 'text/css; charset=utf-8'
      : ext === '.json'
        ? 'application/json'
        : (MIME_TYPES[ext] || 'application/octet-stream');

    res.writeHead(200, { 'Content-Type': contentType });
    res.end(fs.readFileSync(filePath));
  });

  const port = await listenWithFallback(
    server,
    config.preview?.port ?? 4173,
    config.preview?.host ?? '127.0.0.1',
    config.preview?.strictPort ?? false
  );

  return {
    httpServer: server,
    resolvedPort: port,
    resolvedUrl: `http://${config.preview?.host ?? '127.0.0.1'}:${port}/`,
    async close() {
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
