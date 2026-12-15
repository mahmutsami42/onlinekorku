'use client';
import type { Results } from '../../shared/protocol';
import { t } from '../../shared/strings';

export default function ResultsScreen({ r, you, onRematch, onMenu }: { r: Results; you: string; onRematch: () => void; onMenu: () => void }) {
  const names = (ids: string[]) => (ids.length ? ids.map((i) => r.players.find((p) => p.id === i)?.name ?? '?').join(', ') : t('res.none'));
  const mine = r.players.find((p) => p.id === you);
  const won = mine ? (mine.role === 'survivor') === (r.winner === 'survivors') : false;
  return (
    <div className="fixed inset-0 z-40 grid place-items-center p-3" style={{ background: 'rgba(255,244,214,0.85)', pointerEvents: 'auto' }}>
      <div className="panel scroll w-full max-w-4xl" style={{ maxHeight: '94vh' }}>
        <div className="text-center mb-3">
          <div className="title text-3xl md:text-5xl" style={{ color: r.winner === 'survivors' ? '#1f9d5a' : '#c0392b' }}>{t(r.winner === 'survivors' ? 'res.survivorsWin' : 'res.huntersWin')}</div>
          <div className="font-bold mt-1">{t(`res.reason.${r.reason}`)} · {t('res.duration', { n: r.duration })}</div>
          {mine && <div className="mt-1 text-xl font-black">{won ? '🏆' : '💀'}</div>}
        </div>
        <div className="grid md:grid-cols-2 gap-3 mb-3">
          <div className="slot"><b>{t('res.escaped')}:</b> {names(r.escaped)}</div>
          <div className="slot"><b>{t('res.eliminated')}:</b> {names(r.eliminated)}</div>
        </div>
        <h3 className="font-black mb-1">{t('res.awards')}</h3>
        <div className="grid sm:grid-cols-2 md:grid-cols-3 gap-2 mb-3">
          {r.awards.map((a) => (
            <div key={a.key} className="slot" style={{ background: '#fff3cf' }}>
              <span style={{ fontSize: 28 }}>🏅</span>
              <div>
                <div className="font-black">{t(`award.${a.key}`)}</div>
                <div className="text-sm">{a.name} — {t(`award.${a.key}.d`)}</div>
              </div>
            </div>
          ))}
        </div>
        <h3 className="font-black mb-1">{t('res.stats')}</h3>
        <div className="scroll">
          <table className="w-full text-sm" style={{ borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ textAlign: 'left', borderBottom: '2px solid #d9c49a' }}>
                {['name', 'role', 'state', 'steps', 'traps', 'placed', 'near', 'catches'].map((c) => <th key={c} className="p-1">{t(`res.col.${c}`)}</th>)}
              </tr>
            </thead>
            <tbody>
              {r.players.map((p) => (
                <tr key={p.id} style={{ borderBottom: '1px solid #eadcb8', background: p.id === you ? '#fff0c4' : undefined }}>
                  <td className="p-1 font-bold"><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 9, background: p.color, marginRight: 6 }} />{p.name}{p.bot && <span className="chip">{t('lobby.bot')}</span>}</td>
                  <td className="p-1">{p.role === 'hunter' ? t(`hunter.${p.hk ?? 'warden'}`) : t('roles.survivor')}</td>
                  <td className="p-1">{p.role === 'hunter' ? '—' : t(`res.state.${p.st}`)}</td>
                  <td className="p-1">{p.role === 'hunter' ? '—' : p.steps}</td>
                  <td className="p-1">{p.role === 'hunter' ? '—' : p.traps}</td>
                  <td className="p-1">{p.role === 'hunter' ? p.trapsPlaced : '—'}</td>
                  <td className="p-1">{p.role === 'hunter' ? '—' : p.nearMiss}</td>
                  <td className="p-1">{p.role === 'hunter' ? p.catches : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap gap-3 justify-end mt-4">
          <button className="btn" onClick={onMenu}>{t('res.menu')}</button>
          <button className="btn btn-green" onClick={onRematch}>{t('res.rematch')}</button>
        </div>
      </div>
    </div>
  );
}
