import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClientEnv, loadEnv } from './env.js';
import { RivoDiagnosticError } from './diagnostics.js';

export const CONFIG_FILENAMES = [
  'rivo.config.mjs',
  'rivo.config.js',
  'rivo.config.cjs',
  'rivo.config.ts',
  'rivo.config.mts',
  'rivo.config.cts',
  'vite.config.mjs',
  'vite.config.js',
  'vite.config.ts',
];

/**
 * Type-friendly config helper matching Vite's defineConfig ergonomics.
 */
export function defineConfig(config) {
  return config;
}

export function getDefaultConfig(root = process.cwd(), mode = 'development') {
  return {
    root: path.resolve(root),
    base: '/',
    mode,
    publicDir: 'public',
    cacheDir: '.rivo/cache',
    envDir: path.resolve(root),
    envPrefix: ['RIVO_', 'VITE_'],
    logLevel: 'info',
    plugins: [],
    define: {},
    resolve: {
      alias: {},
      extensions: ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json'],
    },
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: false,
      open: false,
      cors: true,
      headers: {},
      proxy: {},
      hmr: true,
      watch: {
        ignored: ['**/node_modules/**', '**/.git/**', '**/.rivo/**', '**/dist/**'],
      },
      middlewares: [],
    },
    build: {
      outDir: 'dist',
      assetsDir: 'assets',
      assetsInlineLimit: 4096,
      minify: true,
      sourcemap: false,
      format: 'esm',
      target: 'es2020',
      emptyOutDir: true,
      manifest: true,
      entry: 'index.html',
      external: [],
      manualChunks: null,
      lib: null,
    },
    preview: {
      host: '127.0.0.1',
      port: 4173,
      strictPort: false,
    },
    optimizeDeps: {
      include: [],
      exclude: [],
    },
  };
}

export function deepMerge(base, override) {
  if (!override || typeof override !== 'object') return base;
  const result = Array.isArray(base) ? [...base] : { ...base };
  for (const [key, val] of Object.entries(override)) {
    if (val === undefined) continue;
    if (
      val &&
      typeof val === 'object' &&
      !Array.isArray(val) &&
      base &&
      typeof base[key] === 'object' &&
      !Array.isArray(base[key]) &&
      base[key] !== null
    ) {
      result[key] = deepMerge(base[key], val);
    } else if (key === 'plugins' && Array.isArray(base?.[key]) && Array.isArray(val)) {
      result[key] = [...base[key], ...val];
    } else {
      result[key] = val;
    }
  }
  return result;
}

export function findConfigFile(root, explicitConfigPath) {
  if (explicitConfigPath) {
    const resolved = path.resolve(root, explicitConfigPath);
    if (!fs.existsSync(resolved)) {
      throw new RivoDiagnosticError({
        category: 'config',
        message: `Config file not found: ${resolved}`,
        file: resolved,
        suggestion: 'Check the --config path or create rivo.config.js in the project root.',
      });
    }
    return resolved;
  }

  for (const name of CONFIG_FILENAMES) {
    const candidate = path.join(root, name);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export async function loadConfig({
  root = process.cwd(),
  mode = 'development',
  command = 'serve',
  configFile = null,
  inlineConfig = {},
} = {}) {
  const absRoot = path.resolve(root);
  const foundConfig = findConfigFile(absRoot, configFile);
  let userConfig = {};
  let configSource = null;

  if (foundConfig) {
    const ext = path.extname(foundConfig);
    if (ext === '.ts' || ext === '.mts' || ext === '.cts') {
      throw new RivoDiagnosticError({
        category: 'config',
        message: `TypeScript config files (${ext}) require a TS runtime loader; use .mjs/.js/.cjs in pure Node.js mode.`,
        file: foundConfig,
        suggestion: 'Rename to rivo.config.mjs or run with a TypeScript loader (e.g. tsx/ts-node).',
      });
    }
    try {
      const mod = await import(`${pathToFileURL(foundConfig).href}?t=${Date.now()}`);
      const exported = mod.default ?? mod;
      userConfig = typeof exported === 'function' ? await exported({ mode, command }) : exported;
      configSource = foundConfig;
    } catch (err) {
      throw new RivoDiagnosticError({
        category: 'config',
        message: `Failed to load config file: ${err.message}`,
        file: foundConfig,
        cause: err,
      });
    }
  }

  let config = deepMerge(getDefaultConfig(absRoot, mode), userConfig || {});
  config = deepMerge(config, inlineConfig || {});

  // Normalize root, base, dirs
  config.root = path.resolve(config.root);
  if (!config.base.startsWith('/')) config.base = `/${config.base}`;
  if (!config.base.endsWith('/')) config.base = `${config.base}/`;
  config.envDir = path.resolve(config.root, config.envDir || '.');
  config.cacheDir = path.resolve(config.root, config.cacheDir || '.rivo/cache');
  config.configFile = configSource;
  config.command = command;

  // Load environment variables securely
  const envResult = loadEnv(config.mode, config.envDir, config.envPrefix);
  config.env = createClientEnv({
    mode: config.mode,
    base: config.base,
    publicEnv: envResult.publicEnv,
  });
  config._privateEnvKeys = envResult.privateKeys;

  validateConfig(config);
  return config;
}

export function validateConfig(config) {
  if (!config || typeof config !== 'object') {
    throw new RivoDiagnosticError({
      category: 'config',
      message: 'Configuration must resolve to an object.',
    });
  }
  if (config.server.port < 0 || config.server.port > 65535) {
    throw new RivoDiagnosticError({
      category: 'config',
      message: `Invalid server port: ${config.server.port}. Expected 0–65535.`,
      suggestion: 'Set server.port to a valid TCP port (e.g. 5173).',
    });
  }
  const allowedFormats = ['esm', 'es', 'cjs', 'iife'];
  if (!allowedFormats.includes(config.build.format)) {
    throw new RivoDiagnosticError({
      category: 'config',
      message: `Unsupported build format "${config.build.format}". Supported: ${allowedFormats.join(', ')}.`,
    });
  }
  if (config.build.assetsInlineLimit < 0) {
    throw new RivoDiagnosticError({
      category: 'config',
      message: 'build.assetsInlineLimit must be >= 0.',
    });
  }
}
