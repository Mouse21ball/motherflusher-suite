import { SEATED_MODE_NAME, type MatchmakingState } from '@/lib/matchmaking';

/**
 * Matchmaking status overlay (Dot P0 WS1). Every line describes a state
 * the request has actually reached — searching while the lookup is in
 * flight, matched with the feed's real human/bot counts, created for a
 * fresh bot table, failed with retry. Cancel abandons the attempt;
 * nothing is reserved server-side before navigation.
 */
export function MatchmakingOverlay({
  state,
  onCancel,
  onRetry,
  onOpenFresh,
}: {
  state: MatchmakingState;
  onCancel: () => void;
  onRetry: () => void;
  onOpenFresh: () => void;
}) {
  if (state.stage === 'idle') return null;
  const modeName = SEATED_MODE_NAME[state.mode].toUpperCase();

  let heading = '';
  let detail = '';
  if (state.stage === 'searching') {
    heading = `SEARCHING THE YARD`;
    detail = state.watching
      ? `Finding a ${modeName} table to watch…`
      : `Finding an open ${modeName} table…`;
  } else if (state.stage === 'matched') {
    heading = 'MATCHED';
    detail = `${modeName} · ${state.humanCount} ${state.humanCount === 1 ? 'human' : 'humans'} · ${state.botCount} ${state.botCount === 1 ? 'bot' : 'bots'} — ${state.watching ? 'taking you to the rail' : 'taking your seat'}…`;
  } else if (state.stage === 'created') {
    heading = 'BOT TABLE';
    detail = `No open ${modeName} table right now — opening a fresh one. Bots seat fast; humans can join you.`;
  } else {
    heading = state.reason === 'timeout' ? "THE YARD DIDN'T ANSWER" : "COULDN'T REACH THE YARD";
    detail = state.reason === 'timeout'
      ? `The ${modeName} table lookup timed out.`
      : `The ${modeName} table lookup failed.`;
  }

  return (
    <div
      data-testid="matchmaking-overlay"
      data-stage={state.stage}
      role="dialog"
      aria-modal="true"
      aria-label={`Matchmaking: ${heading}`}
      style={{
        position: 'fixed', inset: 0, zIndex: 90,
        background: 'rgba(10,5,26,0.82)', backdropFilter: 'blur(6px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
      }}
    >
      <div style={{
        width: '100%', maxWidth: 360, borderRadius: 18, padding: '26px 22px 20px',
        background: 'linear-gradient(160deg,#241048,#150A2E)',
        border: '1px solid rgba(240,184,41,0.45)',
        boxShadow: '0 18px 50px rgba(0,0,0,0.6)', textAlign: 'center',
      }}>
        {(state.stage === 'searching' || state.stage === 'matched' || state.stage === 'created') && (
          <div
            aria-hidden
            style={{
              width: 44, height: 44, margin: '0 auto 14px', borderRadius: '50%',
              border: '3px solid rgba(240,184,41,0.25)', borderTopColor: '#F0B829',
              animation: 'cgp-matchmaking-spin 0.9s linear infinite',
            }}
          />
        )}
        <style>{'@keyframes cgp-matchmaking-spin { to { transform: rotate(360deg); } }'}</style>
        <div style={{
          fontFamily: 'Oswald, Impact, sans-serif', fontWeight: 900, fontSize: 22,
          letterSpacing: '2px', color: '#F0B829', lineHeight: 1.15,
        }}>
          {heading}
        </div>
        <p style={{ margin: '10px 0 20px', color: 'rgba(255,255,255,0.85)', fontSize: 14, lineHeight: 1.45 }}>
          {detail}
        </p>
        {state.stage === 'failed' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <button
              type="button" onClick={onRetry} data-testid="button-matchmaking-retry"
              style={{
                minHeight: 48, borderRadius: 12, border: 'none', cursor: 'pointer',
                background: 'linear-gradient(135deg,#F0B829,#C9A227)', color: '#150A2E',
                fontFamily: 'Oswald, Impact, sans-serif', fontWeight: 900, fontSize: 16, letterSpacing: '1.5px',
              }}
            >
              TRY AGAIN
            </button>
            <button
              type="button" onClick={onOpenFresh} data-testid="button-matchmaking-fresh"
              style={{
                minHeight: 48, borderRadius: 12, cursor: 'pointer',
                background: 'rgba(21,10,46,0.85)', border: '1px solid rgba(240,184,41,0.55)', color: '#F0B829',
                fontFamily: 'Oswald, Impact, sans-serif', fontWeight: 800, fontSize: 14, letterSpacing: '1px',
              }}
            >
              OPEN A FRESH TABLE
            </button>
            <button
              type="button" onClick={onCancel} data-testid="button-matchmaking-cancel"
              style={{
                minHeight: 48, borderRadius: 12, cursor: 'pointer',
                background: 'transparent', border: '1px solid rgba(255,255,255,0.25)', color: 'rgba(255,255,255,0.8)',
                fontFamily: 'Oswald, Impact, sans-serif', fontWeight: 800, fontSize: 14, letterSpacing: '1px',
              }}
            >
              CANCEL
            </button>
          </div>
        ) : (
          <button
            type="button" onClick={onCancel} data-testid="button-matchmaking-cancel"
            style={{
              minHeight: 48, width: '100%', borderRadius: 12, cursor: 'pointer',
              background: 'transparent', border: '1px solid rgba(255,255,255,0.25)', color: 'rgba(255,255,255,0.85)',
              fontFamily: 'Oswald, Impact, sans-serif', fontWeight: 800, fontSize: 14, letterSpacing: '1px',
            }}
          >
            CANCEL
          </button>
        )}
      </div>
    </div>
  );
}
