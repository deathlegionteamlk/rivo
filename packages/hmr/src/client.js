/**
 * Generate the browser-side HMR client runtime served at /@rivo/client.
 */
export function getHmrClientCode({ wsPath = '/@rivo/hmr' } = {}) {
  return `
const wsProtocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
const wsUrl = wsProtocol + '//' + location.host + ${JSON.stringify(wsPath)};

const hotModules = new Map();
const disposeCallbacks = new Map();
const customListeners = new Map();
let overlayEl = null;

function clearErrorOverlay() {
  if (overlayEl) {
    overlayEl.remove();
    overlayEl = null;
  }
}

function showErrorOverlay(err) {
  clearErrorOverlay();
  overlayEl = document.createElement('div');
  overlayEl.id = 'rivo-error-overlay';
  overlayEl.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(15,17,21,0.92);color:#e6e8ec;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;padding:32px;overflow:auto;';

  const box = document.createElement('div');
  box.style.cssText = 'max-width:860px;margin:0 auto;border:1px solid #d14343;background:#16191f;padding:24px;border-radius:6px;';

  const title = document.createElement('h2');
  title.textContent = '[Rivo] ' + (err.category || 'build') + ' error';
  title.style.cssText = 'margin:0 0 12px 0;color:#ff6b6b;font-size:16px;';

  const msg = document.createElement('pre');
  msg.textContent = err.message || String(err);
  msg.style.cssText = 'margin:0 0 12px 0;white-space:pre-wrap;font-size:13px;line-height:1.5;';

  box.appendChild(title);
  box.appendChild(msg);

  if (err.file) {
    const loc = document.createElement('div');
    loc.textContent = 'File: ' + err.file + (err.line ? ':' + err.line : '');
    loc.style.cssText = 'color:#9aa4b2;font-size:12px;margin-bottom:12px;';
    box.appendChild(loc);
  }

  const closeBtn = document.createElement('button');
  closeBtn.textContent = 'Dismiss (Esc)';
  closeBtn.style.cssText = 'background:#242933;color:#e6e8ec;border:1px solid #3a4252;padding:6px 12px;font-size:12px;cursor:pointer;border-radius:4px;';
  closeBtn.onclick = clearErrorOverlay;
  box.appendChild(closeBtn);

  overlayEl.appendChild(box);
  document.body.appendChild(overlayEl);
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') clearErrorOverlay();
});

export function createHotContext(ownerPath) {
  const mod = hotModules.get(ownerPath) || { accept: null, data: {} };
  hotModules.set(ownerPath, mod);

  return {
    get data() {
      return mod.data;
    },
    accept(cb) {
      mod.accept = typeof cb === 'function' ? cb : () => {};
    },
    dispose(cb) {
      const list = disposeCallbacks.get(ownerPath) || [];
      list.push(cb);
      disposeCallbacks.set(ownerPath, list);
    },
    invalidate() {
      location.reload();
    },
    on(event, cb) {
      const list = customListeners.get(event) || [];
      list.push(cb);
      customListeners.set(event, list);
    },
  };
}

async function applyUpdate(update) {
  const { path, acceptedPath, timestamp, type } = update;
  const disposers = disposeCallbacks.get(acceptedPath) || [];
  for (const fn of disposers) {
    try { fn(hotModules.get(acceptedPath)?.data || {}); } catch (e) { console.error('[rivo:hmr]', e); }
  }
  disposeCallbacks.delete(acceptedPath);

  if (type === 'css-update' || path.endsWith('.css')) {
    await import(acceptedPath + (acceptedPath.includes('?') ? '&' : '?') + 't=' + timestamp);
    return;
  }

  const mod = await import(acceptedPath + (acceptedPath.includes('?') ? '&' : '?') + 't=' + timestamp);
  const entry = hotModules.get(acceptedPath);
  if (entry && typeof entry.accept === 'function') {
    entry.accept(mod);
  } else {
    location.reload();
  }
}

let socket;
let reconnectTimer = null;

function connect() {
  socket = new WebSocket(wsUrl);
  socket.addEventListener('open', () => {
    console.debug('[rivo] HMR connected');
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  });
  socket.addEventListener('message', async (event) => {
    try {
      const payload = JSON.parse(event.data);
      if (payload.type === 'connected') return;
      if (payload.type === 'full-reload') {
        location.reload();
        return;
      }
      if (payload.type === 'error') {
        showErrorOverlay(payload.err);
        return;
      }
      if (payload.type === 'update') {
        clearErrorOverlay();
        for (const update of payload.updates || []) {
          await applyUpdate(update);
        }
        return;
      }
      if (payload.type === 'custom') {
        const listeners = customListeners.get(payload.event) || [];
        for (const fn of listeners) fn(payload.data);
      }
    } catch (err) {
      console.error('[rivo:hmr] failed to handle message', err);
    }
  });
  socket.addEventListener('close', () => {
    reconnectTimer = setTimeout(connect, 1000);
  });
}

connect();
`.trimStart();
}
