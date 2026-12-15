'use client';
import { useEffect, useRef, useState } from 'react';
import { PING_KINDS } from '../../shared/constants';
import { t } from '../../shared/strings';
import type { GameEngine, HudState } from '../game/engine';
import type { Settings } from '../game/settings';

/** Mobile controls: left joystick, right-side drag-to-look, action buttons. Pointer lock is desktop-only. */
export default function TouchControls({ engine, hud, settings, onMap, onMenu }: { engine: GameEngine; hud: HudState; settings: Settings; onMap: () => void; onMenu: () => void }) {
  const base = useRef<HTMLDivElement>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [pingMenu, setPingMenu] = useState(false);
  const [portrait, setPortrait] = useState(false);
  const joy = useRef<number | null>(null); const look = useRef<{ id: number; x: number; y: number } | null>(null);
  const S = 64 * settings.touchSize, op = settings.touchOpacity; const hunter = hud.role === 'hunter';
  const stealthOn = engine.input.stealthToggle;
  useEffect(() => { const f = () => setPortrait(window.innerHeight > window.innerWidth); f(); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);

  const joyMove = (e: React.PointerEvent) => {
    if (joy.current !== e.pointerId || !base.current) return;
    const r = base.current.getBoundingClientRect(); const R = r.width / 2;
    let dx = e.clientX - (r.left + R), dy = e.clientY - (r.top + R); const l = Math.hypot(dx, dy); if (l > R) { dx = (dx / l) * R; dy = (dy / l) * R; }
    setKnob({ x: dx, y: dy }); engine.input.touchMove = { x: dx / R, z: -dy / R };
  };
  const joyEnd = (e: React.PointerEvent) => { if (joy.current === e.pointerId) { joy.current = null; setKnob({ x: 0, y: 0 }); engine.input.touchMove = { x: 0, z: 0 }; } };
  const Btn = ({ x, y, label, down, up, active, size = S }: { x: number; y: number; label: string; down: () => void; up?: () => void; active?: boolean; size?: number }) => (
    <div className={`touch-btn ${active ? 'active' : ''}`} style={{ right: x, bottom: y, width: size, height: size, opacity: op, fontSize: Math.max(11, size / 4.6) }}
      onPointerDown={(e) => { e.preventDefault(); (e.target as HTMLElement).setPointerCapture?.(e.pointerId); down(); }}
      onPointerUp={() => up?.()} onPointerCancel={() => up?.()}>{label}</div>
  );
  return (
    <div className="fixed inset-0" style={{ pointerEvents: 'none', zIndex: 20 }}>
      {portrait && <div className="fixed top-14 left-1/2 -translate-x-1/2 box text-center px-3 py-2 rounded-xl font-bold" style={{ background: 'rgba(0,0,0,0.65)', color: '#fff', pointerEvents: 'none' }}>↻ {t('touch.rotate')}</div>}
      {/* look area */}
      <div className="absolute" style={{ left: '38%', top: 0, right: 0, bottom: 0, pointerEvents: 'auto', touchAction: 'none' }}
        onPointerDown={(e) => { if (!look.current) { look.current = { id: e.pointerId, x: e.clientX, y: e.clientY }; (e.target as HTMLElement).setPointerCapture?.(e.pointerId); } }}
        onPointerMove={(e) => { const l = look.current; if (l && l.id === e.pointerId) { engine.input.look((e.clientX - l.x) * 0.0055 * settings.sens, (e.clientY - l.y) * 0.0055 * settings.sens); l.x = e.clientX; l.y = e.clientY; } }}
        onPointerUp={(e) => { if (look.current?.id === e.pointerId) look.current = null; }} onPointerCancel={(e) => { if (look.current?.id === e.pointerId) look.current = null; }} />
      {/* joystick */}
      <div ref={base} className="absolute rounded-full" style={{ left: 24, bottom: 24, width: 140 * settings.touchSize, height: 140 * settings.touchSize, background: 'rgba(30,24,16,0.35)', border: '2px solid rgba(255,255,255,0.6)', opacity: Math.max(op, 0.4), pointerEvents: 'auto', touchAction: 'none' }}
        onPointerDown={(e) => { joy.current = e.pointerId; (e.target as HTMLElement).setPointerCapture?.(e.pointerId); joyMove(e); }} onPointerMove={joyMove} onPointerUp={joyEnd} onPointerCancel={joyEnd}>
        <div className="absolute rounded-full" style={{ width: 56 * settings.touchSize, height: 56 * settings.touchSize, left: '50%', top: '50%', marginLeft: -28 * settings.touchSize + knob.x, marginTop: -28 * settings.touchSize + knob.y, background: 'rgba(255,255,255,0.75)' }} />
      </div>
      {/* buttons */}
      <Btn x={24} y={90 * settings.touchSize + 30} label={t('touch.interact')} size={S * 1.25} down={() => engine.input.pressUse(true)} up={() => engine.input.pressUse(false)} />
      {hunter ? (
        <>
          <Btn x={24 + S * 1.5} y={24} label={t('touch.attack')} size={S * 1.3} down={() => engine.input.pressAttack()} />
          <Btn x={24 + S * 1.5} y={24 + S * 1.45} label={t('touch.trap')} down={() => engine.input.pressTrap()} />
        </>
      ) : (
        <>
          <Btn x={24 + S * 1.5} y={24} label={t('touch.bonus')} down={() => engine.input.pressBonus()} />
          <Btn x={24 + S * 1.5} y={24 + S * 1.2} label={t('touch.ping')} down={() => setPingMenu((v) => !v)} active={pingMenu} />
        </>
      )}
      <Btn x={24} y={24} label={t('touch.stealth')} down={() => { engine.input.toggleStealth(); }} active={stealthOn} />
      <div className="absolute" style={{ right: 12, top: 12, display: 'flex', gap: 8, pointerEvents: 'auto' }}>
        <button className="btn btn-sm" style={{ opacity: 0.85 }} onClick={onMap}>🗺 {t('touch.map')}</button>
        <button className="btn btn-sm" style={{ opacity: 0.85 }} onClick={onMenu}>☰ {t('touch.menu')}</button>
      </div>
      {pingMenu && !hunter && (
        <div className="absolute grid gap-2" style={{ right: 24 + S * 3.2, bottom: 24, pointerEvents: 'auto' }}>
          {PING_KINDS.map((k) => <button key={k} className="btn btn-sm" onClick={() => { engine.sendPing(k); setPingMenu(false); }}>{t(`ping.${k}`)}</button>)}
        </div>
      )}
    </div>
  );
}
