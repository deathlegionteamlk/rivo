import fs from 'node:fs';
import path from 'node:path';

/**
 * Parse a .env file into key-value pairs with quote stripping and simple comment handling.
 */
export function parseEnvFile(content) {
  const result = {};
  const lines = content.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;

    const key = line.slice(0, eqIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      const quote = value[0];
      value = value.slice(1, -1);
      if (quote === '"') {
        value = value
          .replace(/\\n/g, '\n')
          .replace(/\\r/g, '\r')
          .replace(/\\t/g, '\t')
          .replace(/\\"/g, '"');
      }
    } else {
      const hashIdx = value.indexOf(' #');
      if (hashIdx !== -1) value = value.slice(0, hashIdx).trim();
    }

    result[key] = value;
  }

  return result;
}

/**
 * Expand $VAR and ${VAR} references within loaded env entries without mutating process.env.
 */
export function expandEnv(envMap) {
  const expanded = { ...envMap };
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (const [key, val] of Object.entries(expanded)) {
      const next = val.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (m, a, b) => {
        const ref = a || b;
        if (Object.prototype.hasOwnProperty.call(expanded, ref)) return expanded[ref];
        if (Object.prototype.hasOwnProperty.call(process.env, ref)) return process.env[ref] || '';
        return m;
      });
      if (next !== val) {
        expanded[key] = next;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return expanded;
}

/**
 * Load .env files in Vite-compatible precedence order:
 * .env -> .env.local -> .env.[mode] -> .env.[mode].local
 * Only variables matching envPrefix are exposed to client bundles.
 */
export function loadEnv(mode, envDir, prefixes = ['RIVO_', 'VITE_']) {
  const prefixList = Array.isArray(prefixes) ? prefixes : [prefixes];
  const files = ['.env', '.env.local', `.env.${mode}`, `.env.${mode}.local`];
  const raw = {};

  for (const file of files) {
    const fullPath = path.join(envDir, file);
    if (!fs.existsSync(fullPath)) continue;
    try {
      const content = fs.readFileSync(fullPath, 'utf8');
      Object.assign(raw, parseEnvFile(content));
    } catch {
      // Unreadable optional env file is ignored.
    }
  }

  const expanded = expandEnv(raw);
  const publicEnv = {};
  const privateKeys = [];

  for (const [key, value] of Object.entries(expanded)) {
    if (prefixList.some((p) => key.startsWith(p))) {
      publicEnv[key] = value;
    } else {
      privateKeys.push(key);
    }
  }

  return {
    all: expanded,
    publicEnv,
    privateKeys,
  };
}

/**
 * Build the client-safe import.meta.env object.
 * Never includes non-prefixed server secrets.
 */
export function createClientEnv({ mode = 'development', base = '/', publicEnv = {} } = {}) {
  return {
    ...publicEnv,
    BASE_URL: base,
    MODE: mode,
    DEV: mode !== 'production',
    PROD: mode === 'production',
    SSR: false,
  };
}
