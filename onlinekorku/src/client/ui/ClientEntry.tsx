'use client';
import dynamic from 'next/dynamic';

// Three.js / Web Audio need the browser, so the whole game UI is client-only.
const App = dynamic(() => import('./App'), { ssr: false, loading: () => <div className="menu-bg grid place-items-center text-xl font-bold">…</div> });

export default function ClientEntry() {
  return <App />;
}
