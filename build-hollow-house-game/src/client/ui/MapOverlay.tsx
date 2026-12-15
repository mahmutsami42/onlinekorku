'use client';
import { useEffect, useRef, useState } from 'react';
import { BOUND } from '../../shared/constants';
import { getMap } from '../../shared/map';
import { HOUSE, LAKE, ROADS } from '../../shared/terrain';
import { t } from '../../shared/strings';
import type { HudState } from '../game/engine';

type Tab = '0' | '1' | '2' | '3' | 'out';
const TABS: Tab[] = ['0', '1', '2', '3', 'out'];
const TAB_KEY: Record<Tab, string> = { '0': 'map.basement', '1': 'map.ground', '2': 'map.upper', '3': 'map.attic', out: 'map.outdoor' };

function draw(c: HTMLCanvasElement, tab: Tab, hud: HudState) {
  const ctx = c.getContext('2d')!; const W = c.width, H = c.height; const map = getMap();
  ctx.fillStyle = '#f3e7c9'; ctx.fillRect(0, 0, W, H);
  const outdoor = tab === 'out';
  const ext = outdoor ? { x0: -BOUND, z0: -BOUND, x1: BOUND, z1: BOUND } : { x0: HOUSE.x0 - 2, z0: HOUSE.z0 - 2, x1: HOUSE.x1 + 2, z1: HOUSE.z1 + 2 };
  const sc = Math.min(W / (ext.x1 - ext.x0), H / (ext.z1 - ext.z0)); const ox = (W - sc * (ext.x1 - ext.x0)) / 2, oz = (H - sc * (ext.z1 - ext.z0)) / 2;
  const X = (x: number) => ox + (x - ext.x0) * sc, Z = (z: number) => oz + (z - ext.z0) * sc;
  if (outdoor) {
    ctx.fillStyle = '#bfe08a'; ctx.fillRect(X(-BOUND), Z(-BOUND), sc * BOUND * 2, sc * BOUND * 2);
    ctx.fillStyle = '#7fc4e8'; ctx.beginPath(); ctx.arc(X(LAKE.x), Z(LAKE.z), LAKE.r * sc, 0, 7); ctx.fill();
    ctx.strokeStyle = '#d6c08a'; ctx.lineWidth = 3; for (const r of ROADS) { ctx.beginPath(); r.pts.forEach(([x, z], i) => (i ? ctx.lineTo(X(x), Z(z)) : ctx.moveTo(X(x), Z(z)))); ctx.stroke(); }
    ctx.fillStyle = '#8a6a48'; for (const s of map.structures) { if (s.kind === 'dock' || s.kind === 'windmill') continue; ctx.fillRect(X(s.x - s.w / 2), Z(s.z - s.d / 2), s.w * sc, s.d * sc); }
    ctx.fillStyle = '#6a4a2a'; ctx.fillRect(X(HOUSE.x0), Z(HOUSE.z0), (HOUSE.x1 - HOUSE.x0) * sc, (HOUSE.z1 - HOUSE.z0) * sc);
  } else {
    for (const r of map.rooms.filter((q) => String(q.level) === tab)) {
      ctx.fillStyle = r.floor === 'carpet' ? '#e9cf9a' : r.floor === 'tile' ? '#e4eef0' : r.floor === 'concrete' ? '#d6d2c8' : '#efdcb2';
      ctx.fillRect(X(r.x0), Z(r.z0), (r.x1 - r.x0) * sc, (r.z1 - r.z0) * sc);
      ctx.fillStyle = '#5a3a1a'; ctx.font = `bold ${Math.max(10, sc * 0.9)}px system-ui`; ctx.textAlign = 'center';
      ctx.fillText(t(`room.${r.id}`), X((r.x0 + r.x1) / 2), Z((r.z0 + r.z1) / 2));
    }
    ctx.strokeStyle = '#4a3016'; ctx.lineWidth = Math.max(2, sc * 0.3);
    for (const w of map.walls.filter((q) => String(q.level) === tab && q.style !== 'fence')) {
      const ops = [...w.openings].sort((a, b) => a.a - b.a); let cur = w.a;
      const seg = (a: number, b: number) => { if (b - a < 0.05) return; ctx.beginPath(); if (w.axis === 'x') { ctx.moveTo(X(a), Z(w.c)); ctx.lineTo(X(b), Z(w.c)); } else { ctx.moveTo(X(w.c), Z(a)); ctx.lineTo(X(w.c), Z(b)); } ctx.stroke(); };
      for (const o of ops) { seg(cur, o.a); if (o.kind === 'w') { ctx.save(); ctx.strokeStyle = '#7fc4e8'; seg(o.a, o.b); ctx.restore(); } cur = o.b; }
      seg(cur, w.b);
    }
    ctx.fillStyle = 'rgba(120,80,30,0.45)'; for (const s of map.stairs) if (s.lvA === Number(tab) || s.lvB === Number(tab)) ctx.fillRect(X(s.x0), Z(s.z0), (s.x1 - s.x0) * sc, (s.z1 - s.z0) * sc);
  }
  const snap = hud.snap; if (!snap) return;
  if (hud.role === 'hunter') {
    for (const n of snap.noise) {
      if (!outdoor && String(n.level) !== tab) continue; if (outdoor && n.level !== 1) continue;
      const k = 1 - n.age / n.ttl; const r = (1.6 + n.size * 1.6) * sc * (outdoor ? 3 : 1);
      ctx.fillStyle = `rgba(255,80,40,${0.15 + 0.45 * k})`; ctx.beginPath(); ctx.arc(X(n.x), Z(n.z), Math.max(6, r), 0, 7); ctx.fill();
      ctx.strokeStyle = `rgba(160,20,0,${0.3 + 0.6 * k})`; ctx.lineWidth = 2; ctx.stroke();
    }
    for (const tr of snap.traps) { if ((!outdoor && String(tr.level) !== tab) || (outdoor && tr.level !== 1)) continue; ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(X(tr.x), Z(tr.z), Math.max(5, sc * 0.6), 0, 7); ctx.fill(); ctx.fillStyle = '#fff'; ctx.font = 'bold 11px system-ui'; ctx.fillText('T', X(tr.x), Z(tr.z) + 4); }
  }
  // own arrow only (never teammates / hunters / items)
  if ((outdoor || String(hud.pos.level) === tab) && (hud.role === 'survivor' || true)) {
    const x = X(hud.pos.x), z = Z(hud.pos.z), a = -hud.pos.yaw;
    ctx.save(); ctx.translate(x, z); ctx.rotate(-a + Math.PI); ctx.fillStyle = '#2d8cff'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(8, 9); ctx.lineTo(0, 5); ctx.lineTo(-8, 9); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
  }
}

