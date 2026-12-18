// Link to kitchen-hub (the backend's WebSocket service, port from /api/config):
// the hub owns the kitchen timers and relays the Kitchen Remote's music commands.
// The page says hello as the « kiosk » (accepted from the Pi itself only) and
// reconnects by itself. `?hub=0` in the URL keeps the page off the hub (the
// behaviour tests use it to drive timers with a fake clock).
const handlers = new Map();          // type -> Set of fns
const connectListeners = new Set();
let ws = null;
let up = false;
let offset = 0;                      // hub clock - Date.now(), from each state

export const connected = () => up;
/** Date.now() on the hub's clock. */
export const now = () => Date.now() + offset;
export function on(type, fn) {
  if (!handlers.has(type)) handlers.set(type, new Set());
  handlers.get(type).add(fn);
}
/** fn(true) on every (re)connection, after the first state; fn(false) when the link drops. */
export const onConnect = (fn) => connectListeners.add(fn);

export function send(msg) {
  if (!up) return false;
  try { ws.send(JSON.stringify(msg)); return true; } catch { return false; }
}

function open(port) {
  ws = new WebSocket(`ws://${location.hostname || '127.0.0.1'}:${port}/ws`);
  let greeted = false;
  ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', device: 'kiosk' }));
  ws.onmessage = (e) => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    if (msg.type === 'state' && typeof msg.now === 'number') offset = msg.now - Date.now();
    if (msg.type === 'state' && !greeted) {
      greeted = up = true;
      handlers.get('state')?.forEach((fn) => fn(msg));
      connectListeners.forEach((fn) => fn(true));
      return;
    }
    handlers.get(msg.type)?.forEach((fn) => fn(msg));
  };
  ws.onclose = () => {
    const was = up;
    up = false;
    if (was) connectListeners.forEach((fn) => fn(false));
    setTimeout(() => open(port), 2000);
  };
}

export async function initHub() {
  if (new URLSearchParams(location.search).get('hub') === '0') return;
  try {
    const { hub } = await (await fetch('/api/config')).json();
    if (hub) open(hub);
  } catch { /* no backend config: the page runs on its own */ }
}
