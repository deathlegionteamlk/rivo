import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const CACHE_VERSION = '1.0.0';

/**
 * Persistent content-aware disk cache for transforms and build artifacts.
 */
export class PersistentCache {
  constructor(cacheDir, namespace = 'transforms') {
    this.cacheDir = path.join(cacheDir, namespace);
    this.namespace = namespace;
    this.hits = 0;
    this.misses = 0;
    this.writes = 0;
  }

  ensureDir() {
    fs.mkdirSync(this.cacheDir, { recursive: true });
  }

  hashKey(parts) {
    const hash = crypto.createHash('sha256');
    hash.update(CACHE_VERSION);
    for (const part of parts) {
      hash.update('\0');
      hash.update(typeof part === 'string' ? part : JSON.stringify(part));
    }
    return hash.digest('hex').slice(0, 24);
  }

  entryPath(key) {
    return path.join(this.cacheDir, `${key}.json`);
  }

  get(key) {
    const file = this.entryPath(key);
    if (!fs.existsSync(file)) {
      this.misses++;
      return null;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (parsed.version !== CACHE_VERSION) {
        this.misses++;
        return null;
      }
      this.hits++;
      return parsed.value;
    } catch {
      this.misses++;
      return null;
    }
  }

  set(key, value, meta = {}) {
    this.ensureDir();
    const file = this.entryPath(key);
    const payload = {
      version: CACHE_VERSION,
      updatedAt: Date.now(),
      meta,
      value,
    };
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmp, file);
    this.writes++;
  }

  invalidate(key) {
    const file = this.entryPath(key);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }

  clear() {
    if (fs.existsSync(this.cacheDir)) {
      fs.rmSync(this.cacheDir, { recursive: true, force: true });
    }
    this.hits = 0;
    this.misses = 0;
    this.writes = 0;
  }

  stats() {
    const total = this.hits + this.misses;
    return {
      namespace: this.namespace,
      cacheDir: this.cacheDir,
      hits: this.hits,
      misses: this.misses,
      writes: this.writes,
      hitRate: total > 0 ? Number((this.hits / total).toFixed(3)) : 0,
    };
  }
}
