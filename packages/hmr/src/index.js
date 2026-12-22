export { createWebSocketHub, encodeTextFrame, decodeFrame } from './ws.js';
export { getHmrClientCode } from './client.js';

/**
 * Tracks module imports, importers, HMR acceptance boundaries, and circular dependencies.
 */
export class ModuleGraph {
  constructor() {
    this.modules = new Map();
    this.history = [];
  }

  ensureModule(id, url = id) {
    let mod = this.modules.get(id);
    if (!mod) {
      mod = {
        id,
        url,
        importers: new Set(),
        importedModules: new Set(),
        isSelfAccepting: false,
        lastUpdated: Date.now(),
        transformResult: null,
      };
      this.modules.set(id, mod);
    }
    return mod;
  }

  getModule(id) {
    return this.modules.get(id) || null;
  }

  updateModuleInfo(id, importedIds = [], { isSelfAccepting = false, url = null } = {}) {
    const mod = this.ensureModule(id, url || id);
    if (url) mod.url = url;
    mod.isSelfAccepting = isSelfAccepting;
    mod.lastUpdated = Date.now();

    for (const prevId of mod.importedModules) {
      if (!importedIds.includes(prevId)) {
        const prev = this.modules.get(prevId);
        if (prev) prev.importers.delete(id);
      }
    }

    mod.importedModules = new Set(importedIds);
    for (const depId of importedIds) {
      const dep = this.ensureModule(depId);
      dep.importers.add(id);
    }
    return mod;
  }

  invalidate(id, visited = new Set()) {
    if (visited.has(id)) return [];
    visited.add(id);
    const mod = this.modules.get(id);
    if (!mod) return [];
    mod.transformResult = null;
    mod.lastUpdated = Date.now();
    const invalidated = [id];
    for (const importerId of mod.importers) {
      invalidated.push(...this.invalidate(importerId, visited));
    }
    return invalidated;
  }

  /**
   * Walk importers upward to find HMR boundaries while safely guarding against cycles.
   * Returns { type: 'update', updates } or { type: 'full-reload', reason }.
   */
  propagateUpdate(changedId) {
    const mod = this.modules.get(changedId);
    const timestamp = Date.now();

    if (!mod) {
      const event = { type: 'full-reload', reason: 'module-not-in-graph', path: changedId, timestamp };
      this.recordHistory(event);
      return event;
    }

    // CSS files are always self-accepting via injected style tag HMR wrapper
    if (changedId.endsWith('.css') || mod.isSelfAccepting) {
      const update = {
        type: changedId.endsWith('.css') ? 'css-update' : 'js-update',
        path: mod.url,
        acceptedPath: mod.url,
        timestamp,
      };
      const event = { type: 'update', updates: [update], timestamp };
      this.recordHistory(event);
      return event;
    }

    const boundaries = [];
    const visited = new Set([changedId]);
    const queue = Array.from(mod.importers);

    while (queue.length > 0) {
      const currentId = queue.shift();
      if (visited.has(currentId)) continue;
      visited.add(currentId);

      const current = this.modules.get(currentId);
      if (!current) continue;

      if (current.isSelfAccepting) {
        boundaries.push({
          type: 'js-update',
          path: mod.url,
          acceptedPath: current.url,
          timestamp,
        });
      } else if (current.importers.size === 0) {
        // Reached an entry module that does not self-accept -> full reload
        const event = { type: 'full-reload', reason: 'dead-end-entry', path: current.url, timestamp };
        this.recordHistory(event);
        return event;
      } else {
        for (const imp of current.importers) {
          if (!visited.has(imp)) queue.push(imp);
        }
      }
    }

    if (boundaries.length === 0) {
      const event = { type: 'full-reload', reason: 'no-hmr-boundary', path: mod.url, timestamp };
      this.recordHistory(event);
      return event;
    }

    const event = { type: 'update', updates: boundaries, timestamp };
    this.recordHistory(event);
    return event;
  }

  recordHistory(event) {
    this.history.push(event);
    if (this.history.length > 50) this.history.shift();
  }

  toJSON() {
    const nodes = [];
    for (const mod of this.modules.values()) {
      nodes.push({
        id: mod.id,
        url: mod.url,
        importers: Array.from(mod.importers),
        imports: Array.from(mod.importedModules),
        isSelfAccepting: mod.isSelfAccepting,
      });
    }
    return {
      moduleCount: nodes.length,
      nodes,
      recentEvents: this.history.slice(-10),
    };
  }
}
