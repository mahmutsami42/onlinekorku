'use client';
// Network client: SSE for server->client, HTTP POST for client->server. Auto-reconnects with the same session.
import type { C2S, RoomView, S2C, Snap } from '../../shared/protocol';

type Listener = () => void;
/** Optional separate game-server origin (see .env.example). Empty = same origin as the page. */
const BASE = (process.env.NEXT_PUBLIC_GAME_SERVER_URL ?? '').replace(/\/$/, '');
function rid(n: number) {
  const a = new Uint8Array(n); crypto.getRandomValues(a);
  return Array.from(a, (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
}

export class Net {
  pid = ''; key = ''; name = 'Oyuncu';
  connected = false; reconnecting = false;
  room: RoomView | null = null;
  lastError: { code: string; at: number } | null = null;
  snap: Snap | null = null;
  onSnap: ((s: Snap) => void) | null = null;
  onKicked: (() => void) | null = null;
  onRematch: (() => void) | null = null;
  private es: EventSource | null = null;
  private subs = new Set<Listener>();
  private closed = false;

  constructor() {
    try {
      this.pid = sessionStorage.getItem('hh-pid') ?? ''; this.key = sessionStorage.getItem('hh-key') ?? '';
      if (!this.pid) { this.pid = rid(20); this.key = rid(24); sessionStorage.setItem('hh-pid', this.pid); sessionStorage.setItem('hh-key', this.key); }
    } catch { this.pid = rid(20); this.key = rid(24); }
  }
  subscribe(f: Listener) { this.subs.add(f); return () => { this.subs.delete(f); }; }
  private emit() { this.subs.forEach((f) => f()); }

  connect(name: string) {
    this.name = name || this.name;
    if (this.es) return;
    this.closed = false;
    const url = `${BASE}/api/game/stream?pid=${this.pid}&key=${this.key}&name=${encodeURIComponent(this.name)}`;
    const es = new EventSource(url);
    this.es = es;
    es.onopen = () => { this.connected = true; this.reconnecting = false; this.emit(); };
    es.onerror = () => {
      this.connected = false; this.reconnecting = !this.closed; this.emit();
      if (es.readyState === EventSource.CLOSED && !this.closed) { this.es = null; setTimeout(() => this.connect(this.name), 1500); }
    };
    es.onmessage = (e) => {
      let m: S2C;
      try { m = JSON.parse(e.data); } catch { return; }
      switch (m.t) {
        case 'room': this.room = m.room; this.emit(); break;
        case 'err': this.lastError = { code: m.code, at: Date.now() }; this.emit(); break;
        case 'snap': this.snap = m.s; this.onSnap?.(m.s); break;
        case 'kicked': this.room = null; this.onKicked?.(); this.emit(); break;
        case 'rematch': this.onRematch?.(); break;
        default: break;
      }
    };
  }
  disconnect() { this.closed = true; this.es?.close(); this.es = null; this.connected = false; }

  async send(msg: C2S): Promise<boolean> {
    try {
      const r = await fetch(`${BASE}/api/game/send`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pid: this.pid, key: this.key, msg }), keepalive: msg.t !== 'in' });
      if (r.status === 410) { this.es?.close(); this.es = null; this.connect(this.name); return false; }
      return r.ok;
    } catch { return false; }
  }
}

let net: Net | null = null;
export function getNet(): Net { if (!net) net = new Net(); return net; }
