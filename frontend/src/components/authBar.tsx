import React, { useState } from 'react';
import { Check, ExternalLink, LogIn, LogOut, Shield, User, Watch, X } from 'lucide-react';
import { approveWatchPairing } from '../api/authApi';
import { useAuth } from '../context/AuthContext';

export const AuthBar: React.FC = () => {
  const { user, role, accessToken, isAuthenticated, isLoading, openAuthModal, logout } = useAuth();
  const [isWatchModalOpen, setIsWatchModalOpen] = useState(false);
  const [pairCodeInput, setPairCodeInput] = useState('');
  const [pairBusy, setPairBusy] = useState(false);
  const [pairStatus, setPairStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const handleApproveWatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken) {
      setPairStatus({ kind: 'err', text: 'Sign in session token missing.' });
      return;
    }
    const clean = pairCodeInput.replace(/[^0-9]/g, '');
    if (clean.length !== 6) {
      setPairStatus({ kind: 'err', text: 'Enter the 6-digit code shown on your watch.' });
      return;
    }
    setPairBusy(true);
    setPairStatus(null);
    try {
      const res = await approveWatchPairing(clean, accessToken);
      setPairStatus({
        kind: 'ok',
        text: `Watch paired for ${res.email}. Your watch will unlock within a few seconds.`,
      });
      setPairCodeInput('');
    } catch (err: any) {
      setPairStatus({
        kind: 'err',
        text: err?.message || 'Could not approve pairing code. Check the code and retry.',
      });
    } finally {
      setPairBusy(false);
    }
  };

  if (isLoading) {
    return (
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '0.45rem',
          padding: '0.45rem 0.85rem',
          borderRadius: '999px',
          backgroundColor: 'var(--color-olive)',
          fontSize: '0.72rem',
          fontWeight: 600,
          opacity: 0.8,
        }}
      >
        <span
          style={{
            width: '8px',
            height: '8px',
            borderRadius: '50%',
            backgroundColor: 'var(--heat-moderate)',
            display: 'inline-block',
          }}
        />
        Authenticating...
      </div>
    );
  }

  if (isAuthenticated && user) {
    const isAdmin = role === 'admin';
    return (
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '0.65rem',
          padding: '0.35rem 0.65rem 0.35rem 0.85rem',
          borderRadius: '999px',
          backgroundColor: 'var(--color-olive)',
          border: '1.5px solid rgba(1, 71, 46, 0.2)',
          boxShadow: '0 2px 8px rgba(1, 71, 46, 0.08)',
        }}
      >
        {/* User / Admin Chip */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
          <div
            style={{
              width: '26px',
              height: '26px',
              borderRadius: '50%',
              backgroundColor: isAdmin ? '#b45309' : 'var(--color-forest)',
              color: 'var(--color-cream)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '0.72rem',
              fontWeight: 700,
            }}
          >
            {isAdmin ? <Shield size={14} /> : <User size={14} />}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.1 }}>
            <span
              style={{
                fontSize: '0.72rem',
                fontWeight: 700,
                color: 'var(--color-forest)',
                maxWidth: '130px',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
              title={user.email}
            >
              {user.email}
            </span>
            <span
              style={{
                fontSize: '0.58rem',
                fontWeight: 800,
                letterSpacing: '0.12em',
                textTransform: 'uppercase',
                color: isAdmin ? '#b45309' : 'var(--heat-low)',
              }}
            >
              {isAdmin ? 'ADMIN MODERATOR' : 'COMMUNITY WALKER'}
            </span>
          </div>
        </div>

        {/* Pair Watch Button */}
        <button
          type="button"
          onClick={() => {
            setPairStatus(null);
            setIsWatchModalOpen((prev) => !prev);
          }}
          title="Pair a smartwatch or open Watch Mode"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.3rem',
            padding: '0.35rem 0.72rem',
            borderRadius: '999px',
            backgroundColor: 'rgba(1, 71, 46, 0.08)',
            border: '1px solid rgba(1, 71, 46, 0.25)',
            color: 'var(--color-forest)',
            fontSize: '0.66rem',
            fontWeight: 700,
            letterSpacing: '0.08em',
            whiteSpace: 'nowrap',
            flexShrink: 0,
            cursor: 'pointer',
          }}
        >
          <Watch size={12} />
          <span>WATCH</span>
        </button>

        {/* Sign Out Button */}
        <button
          type="button"
          onClick={() => logout()}
          title="Sign out"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.3rem',
            padding: '0.35rem 0.75rem',
            borderRadius: '999px',
            backgroundColor: 'rgba(194, 65, 52, 0.12)',
            border: '1px solid rgba(194, 65, 52, 0.3)',
            color: 'var(--heat-very-high)',
            fontSize: '0.66rem',
            fontWeight: 700,
            letterSpacing: '0.08em',
            whiteSpace: 'nowrap',
            flexShrink: 0,
            cursor: 'pointer',
            transition: 'all 0.2s ease',
          }}
          onMouseOver={(e) => (e.currentTarget.style.backgroundColor = 'rgba(194, 65, 52, 0.22)')}
          onMouseOut={(e) => (e.currentTarget.style.backgroundColor = 'rgba(194, 65, 52, 0.12)')}
        >
          <LogOut size={12} />
          <span>SIGN OUT</span>
        </button>

        {isWatchModalOpen && (
          <div
            role="dialog"
            aria-label="Pair Smartwatch"
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 90,
              backgroundColor: 'rgba(1, 35, 22, 0.55)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '1rem',
            }}
          >
            <div
              style={{
                width: '100%',
                maxWidth: '390px',
                borderRadius: '20px',
                backgroundColor: 'var(--color-cream)',
                border: '1px solid rgba(1, 71, 46, 0.25)',
                padding: '1.25rem',
                color: 'var(--color-forest)',
                boxShadow: '0 24px 50px rgba(0,0,0,0.28)',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.85rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', fontWeight: 800 }}>
                  <Watch size={16} />
                  <span>LINK SMARTWATCH</span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsWatchModalOpen(false)}
                  aria-label="Close Watch Pairing Modal"
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--color-forest)',
                    cursor: 'pointer',
                    padding: '0.2rem',
                  }}
                >
                  <X size={16} />
                </button>
              </div>

              <p style={{ margin: 0, fontSize: '0.8rem', lineHeight: 1.45, opacity: 0.9 }}>
                Open <strong>/watch</strong> on your smartwatch browser and enter its 6-digit pairing code below to transfer your signed-in session without typing passwords on the watch.
              </p>

              <form onSubmit={handleApproveWatch} style={{ display: 'flex', gap: '0.5rem' }}>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={7}
                  value={pairCodeInput}
                  onChange={(e) => setPairCodeInput(e.target.value)}
                  placeholder="123-456"
                  style={{
                    flex: 1,
                    padding: '0.55rem 0.75rem',
                    borderRadius: '10px',
                    border: '1px solid rgba(1, 71, 46, 0.3)',
                    backgroundColor: '#fff',
                    fontFamily: 'monospace',
                    fontSize: '1rem',
                    letterSpacing: '0.14em',
                    color: 'var(--color-forest)',
                  }}
                />
                <button
                  type="submit"
                  disabled={pairBusy}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.35rem',
                    padding: '0.55rem 0.95rem',
                    borderRadius: '10px',
                    border: 'none',
                    backgroundColor: 'var(--color-forest)',
                    color: 'var(--color-cream)',
                    fontSize: '0.75rem',
                    fontWeight: 800,
                    cursor: pairBusy ? 'not-allowed' : 'pointer',
                  }}
                >
                  <Check size={14} />
                  <span>{pairBusy ? 'LINKING...' : 'APPROVE'}</span>
                </button>
              </form>

              {pairStatus && (
                <div
                  style={{
                    padding: '0.6rem 0.75rem',
                    borderRadius: '10px',
                    fontSize: '0.76rem',
                    backgroundColor: pairStatus.kind === 'ok' ? 'rgba(22, 163, 74, 0.12)' : 'rgba(185, 28, 28, 0.1)',
                    color: pairStatus.kind === 'ok' ? '#166534' : '#991b1b',
                    border: `1px solid ${pairStatus.kind === 'ok' ? 'rgba(22,163,74,0.35)' : 'rgba(185,28,28,0.3)'}`,
                  }}
                >
                  {pairStatus.text}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '0.25rem', borderTop: '1px solid rgba(1,71,46,0.12)' }}>
                <span style={{ fontSize: '0.72rem', opacity: 0.75 }}>Preview wearable UI locally:</span>
                <a
                  href="/?mode=watch"
                  onClick={() => {
                    try {
                      sessionStorage.setItem('heatsafe_ui_mode', 'watch');
                    } catch {
                      // ignore storage error
                    }
                  }}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.3rem',
                    fontSize: '0.75rem',
                    fontWeight: 800,
                    color: 'var(--color-forest)',
                    textDecoration: 'none',
                  }}
                >
                  <ExternalLink size={12} />
                  <span>OPEN WATCH MODE</span>
                </a>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
      <button
        type="button"
        onClick={() => openAuthModal('signin')}
        className="btn-pill-primary"
        style={{
          padding: '0.55rem 1.15rem',
          fontSize: '0.72rem',
          letterSpacing: '0.14em',
        }}
      >
        <LogIn size={14} />
        <span>SIGN IN / REGISTER</span>
      </button>
    </div>
  );
};
