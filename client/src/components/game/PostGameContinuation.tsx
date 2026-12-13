/**
 * PostGameContinuation — PLAY AGAIN / FIND ANOTHER / CHANGE GAME row
 * shown on the settlement surface of every mode (Dot P0 WS5).
 * Presentation only: each page wires the three actions to its real
 * flows (restart/stay, quick-play another table, leave to Home).
 */
import { useState } from 'react';

export interface PostGameContinuationProps {
  onPlayAgain: () => void;
  onFindAnother: () => Promise<void> | void;
  onChangeGame: () => void;
  /** PLAY AGAIN label override (Lady Luck: NEXT RACE). */
  playAgainLabel?: string;
}

const btnBase: React.CSSProperties = {
  flex: 1,
  minHeight: 48,
  borderRadius: 12,
  fontFamily: 'monospace',
  fontWeight: 700,
  fontSize: 12,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
  cursor: 'pointer',
  WebkitTapHighlightColor: 'transparent',
  padding: '10px 4px',
};

export function PostGameContinuation({
  onPlayAgain, onFindAnother, onChangeGame, playAgainLabel = 'Play Again',
}: PostGameContinuationProps) {
  const [busy, setBusy] = useState(false);
  const findAnother = async () => {
    if (busy) return;
    setBusy(true);
    try { await onFindAnother(); }
    finally { setBusy(false); }
  };
  return (
    <div
      data-testid="postgame-continuation"
      style={{
        display: 'flex', gap: 8, padding: '10px 12px 12px',
        background: 'rgba(21,10,46,0.88)',
        borderTop: '1px solid rgba(201,162,39,0.25)',
      }}
    >
      <button
        type="button"
        data-testid="button-postgame-play-again"
        onClick={onPlayAgain}
        style={{
          ...btnBase,
          background: 'linear-gradient(135deg, #C9A227, #D4B44A)',
          color: '#150A2E', border: 'none',
          boxShadow: '0 0 18px rgba(201,162,39,0.35)',
        }}
      >
        {playAgainLabel}
      </button>
      <button
        type="button"
        data-testid="button-postgame-find-another"
        onClick={() => { void findAnother(); }}
        disabled={busy}
        style={{
          ...btnBase,
          background: 'rgba(124,58,237,0.18)',
          color: '#e9d5ff',
          border: '1px solid rgba(168,85,247,0.45)',
          opacity: busy ? 0.55 : 1,
          cursor: busy ? 'wait' : 'pointer',
        }}
      >
        {busy ? 'Finding…' : 'Find Another'}
      </button>
      <button
        type="button"
        data-testid="button-postgame-change-game"
        onClick={onChangeGame}
        style={{
          ...btnBase,
          background: 'rgba(0,0,0,0.45)',
          color: 'rgba(255,255,255,0.8)',
          border: '1px solid rgba(255,255,255,0.2)',
        }}
      >
        Change Game
      </button>
    </div>
  );
}
