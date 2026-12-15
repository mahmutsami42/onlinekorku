'use client';
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ROOM_CODE_ALPHABET } from '../../shared/constants';
import { t } from '../../shared/strings';
import { getAudio } from '../audio/audio';
import { GameEngine, type HudState } from '../game/engine';
import { getSettings, updateSettings } from '../game/settings';
import { getNet, type Net } from '../network/net';
import Hud, { type ToastItem } from './Hud';
import Lobby from './Lobby';
import MapOverlay from './MapOverlay';
import ResultsScreen from './Results';
import SettingsPanel, { useSettings } from './SettingsPanel';
import TouchControls from './Touch';

let toastId = 1;

function useNetState(net: Net) {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => net.subscribe(force), [net]);
}

function HouseArt() {
  return (
    <svg className="house-art" viewBox="0 0 560 260" aria-hidden>
      <polygon points="60,110 280,20 500,110" fill="#a8452f" stroke="#6a2a1a" strokeWidth="4" />
      <rect x="80" y="110" width="400" height="130" fill="#c99a62" stroke="#6a4a22" strokeWidth="4" />
      {[0, 1, 2, 3].map((i) => <rect key={i} x={110 + i * 95} y="130" width="50" height="40" fill="#cfe8f2" stroke="#6a4a22" strokeWidth="3" />)}
      {[0, 1, 2].map((i) => <rect key={i} x={140 + i * 95} y="185" width="40" height="55" fill={i === 1 ? '#3f6b4a' : '#8a6a48'} stroke="#4a3016" strokeWidth="3" />)}
      <rect x="400" y="55" width="26" height="55" fill="#8a6a50" />
    </svg>
  );
}

