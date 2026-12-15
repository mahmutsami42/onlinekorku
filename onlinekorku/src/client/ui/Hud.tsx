'use client';
import { MATCH_S, PING_KINDS, type BonusKind, type ItemKind } from '../../shared/constants';
import { t } from '../../shared/strings';
import type { GameEngine, HudState } from '../game/engine';
import type { Settings } from '../game/settings';

export interface ToastItem { id: number; text: string; tone: string; until: number }
const ICON: Record<string, string> = { bolt: '✂️', frontKey: '🗝️', fuel: '⛽', carKey: '🔑', freeze: '❄️', flash: '⚡' };
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export default function Hud({ hud, toasts, engine, settings }: { hud: HudState; toasts: ToastItem[]; engine: GameEngine; settings: Settings }) {
  const s = hud.snap;
  if (!s) return <div className="hud grid place-items-center text-2xl font-black">{t('loading')}</div>;
  const y = s.you; const hunter = hud.role === 'hunter';
  const buff = y.buffLeft > 0; const frozen = y.freezeLeft > 0; const blind = y.blindLeft > 0;
  const fx = settings.reduceFx ? 0.5 : 1;
  const whiteout = blind ? Math.min(1, (y.blindLeft / 5) * 1.3) * (settings.reduceFx ? 0.55 : 1) : 0;
  const huntBegins = s.phase === 'running' && MATCH_S - s.timeLeft < 3.5;
  const danger = !hunter && y.st === 'alive' ? y.danger : 0;
  const roster = s.roster.filter((r) => r.role === 'survivor');
  const slotName = (k: string) => t(`item.${k}`);
  const promptText = hud.prompt && y.st === 'alive' ? t(`prompt.${hud.prompt.kind}`) : null;
  const sw = typeof window !== 'undefined' ? window.innerWidth : 1000;
  const compact = sw < 700;

  return (
    <div className={`hud ${settings.reduceMotion ? 'reduce-motion' : ''}`}>
      {/* screen-edge effects */}
      {buff && <div className="edge edge-shield" style={{ opacity: (y.buffLeft < 1 ? y.buffLeft : 1) * fx * 0.9 }} />}
      {danger > 0 && <div className="edge edge-danger" style={{ opacity: [0, 0.4, 0.7, 1][danger] * (settings.reduceMotion ? 0.7 : 1), animationDuration: `${[1, 1.1, 0.75, 0.45][danger]}s` }} />}
      {frozen && <div className="edge frost" style={{ opacity: fx }} />}
      {whiteout > 0 && <div className="edge" style={{ background: '#fff', opacity: whiteout }} />}
      {hud.oob && <div className="edge" style={{ boxShadow: 'inset 0 0 120px 30px rgba(255,160,0,0.5)' }} />}

      {/* top bar */}
      <div className="absolute left-0 right-0 flex justify-between items-start p-2 gap-2" style={{ top: 'env(safe-area-inset-top)' }}>
        <div className="box" style={{ minWidth: compact ? 0 : 190 }}>
          {roster.map((r) => (
            <div key={r.id} className="flex items-center gap-2 text-sm font-bold" style={{ opacity: r.st === 'elim' || r.st === 'esc' ? 0.55 : 1 }}>
              <span style={{ width: 10, height: 10, borderRadius: 9, background: r.color, display: 'inline-block' }} />
              <span style={{ maxWidth: 90, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
              <span>{r.st === 'esc' ? '🚪' : r.st === 'elim' ? '💀' : '❤'.repeat(Math.max(0, r.lives))}</span>
            </div>
          ))}
        </div>
        <div className="box text-center">
          <div className="text-xs font-bold opacity-80">{t('hud.time')}</div>
          <div className="text-2xl font-black" style={{ fontVariantNumeric: 'tabular-nums' }}>{fmt(s.timeLeft)}</div>
        </div>
        <div className="box text-right text-sm font-bold">
          <div>🚪 {t('hud.escaped')}: {s.escaped}/{s.need}</div>
          <div className="opacity-80">{hunter ? t(`hunter.${hud.hk ?? 'warden'}`) : t('roles.survivor')}</div>
        </div>
      </div>

      {/* phase banner */}
      {s.phase === 'freeze' && (
        <div className="absolute left-1/2 -translate-x-1/2 text-center" style={{ top: '16%' }}>
          <div className="box text-2xl md:text-4xl font-black" style={{ background: 'rgba(120,20,10,0.6)' }}>
            {hunter ? t('hud.hunterFreeIn', { n: Math.ceil(s.freezeLeft) }) : t('hud.survFree', { n: Math.ceil(s.freezeLeft) })}
          </div>
        </div>
      )}
      {huntBegins && <div className="absolute left-1/2 -translate-x-1/2 text-4xl font-black" style={{ top: '18%', color: '#ffcf5a' }}>{t('hud.huntBegins')}</div>}
      {danger > 0 && <div className="absolute left-1/2 -translate-x-1/2 font-black text-xl" style={{ top: '27%', color: ['', '#ffe08a', '#ffa05a', '#ff5a4a'][danger] }}>{t(`hud.danger${danger}`)}</div>}
      {hud.oob && <div className="absolute left-1/2 -translate-x-1/2 box font-black text-xl" style={{ top: '22%', background: 'rgba(160,80,0,0.75)' }}>⚠ {t('hud.outOfBounds')}</div>}

      {/* crosshair + prompt */}
      {y.st === 'alive' && <div className="absolute" style={{ left: '50%', top: '50%', width: 6, height: 6, marginLeft: -3, marginTop: -3, borderRadius: 6, background: 'rgba(255,255,255,0.85)', boxShadow: '0 0 4px #000' }} />}
      {promptText && !y.action && (
        <div className="absolute left-1/2 -translate-x-1/2 box font-black text-lg text-center" style={{ top: '58%', maxWidth: '86vw' }}>
          {hud.prompt && hud.prompt.kind === 'pickup' ? `${promptText}` : promptText}
        </div>
      )}
      {y.action && (
        <div className="absolute left-1/2 -translate-x-1/2 box text-center" style={{ top: '58%', width: 260 }}>
          <div className="font-bold text-sm mb-1">{t(`prompt.${y.action.kind}`)}</div>
          <div className="bar"><i style={{ width: `${Math.round(y.action.p * 100)}%` }} /></div>
        </div>
      )}
      {y.travelP !== undefined && <div className="absolute left-1/2 -translate-x-1/2 box font-black" style={{ top: '58%' }}>{t('hud.travel')}</div>}
      {s.car.started && s.car.window > 0 && <div className="absolute left-1/2 -translate-x-1/2 box font-black text-xl" style={{ top: '34%', background: 'rgba(30,110,60,0.75)' }}>🚗 {t('hud.boardNow', { n: Math.ceil(s.car.window) })}</div>}

      {/* toasts */}
      <div className="absolute flex flex-col gap-1 items-center" style={{ left: '50%', transform: 'translateX(-50%)', top: '9%', pointerEvents: 'none' }}>
        {toasts.slice(-4).map((x) => (
          <div key={x.id} className="toast box font-bold text-sm" style={{ background: x.tone === 'bad' ? 'rgba(150,30,20,0.75)' : x.tone === 'good' ? 'rgba(20,110,60,0.75)' : x.tone === 'warn' ? 'rgba(150,100,10,0.75)' : undefined }}>{x.text}</div>
        ))}
      </div>
      {hud.caption && <div className="absolute left-1/2 -translate-x-1/2 box text-sm font-semibold" style={{ bottom: '18%', background: 'rgba(0,0,0,0.7)' }}>🔊 {hud.caption}</div>}

      {/* bottom-left: effects */}
      <div className="absolute flex flex-col gap-1" style={{ left: 12, bottom: hud.touch ? 190 : 12 }}>
        {buff && (
          <>
            <div className="box text-sm font-black" style={{ background: 'rgba(20,110,150,0.7)' }}>⚡ {t('hud.speedBuff')}: {y.buffLeft.toFixed(1)}s</div>
            <div className="box text-sm font-black" style={{ background: 'rgba(20,110,150,0.7)' }}>🛡 {t('hud.shield')}: {y.buffLeft.toFixed(1)}s</div>
          </>
        )}
        {y.slowLeft > 0 && <div className="box text-sm font-black" style={{ background: 'rgba(150,90,10,0.75)' }}>🪤 {t('hud.slowed')} {y.slowLeft.toFixed(1)}s</div>}
        {frozen && <div className="box text-sm font-black" style={{ background: 'rgba(40,120,190,0.8)' }}>❄ {t('hud.frozen')} {y.freezeLeft.toFixed(1)}s</div>}
        {blind && <div className="box text-sm font-black">☀ {t('hud.blind')} {y.blindLeft.toFixed(1)}s</div>}
        {hunter && y.immuneLeft > 0 && <div className="box text-xs font-bold">🛡 {t('hud.immune', { n: Math.ceil(y.immuneLeft) })}</div>}
        {y.st === 'alive' && !hunter && (
          <div className="box">
            <div className="text-sm font-black mb-1">{t('hud.lives')}: {'❤'.repeat(Math.max(0, y.lives))}</div>
            <div className="flex gap-2 click">
              {[0, 1].map((i) => (
                <button key={i} className="btn btn-sm" style={{ width: 64, background: y.inv[i] ? '#fff3cf' : 'rgba(255,255,255,0.25)', color: '#2a2118' }} title={y.inv[i] ? `${slotName(y.inv[i])} (${t('hud.drop')}: ${i === 0 ? 'X' : 'Z'})` : t('item.none')} onClick={() => y.inv[i] && engine.drop(i)}>
                  <div style={{ fontSize: 20 }}>{y.inv[i] ? ICON[y.inv[i]] : '▫'}</div>
                  <div style={{ fontSize: 9, lineHeight: 1 }}>{y.inv[i] ? slotName(y.inv[i] as ItemKind) : '—'}</div>
                </button>
              ))}
              <button className="btn btn-sm" style={{ width: 64, background: y.bonus ? '#d6f1ff' : 'rgba(255,255,255,0.25)', color: '#2a2118' }} title={t('hud.bonus') + ' (Q)'} onClick={() => y.bonus && engine.input.pressBonus()}>
                <div style={{ fontSize: 20 }}>{y.bonus ? ICON[y.bonus] : '▫'}</div>
                <div style={{ fontSize: 9, lineHeight: 1 }}>{y.bonus ? `Q · ${slotName(y.bonus as BonusKind)}` : 'Q'}</div>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* bottom-right: hunter status */}
      {hunter && (
        <div className="absolute box" style={{ right: 12, bottom: hud.touch ? 200 : 12, minWidth: 180 }}>
          <div className="text-sm font-black">🪤 {t('hud.trap')} (T): {y.trapCd > 0 ? `${Math.ceil(y.trapCd)}s` : t('hud.trapReady')}</div>
          <div className="bar my-1"><i style={{ width: `${Math.round((1 - y.trapCd / 20) * 100)}%`, background: y.trapCd > 0 ? '#c9801a' : '#2fbf71' }} /></div>
          <div className="text-sm font-bold">{t('hud.trapsActive')}: {y.trapsActive}/3</div>
          <div className="text-sm font-bold">🗡 {t('hud.attack')}: {y.atkCd > 0 ? `${y.atkCd.toFixed(1)}s` : '✓'}</div>
          <div className="text-xs opacity-80 mt-1">Tab: {t('hud.map')}</div>
        </div>
      )}
      {!hud.touch && <div className="absolute text-xs font-bold opacity-80" style={{ right: 12, top: 78 }}>FPS {hud.fps}</div>}

      {/* ping wheel (G) */}
      {hud.pingOpen && !hunter && (
        <div className="ping-wheel">
          {PING_KINDS.map((k, i) => { const a = (i * 2 * Math.PI) / 5; return <div key={k} className={`ping-item ${hud.pingSel === i ? 'sel' : ''}`} style={{ left: 140 + Math.sin(a) * 105, top: 140 - Math.cos(a) * 105 }}>{t(`ping.${k}`)}</div>; })}
        </div>
      )}

      {/* respawn / eliminated / escaped / click-to-play */}
      {y.st === 'resp' && (
        <div className="absolute inset-0 grid place-items-center" style={{ background: 'rgba(120,20,10,0.35)' }}>
          <div className="text-center">
            <div className="title text-4xl md:text-6xl" style={{ color: '#fff' }}>{t('hud.caught')}</div>
            <div className="text-2xl md:text-4xl font-black mt-2">{t('hud.respawn', { n: Math.ceil(y.respawnIn) })}</div>
            <div className="font-bold mt-1">{t('hud.livesLeft', { n: y.lives })}</div>
          </div>
        </div>
      )}
      {(y.st === 'elim' || y.st === 'esc') && s.phase !== 'ended' && (
        <div className="absolute left-1/2 -translate-x-1/2 text-center" style={{ bottom: 16 }}>
          <div className="title text-3xl md:text-5xl" style={{ color: y.st === 'esc' ? '#9bffc4' : '#ffb0a8' }}>{y.st === 'esc' ? t('hud.escapedYou') : t('hud.eliminated')}</div>
          <div className="box inline-flex items-center gap-3 mt-2 click">
            <span className="font-bold">{hud.specName ? t('hud.spectating', { name: hud.specName }) : '—'}</span>
            <button className="btn btn-sm" onClick={() => engine.nextSpec()}>{t('hud.nextSpec')}</button>
          </div>
        </div>
      )}
      {y.st === 'resp' || !hud.dead ? null : null}
      {!hud.locked && !hud.touch && s.phase !== 'ended' && (
        <div className="absolute inset-0 grid place-items-center click" style={{ background: 'rgba(0,0,0,0.25)' }} onClick={() => engine.input.request()}>
          <div className="box text-xl font-black">🖱 {t('click.toPlay')}</div>
        </div>
      )}
    </div>
  );
}
