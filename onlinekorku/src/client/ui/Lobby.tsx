'use client';
import { useEffect, useMemo, useState } from 'react';
import { MAX_PLAYERS } from '../../shared/constants';
import type { RoomView } from '../../shared/protocol';
import { t } from '../../shared/strings';
import type { Net } from '../network/net';

export default function Lobby({ net, room }: { net: Net; room: RoomView }) {
  const [, tick] = useState(0);
  const [copied, setCopied] = useState('');
  const at = useMemo(() => performance.now(), [room]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 200); return () => clearInterval(i); }, []);
  const left = (v: number) => Math.max(0, v - (performance.now() - at) / 1000);
  const isHost = room.hostId === room.you;
  const me = room.slots.find((s) => s?.id === room.you);
  const link = typeof window !== 'undefined' ? `${window.location.origin}/?room=${room.code}` : '';
  const copy = async (what: 'code' | 'link') => {
    const txt = what === 'code' ? room.code : link;
    try { await navigator.clipboard.writeText(txt); } catch { const ta = document.createElement('textarea'); ta.value = txt; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
    setCopied(what); setTimeout(() => setCopied(''), 1500);
  };
  const cfg = (c: Parameters<Net['send']>[0]) => void net.send(c);
  const full = room.slots.filter(Boolean).length === MAX_PLAYERS;
  const picks = room.picks;
  const togglePick = (id: string) => {
    const need = room.mode === 'classic' ? 1 : 2;
    const next = picks.includes(id) ? picks.filter((p) => p !== id) : [...picks, id].slice(-need);
    cfg({ t: 'cfg', picks: next });
  };
  return (
    <div className="menu-bg">
      <div className="relative mx-auto p-3 md:p-6" style={{ maxWidth: 1040 }}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div className="title text-3xl md:text-4xl" style={{ color: '#fff' }}>{t('lobby.title')}</div>
          <button className="btn btn-red" onClick={() => cfg({ t: 'leave' })}>{t('lobby.leave')}</button>
        </div>
        {room.quickLeft > 0 && !full && (
          <div className="panel mb-3 flex flex-wrap items-center justify-between gap-3" style={{ background: '#fff3cf' }}>
            <b>{t('lobby.quickWait', { n: Math.ceil(left(room.quickLeft)) })}</b>
            <button className="btn btn-red btn-sm" onClick={() => cfg({ t: 'cancelQuick' })}>{t('lobby.quickCancel')}</button>
          </div>
        )}
        <div className="grid gap-3 md:grid-cols-5">
          <div className="md:col-span-3 grid gap-3">
            <div className="panel">
              <div className="flex flex-wrap items-center gap-3 mb-3">
                <div>
                  <span className="label">{t('lobby.code')}</span>
                  <div className="text-4xl font-black tracking-widest" style={{ fontFamily: 'ui-monospace, monospace' }}>{room.code}</div>
                </div>
                <div className="flex gap-2 ml-auto flex-wrap">
                  <button className="btn btn-sm" onClick={() => copy('code')}>{copied === 'code' ? t('lobby.copied') : t('lobby.copy')}</button>
                  <button className="btn btn-sm" onClick={() => copy('link')}>{copied === 'link' ? t('lobby.copied') : t('lobby.link')}</button>
                </div>
              </div>
              <div className="grid gap-2">
                {room.slots.map((s, i) => (
                  <div key={i} className="slot" style={{ borderColor: s ? s.color : undefined, opacity: s && !s.connected ? 0.55 : 1 }}>
                    {s ? (
                      <>
                        <div style={{ width: 16, height: 40, borderRadius: 8, background: s.color }} />
                        <div className="flex-1 min-w-0">
                          <div className="font-black text-lg" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {s.host && <span title={t('lobby.host')}>👑 </span>}{s.name}
                            {s.bot && <span className="chip" style={{ background: '#cfe3ff' }}>🤖 {t('lobby.bot')}</span>}
                            {s.id === room.you && <span className="chip">{t('lobby.you')}</span>}
                            {room.select === 'volunteer' && s.volunteer && <span className="chip" style={{ background: '#ffd9d4' }}>🗡</span>}
                            {picks.includes(s.id) && <span className="chip" style={{ background: '#ffd9d4' }}>🗡 {t('lobby.picked')}</span>}
                          </div>
                          <div className="text-sm font-bold" style={{ color: !s.connected ? '#b03030' : s.ready ? '#1f9d5a' : '#8a6a3a' }}>
                            {!s.connected ? t('lobby.offline') : s.ready ? `✔ ${t('lobby.readyState')}` : t('lobby.notReadyState')}
                          </div>
                        </div>
                        {isHost && s.id !== room.you && (
                          <div className="flex gap-1 flex-wrap justify-end">
                            {room.select === 'host' && !room.isPublic && <button className={`btn btn-sm ${picks.includes(s.id) ? 'btn-primary' : ''}`} onClick={() => togglePick(s.id)}>{t('lobby.pick')}</button>}
                            <button className="btn btn-sm btn-red" onClick={() => cfg({ t: s.bot ? 'removeBot' : 'kick', id: s.id })}>{s.bot ? t('lobby.removeBot') : t('lobby.kick')}</button>
                          </div>
                        )}
                        {isHost && s.id === room.you && room.select === 'host' && !room.isPublic && <button className={`btn btn-sm ${picks.includes(s.id) ? 'btn-primary' : ''}`} onClick={() => togglePick(s.id)}>{t('lobby.pick')}</button>}
                      </>
                    ) : <div className="font-bold opacity-60">{t('lobby.empty')} #{i + 1}</div>}
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-2 mt-3">
                {isHost && !room.isPublic && <button className="btn btn-sm" disabled={full} onClick={() => cfg({ t: 'addBot' })}>🤖 {t('lobby.addBot')}</button>}
                {room.select === 'volunteer' && me && <label className="flex items-center gap-2 font-bold cursor-pointer"><input type="checkbox" className="w-5 h-5" checked={me.volunteer} onChange={(e) => cfg({ t: 'volunteer', v: e.target.checked })} /> {t('lobby.volunteer')}</label>}
                <button className={`btn ml-auto ${me?.ready ? '' : 'btn-green'}`} onClick={() => cfg({ t: 'ready', v: !me?.ready })}>{me?.ready ? t('lobby.unready') : t('lobby.ready')}</button>
              </div>
              <div className="mt-3 text-center font-black text-lg" style={{ color: room.phase === 'countdown' ? '#c0392b' : '#6a4a22' }}>
                {room.phase === 'countdown' ? t('lobby.startIn', { n: Math.ceil(left(room.countdown)) }) : t('lobby.waitFill')}
              </div>
            </div>
          </div>
          <div className="md:col-span-2 grid gap-3 content-start">
            <div className="panel">
              <h3 className="font-black mb-2">{t('lobby.rulesTitle')}</h3>
              <span className="label">{t('lobby.mode')}</span>
              <div className="grid gap-2 mb-3">
                {(['classic', 'double'] as const).map((m) => (
                  <button key={m} className={`btn btn-sm text-left ${room.mode === m ? 'btn-primary' : ''}`} disabled={!isHost} onClick={() => cfg({ t: 'cfg', mode: m })}>{t(`lobby.mode.${m}`)}</button>
                ))}
              </div>
              <span className="label">{t('lobby.select')}</span>
              <div className="flex flex-wrap gap-2 mb-3">
                {(['random', 'volunteer', 'host'] as const).filter((m) => !(m === 'host' && room.isPublic)).map((m) => (
                  <button key={m} className={`btn btn-sm ${room.select === m ? 'btn-primary' : ''}`} disabled={!isHost} onClick={() => cfg({ t: 'cfg', select: m })}>{t(`lobby.sel.${m}`)}</button>
                ))}
              </div>
              {!room.isPublic && (
                <label className="block mb-2">
                  <span className="label">{t('lobby.lives')}: {room.lives}</span>
                  <input type="range" min={1} max={5} step={1} value={room.lives} disabled={!isHost} onChange={(e) => cfg({ t: 'cfg', lives: Number(e.target.value) })} />
                </label>
              )}
              {!isHost && <p className="text-xs font-semibold" style={{ color: '#7a4a10' }}>{t('lobby.hostOnly')}</p>}
              <p className="text-sm font-semibold mt-2">{t(`lobby.rules.${room.mode}`)}</p>
              <p className="text-sm mt-2">{t('lobby.rules.common')}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