export default function MapOverlay({ hud, onClose }: { hud: HudState; onClose: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [tab, setTab] = useState<Tab>(String(hud.pos.level) as Tab);
  useEffect(() => { const c = ref.current; if (c) draw(c, tab, hud); });
  const front = hud.snap?.front, car = hud.snap?.car;
  const L = (ok: boolean, s: string) => <li style={{ opacity: ok ? 0.6 : 1 }}>{ok ? '✅' : '⬜'} {s}</li>;
  return (
    <div className="fixed inset-0 z-30 grid place-items-center p-2" style={{ background: 'rgba(20,14,6,0.55)', pointerEvents: 'auto' }}>
      <div className="panel w-full" style={{ maxWidth: 980, color: '#2a2118' }}>
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <h2 className="font-black text-xl m-0 mr-3">{t('map.title')}</h2>
          {TABS.map((k) => <button key={k} className={`btn btn-sm ${tab === k ? 'btn-primary' : ''}`} onClick={() => setTab(k)}>{t(TAB_KEY[k])}</button>)}
          <button className="btn btn-sm ml-auto" onClick={onClose}>{t('map.close')}</button>
        </div>
        <div className="flex flex-col md:flex-row gap-3">
          <canvas ref={ref} width={720} height={560} style={{ width: '100%', maxHeight: '68vh', borderRadius: 12, border: '2px solid #c9b07a', flex: 1, objectFit: 'contain', minWidth: 0 }} />
          <div style={{ minWidth: 230 }}>
            <p className="text-sm font-semibold">{hud.role === 'hunter' ? t('map.hunterHint') : t('map.survivorHint')}</p>
            {hud.role === 'survivor' && (
              <>
                <h3 className="font-black mt-2">{t('obj.title')}</h3>
                <ul className="list-none p-0 text-sm font-semibold grid gap-1">
                  <li className="font-black">{t('hud.frontDoor')}</li>
                  {L(!!front?.cut, t('obj.front1'))}{L(!!front?.unlocked, t('obj.front2'))}
                  <li className="font-black mt-1">{t('hud.garageCar')}</li>
                  {L(!!car?.fuel, t('obj.car1'))}{L(!!car?.started, t('obj.car2'))}
                  <li className="mt-1">🚪 {t('obj.exit')}</li>
                </ul>
              </>
            )}
            <div className="flex items-center gap-2 mt-3 text-sm font-bold"><span style={{ color: '#2d8cff' }}>▲</span> {t('map.you')}</div>
            {hud.role === 'hunter' && <div className="text-sm font-bold mt-1"><span style={{ color: '#d0301a' }}>●</span> {t('map.noise')} · <span>T</span> {t('map.trap')}</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