export default function App() {
  const net = useMemo(() => getNet(), []);
  useNetState(net);
  const settings = useSettings();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [view, setView] = useState<'main' | 'join' | 'howto' | 'settings'>('main');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const room = net.room;

  useEffect(() => {
    const s = getSettings();
    const n = s.name || `Oyuncu${Math.floor(Math.random() * 900 + 100)}`;
    setName(n); net.connect(n);
    const q = new URLSearchParams(window.location.search).get('room');
    if (q) { setCode(q.toUpperCase().slice(0, 5)); setView('join'); }
    net.onKicked = () => setErr(t('err.kicked'));
    document.body.classList.toggle('reduce-motion', s.reduceMotion);
    return () => { net.onKicked = null; };
  }, [net]);
  useEffect(() => { document.body.classList.toggle('reduce-motion', settings.reduceMotion); }, [settings.reduceMotion]);
  useEffect(() => {
    if (net.lastError) { const k = `err.${net.lastError.code}`; const s = t(k); setErr(s === k ? t('err.generic') : s); setBusy(false); const id = setTimeout(() => setErr(null), 4500); return () => clearTimeout(id); }
  }, [net.lastError]);
  useEffect(() => { if (room) setBusy(false); }, [room]);

  const cleanName = () => { const n = name.trim() || 'Oyuncu'; updateSettings({ name: n }); return n; };
  const startAudio = () => { void getAudio().init(getSettings()); };
  const act = async (kind: 'create' | 'solo' | 'quick' | 'join') => {
    startAudio(); setBusy(true); setErr(null);
    const n = cleanName();
    if (!net.connected) { net.connect(n); await new Promise((r) => setTimeout(r, 600)); }
    const ok = kind === 'create' ? await net.send({ t: 'create', name: n }) : kind === 'solo' ? await net.send({ t: 'create', name: n, solo: true })
      : kind === 'quick' ? await net.send({ t: 'quick', name: n }) : await net.send({ t: 'join', name: n, code });
    if (!ok) { setErr(t('conn.failed')); setBusy(false); }
    setTimeout(() => setBusy(false), 1500);
  };

  // ---------------------------------------------------------------- screens
  if (room && (room.phase === 'lobby' || room.phase === 'countdown')) return <><Lobby net={net} room={room} /><ErrBar err={err} net={net} /></>;
  if (room && room.phase === 'roles') return <RolesScreen net={net} />;
  if (room && (room.phase === 'playing' || room.phase === 'results')) return <><GameScreen net={net} /><ErrBar err={err} net={net} /></>;

  return (
    <div className="menu-bg">
      <HouseArt />
      <div className="relative mx-auto flex flex-col items-center px-4" style={{ maxWidth: 560, minHeight: '100%', paddingTop: 'max(3vh, 12px)' }}>
        <div className="text-center mb-4">
          <div className="title text-5xl md:text-7xl" style={{ color: '#fff7e0', lineHeight: 1 }}>{t('app.title')}</div>
          <div className="title text-xl md:text-3xl" style={{ color: '#ffd47a' }}>{t('app.subtitle')}</div>
          <p className="font-bold mt-2" style={{ color: '#3a2a12' }}>{t('app.tagline')}</p>
        </div>
        <div className="panel w-full">
          <label className="label" htmlFor="nm">{t('menu.name')}</label>
          <input id="nm" className="field mb-3" value={name} maxLength={16} placeholder={t('menu.namePh')} onChange={(e) => setName(e.target.value)} onBlur={cleanName} />
          {view === 'main' && (
            <div className="grid gap-2">
              <button className="btn btn-primary" disabled={busy} onClick={() => act('create')}>🏠 {t('menu.create')}</button>
              <button className="btn" disabled={busy} onClick={() => setView('join')}>🔑 {t('menu.join')}</button>
              <button className="btn btn-green" disabled={busy} onClick={() => act('quick')}>⚡ {t('menu.quick')}</button>
              <button className="btn" disabled={busy} onClick={() => act('solo')}>🤖 {t('menu.solo')}</button>
              <div className="grid grid-cols-2 gap-2">
                <button className="btn" onClick={() => setView('howto')}>❓ {t('menu.howto')}</button>
                <button className="btn" onClick={() => setView('settings')}>⚙ {t('menu.settings')}</button>
              </div>
            </div>
          )}
          {view === 'join' && (
            <div className="grid gap-2">
              <label className="label" htmlFor="cd">{t('menu.code')}</label>
              <input id="cd" className="field text-center tracking-widest font-black" style={{ fontSize: 28, letterSpacing: '0.3em' }} value={code} maxLength={5} placeholder="ABCDE" autoCapitalize="characters" autoComplete="off"
                onChange={(e) => setCode(e.target.value.toUpperCase().split('').filter((c) => ROOM_CODE_ALPHABET.includes(c)).join('').slice(0, 5))} onKeyDown={(e) => e.key === 'Enter' && code.length === 5 && act('join')} />
              <button className="btn btn-primary" disabled={busy || code.length < 5} onClick={() => act('join')}>{t('menu.joinGo')}</button>
              <button className="btn" onClick={() => setView('main')}>{t('menu.back')}</button>
            </div>
          )}
          {view === 'howto' && (
            <div>
              <h3 className="font-black text-xl mb-2">{t('howto.title')}</h3>
              <ul className="grid gap-1 text-sm font-semibold pl-4 list-disc">{[1, 2, 3, 4, 5, 6].map((i) => <li key={i}>{t(`howto.${i}`)}</li>)}</ul>
              <p className="text-sm mt-2 font-bold">{t('howto.keys')}</p>
              <button className="btn w-full mt-3" onClick={() => setView('main')}>{t('menu.back')}</button>
            </div>
          )}
          {err && <div className="mt-3 p-2 rounded-lg font-bold" style={{ background: '#ffd9d4', color: '#7a1a10' }}>⚠ {err}</div>}
          <div className="mt-3 text-xs font-bold flex items-center justify-between" style={{ color: net.connected ? '#1f9d5a' : '#b03030' }}>
            <span>● {net.connected ? t('conn.ok') : net.reconnecting ? t('conn.lost') : t('menu.connecting')}</span>
            <span style={{ color: '#7a5a2a' }}>{t('menu.audioNote')}</span>
          </div>
        </div>
        <div className="flex-1" />
        <footer className="relative text-center font-bold py-4 mt-6" style={{ color: '#2a2118' }}>{t('menu.credit')}</footer>
      </div>
      {view === 'settings' && <SettingsPanel onClose={() => setView('main')} />}
    </div>
  );
}

function ErrBar({ err, net }: { err: string | null; net: Net }) {
  const msg = err ?? (!net.connected ? (net.reconnecting ? t('conn.lost') : null) : null);
  if (!msg) return null;
  return <div className="fixed left-1/2 -translate-x-1/2 z-50 box font-black px-4 py-2 rounded-xl" style={{ top: 10, background: 'rgba(160,30,20,0.9)', color: '#fff' }}>⚠ {msg}</div>;
}

