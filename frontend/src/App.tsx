import { Suspense, lazy, useEffect, useState } from 'react';

const DesktopApp = lazy(() => import('./DesktopApp'));
const WatchApp = lazy(() => import('./watch/WatchApp'));

const UI_MODE_STORAGE_KEY = 'heatsafe_ui_mode';

function detectWatchMode(): boolean {
  if (typeof window === 'undefined') return false;

  const params = new URLSearchParams(window.location.search);
  const queryMode = params.get('mode');
  if (queryMode === 'watch') {
    try {
      sessionStorage.setItem(UI_MODE_STORAGE_KEY, 'watch');
    } catch {
      // ignore storage errors
    }
    return true;
  }
  if (queryMode === 'desktop') {
    try {
      sessionStorage.setItem(UI_MODE_STORAGE_KEY, 'desktop');
    } catch {
      // ignore storage errors
    }
    return false;
  }

  if (window.location.pathname.startsWith('/watch')) {
    return true;
  }

  try {
    const savedMode = sessionStorage.getItem(UI_MODE_STORAGE_KEY);
    if (savedMode === 'watch') return true;
    if (savedMode === 'desktop') return false;
  } catch {
    // ignore storage errors
  }

  return window.innerWidth <= 360;
}

function WatchFallbackLoader() {
  return (
    <div
      style={{
        minHeight: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#050a07',
        color: '#fefae0',
        fontFamily: 'Inter, sans-serif',
        gap: '0.5rem',
        fontSize: '0.85rem',
        fontWeight: 700,
        letterSpacing: '0.08em',
      }}
    >
      <span>HEATSAFE</span>
      <span style={{ fontSize: '0.72rem', color: '#4ade80' }}>LOADING INTERFACE...</span>
    </div>
  );
}

export function App() {
  const [isWatchMode, setIsWatchMode] = useState<boolean>(() => detectWatchMode());

  useEffect(() => {
    const syncMode = () => setIsWatchMode(detectWatchMode());
    window.addEventListener('popstate', syncMode);
    return () => window.removeEventListener('popstate', syncMode);
  }, []);

  const switchMode = (target: 'watch' | 'desktop') => {
    try {
      sessionStorage.setItem(UI_MODE_STORAGE_KEY, target);
    } catch {
      // ignore storage errors
    }
    const url = new URL(window.location.href);
    url.searchParams.set('mode', target);
    if (target === 'desktop' && url.pathname.startsWith('/watch')) {
      url.pathname = '/';
    }
    window.history.pushState({}, '', url.toString());
    setIsWatchMode(target === 'watch');
  };

  return (
    <Suspense fallback={<WatchFallbackLoader />}>
      {isWatchMode ? (
        <WatchApp onSwitchToDesktop={() => switchMode('desktop')} />
      ) : (
        <DesktopApp />
      )}
    </Suspense>
  );
}

export default App;
