import React, { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';

// Background audio recorder: loaded a few seconds after the POS opens so it never slows the screen.
// It does nothing unless an admin enabled this tablet as the recorder.
function useRecorder() {
  const [rec, setRec] = useState({ state: 'disabled' });
  useEffect(() => {
    let stop = null;
    let cancelled = false;
    const t = setTimeout(() => {
      import('../recorder/recorder.js')
        .then((m) => { if (!cancelled) stop = m.startRecorder({ onStatus: setRec }); })
        .catch(() => {});
    }, 3000);
    return () => { cancelled = true; clearTimeout(t); if (stop) stop(); };
  }, []);
  return rec;
}

function RecIndicator({ rec }) {
  if (rec.state === 'disabled') return null;
  const color = rec.state === 'recording' ? '#dc2626' : rec.state === 'error' ? '#f59e0b' : '#9ca3af';
  const label = rec.state === 'recording' ? 'REC' : rec.state === 'error' ? 'MIC' : 'REC off';
  return (
    <span title={rec.message || (rec.queued ? `${rec.queued} audio chunk(s) waiting to upload` : '')}
      style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 700, color, display: 'flex', alignItems: 'center', gap: 4 }}>
      <span style={{ width: 8, height: 8, borderRadius: 4, background: color, display: 'inline-block' }} />
      {label}{rec.queued ? ` · ${rec.queued}` : ''}
    </span>
  );
}

export default function App() {
  const rec = useRecorder();
  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', display: 'flex', flexDirection: 'column', height: '100vh' }}>
      <header style={{ display: 'flex', gap: 16, alignItems: 'center', padding: 12, borderBottom: '1px solid #eee' }}>
        <h2 style={{ margin: 0 }}>Chillers POS</h2>
        <NavLink to="/" style={{ textDecoration: 'none' }} end>POS</NavLink>
        <NavLink to="/inventory" style={{ textDecoration: 'none' }}>Inventory</NavLink>
        <NavLink to="/sales" style={{ textDecoration: 'none' }}>Sales</NavLink>
        <RecIndicator rec={rec} />
      </header>
      <main style={{ flex: 1, overflow: 'auto' }}><Outlet /></main>
    </div>
  );
}
