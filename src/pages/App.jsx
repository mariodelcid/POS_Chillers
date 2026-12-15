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
        .then((m) => { if (!cancelled) stop = m.startRecorder({ onStatus: (st) => { window.__recorderStatus = st; window.dispatchEvent(new Event('recorder-status')); setRec(st); } }); })
        .catch(() => {});
    }, 3000);
    return () => { cancelled = true; clearTimeout(t); if (stop) stop(); };
  }, []);
  return rec;
}

export default function App() {
  useRecorder(); // status is shown on the /admin page, not on the POS screen
  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', display: 'flex', flexDirection: 'column', height: '100vh' }}>
      <header style={{ display: 'flex', gap: 16, alignItems: 'center', padding: 12, borderBottom: '1px solid #eee' }}>
        <h2 style={{ margin: 0 }}>Chillers POS</h2>
        <NavLink to="/" style={{ textDecoration: 'none' }} end>POS</NavLink>
        <NavLink to="/inventory" style={{ textDecoration: 'none' }}>Inventory</NavLink>
        <NavLink to="/sales" style={{ textDecoration: 'none' }}>Sales</NavLink>
      </header>
      <main style={{ flex: 1, overflow: 'auto' }}><Outlet /></main>
    </div>
  );
}
