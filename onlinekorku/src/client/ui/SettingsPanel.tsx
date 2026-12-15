'use client';
import { useSyncExternalStore } from 'react';
import { t } from '../../shared/strings';
import { getSettings, subscribeSettings, updateSettings, type Quality, type Settings } from '../game/settings';

export function useSettings(): Settings {
  return useSyncExternalStore(subscribeSettings, getSettings, getSettings);
}

function Slider({ label, value, min, max, step, onChange, fmt }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; fmt?: (v: number) => string }) {
  return (
    <label className="block mb-2">
      <span className="label">{label}: {fmt ? fmt(value) : value.toFixed(2)}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}
function Check({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-3 mb-2 font-semibold cursor-pointer">
      <input type="checkbox" className="w-5 h-5" checked={value} onChange={(e) => onChange(e.target.checked)} /> {label}
    </label>
  );
}

export default function SettingsPanel({ onClose, inGame, onLeave }: { onClose: () => void; inGame?: boolean; onLeave?: () => void }) {
  const s = useSettings();
  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-3" style={{ background: 'rgba(30,20,8,0.45)', pointerEvents: 'auto' }}>
      <div className="panel scroll w-full max-w-2xl" style={{ maxHeight: '92vh' }}>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-2xl font-black m-0">{t('set.title')}</h2>
          <button className="btn btn-primary" onClick={onClose}>{inGame ? t('set.resume') : t('menu.close')}</button>
        </div>
        {inGame && <p className="text-sm font-semibold mb-3" style={{ color: '#7a4a10' }}>{t('set.notPaused')}</p>}
        <div className="grid gap-x-6 gap-y-1 md:grid-cols-2">
          <div>
            <h3 className="font-black mb-2">{t('set.graphics')}</h3>
            <span className="label">{t('set.quality')}</span>
            <div className="flex gap-2 mb-3">
              {(['low', 'medium', 'high'] as Quality[]).map((q) => (
                <button key={q} className={`btn btn-sm ${s.quality === q ? 'btn-primary' : ''}`} onClick={() => updateSettings({ quality: q })}>{t(`set.${q}`)}</button>
              ))}
            </div>
            {inGame && <p className="text-xs mb-3">{t('set.quality')}: {t('set.notPaused').length ? '↻' : ''} (yeniden yükleyince tam uygulanır)</p>}
            <h3 className="font-black mb-2">{t('set.controls')}</h3>
            <Slider label={t('set.sens')} value={s.sens} min={0.2} max={3} step={0.05} onChange={(v) => updateSettings({ sens: v })} />
            <Slider label={t('set.fov')} value={s.fov} min={60} max={110} step={1} onChange={(v) => updateSettings({ fov: v })} fmt={(v) => `${v}°`} />
            <h3 className="font-black mb-2 mt-3">{t('set.access')}</h3>
            <Check label={t('set.reduceMotion')} value={s.reduceMotion} onChange={(v) => updateSettings({ reduceMotion: v })} />
            <Check label={t('set.reduceFx')} value={s.reduceFx} onChange={(v) => updateSettings({ reduceFx: v })} />
            <Check label={t('set.captions')} value={s.captions} onChange={(v) => updateSettings({ captions: v })} />
          </div>
          <div>
            <h3 className="font-black mb-2">{t('set.audio')}</h3>
            <Slider label={t('set.master')} value={s.master} min={0} max={1} step={0.01} onChange={(v) => updateSettings({ master: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
            <Slider label={t('set.music')} value={s.music} min={0} max={1} step={0.01} onChange={(v) => updateSettings({ music: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
            <Slider label={t('set.sfx')} value={s.sfx} min={0} max={1} step={0.01} onChange={(v) => updateSettings({ sfx: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
            <Slider label={t('set.ambience')} value={s.ambience} min={0} max={1} step={0.01} onChange={(v) => updateSettings({ ambience: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
            <h3 className="font-black mb-2 mt-3">{t('set.touch')}</h3>
            <Slider label={t('set.touchSize')} value={s.touchSize} min={0.7} max={1.5} step={0.05} onChange={(v) => updateSettings({ touchSize: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
            <Slider label={t('set.touchOpacity')} value={s.touchOpacity} min={0.2} max={1} step={0.05} onChange={(v) => updateSettings({ touchOpacity: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
            <Check label={t('set.stealthToggle')} value={s.stealthToggle} onChange={(v) => updateSettings({ stealthToggle: v })} />
          </div>
        </div>
        {inGame && (
          <div className="flex gap-3 mt-4 justify-end">
            <button className="btn btn-red" onClick={onLeave}>{t('set.leave')}</button>
            <button className="btn btn-primary" onClick={onClose}>{t('set.resume')}</button>
          </div>
        )}
      </div>
    </div>
  );
}