function RolesScreen({ net }: { net: Net }) {
  const room = net.room!; const [, tick] = useState(0);
  const at = useMemo(() => performance.now(), [room]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 200); return () => clearInterval(i); }, []);
  const me = room.slots.find((s) => s?.id === room.you);
  const hunter = me?.role === 'hunter';
  const left = Math.max(0, room.countdown - (performance.now() - at) / 1000);
  return (
    <div className="fixed inset-0 grid place-items-center" style={{ background: hunter ? 'radial-gradient(circle,#8a2a1a,#3a0f08)' : 'radial-gradient(circle,#4aa8ff,#1c5aa8)', color: '#fff' }}>
      <div className="text-center px-4">
        <div className="font-bold text-xl opacity-90">{t('roles.title')}</div>
        <div className="font-bold mt-4">{t('roles.you')}</div>
        <div className="title text-5xl md:text-8xl">{hunter ? t('roles.hunter') : t('roles.survivor')}</div>
        {hunter && <div className="title text-3xl mt-1" style={{ color: '#ffd47a' }}>{t(`hunter.${me?.hk ?? 'warden'}`)}</div>}
        <p className="text-xl font-bold mt-3">{hunter ? t('roles.hunterHint') : t('roles.survivorHint')}</p>
        <div className="grid gap-2 mt-6 mx-auto" style={{ maxWidth: 360 }}>
          {room.slots.map((s) => s && <div key={s.id} className="slot" style={{ color: '#2a2118' }}><div style={{ width: 12, height: 28, borderRadius: 6, background: s.color }} /><b className="flex-1 text-left">{s.name}{s.bot ? ' 🤖' : ''}</b><span className="font-black">{s.role === 'hunter' ? `🗡 ${t(`hunter.${s.hk ?? 'warden'}`)}` : t('roles.survivor')}</span></div>)}
        </div>
        <div className="mt-4 text-2xl font-black">{Math.ceil(left)}</div>
      </div>
    </div>
  );
}

function GameScreen({ net }: { net: Net }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const [hud, setHud] = useState<HudState | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [mapOpen, setMapOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const settings = useSettings();

  useEffect(() => {
    let eng: GameEngine;
    void getAudio().init(getSettings());
    try { eng = new GameEngine(canvasRef.current!, net); } catch (e) { setFail(e instanceof Error ? e.message : String(e)); return; }
    engineRef.current = eng;
    eng.onHud = setHud;
    eng.onToast = (text, tone) => setToasts((l) => [...l.slice(-5), { id: ++toastId, text, tone, until: Date.now() + 3600 }]);
    eng.onEscape = () => setSettingsOpen(true);
    eng.onMapToggle = () => setMapOpen(eng.input.mapHeld);
    net.onSnap = (s) => eng.handleSnap(s);
    if (net.snap) eng.handleSnap(net.snap);
    eng.start();
    const iv = setInterval(() => setToasts((l) => l.filter((x) => x.until > Date.now())), 400);
    return () => { clearInterval(iv); net.onSnap = null; eng.stop(); engineRef.current = null; };
  }, [net]);
  useEffect(() => { engineRef.current?.applySettings(settings); }, [settings]);

  const leave = () => { void net.send({ t: 'leave' }); };
  const eng = engineRef.current;
  const results = hud?.snap?.results;
  if (fail) return <div className="menu-bg grid place-items-center p-4"><div className="panel text-center"><h2 className="font-black text-xl mb-2">WebGL</h2><p>{fail}</p><button className="btn mt-3" onClick={leave}>{t('res.menu')}</button></div></div>;
  return (
    <>
      <canvas ref={canvasRef} className="game" tabIndex={0} />
      {hud && eng && <Hud hud={hud} toasts={toasts} engine={eng} settings={settings} />}
      {hud && eng && hud.touch && !results && <TouchControls engine={eng} hud={hud} settings={settings} onMap={() => setMapOpen((m) => !m)} onMenu={() => setSettingsOpen(true)} />}
      {hud && mapOpen && !results && <MapOverlay hud={hud} onClose={() => setMapOpen(false)} />}
      {settingsOpen && <SettingsPanel inGame onClose={() => { setSettingsOpen(false); engineRef.current?.input.request(); }} onLeave={leave} />}
      {results && <ResultsScreen r={results} you={net.pid} onRematch={() => void net.send({ t: 'rematch' })} onMenu={leave} />}
    </>
  );
}
