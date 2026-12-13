/**
 * BadugiActionBar — action controls for Badugi.
 * Mirrors FlushedUpActionBar structure with gold (#C9A227) accent colour.
 * Draws: STAND PAT (draw with []) + DRAW N (draw selected).
 * Bets:  FOLD / CHECK-CALL / RAISE.
 * Auto-ante fires when it is the player's turn in the ANTE phase.
 */
import { useState, useEffect, useRef } from 'react';
import { waitingDealState } from '../../../../shared/tableStartEligibility';
import { motion } from 'framer-motion';
import { BettingControls } from '../game/BettingControls';
import { Award, Layers3, Spade } from 'lucide-react';

const G = (a: number) => `rgba(201,162,39,${a})`;

interface BadugiActionBarProps {
  phase: string;
  isDrawPhase: boolean;
  selectedCount: number;
  drawLimit: number;
  isMyTurn: boolean;
  chips: number;
  currentBet: number;
  myBet: number;
  pot: number;
  minBet: number;
  ante: number;
  humanCount: number;
  openSeatsCount: number;
  activeCount: number;
  isClubTable: boolean;
  /** False = host disabled bots; reserved seats stay empty on start. */
  botsEnabled?: boolean;
  locked: boolean;
  myDeclaration?: string | null;
  myHasActed?: boolean;
  onStandPat: () => void;
  onDraw: () => void;
  onAction: (action: string, amount?: number | unknown) => void;
  onRebuy: () => void;
}

function ChipIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ display: 'inline', verticalAlign: 'middle', marginRight: 3 }}>
      <circle cx="6" cy="6" r="5.5" fill="#8a6a00" stroke="#C9A227" strokeWidth="0.75"/>
      <circle cx="6" cy="6" r="3.5" fill="none" stroke="#D4B44A" strokeWidth="0.75"/>
    </svg>
  );
}

export function BadugiActionBar({
  phase, isDrawPhase, selectedCount, isMyTurn,
  chips, currentBet, myBet, pot, minBet,
  ante, humanCount, openSeatsCount, activeCount, isClubTable, botsEnabled = true, locked,
  myDeclaration, myHasActed,
  onStandPat, onDraw, onAction, onRebuy,
}: BadugiActionBarProps) {

  /* Auto-ante: fire once per ANTE phase when it's the player's turn */
  const autoAnteFired = useRef(false);
  useEffect(() => {
    if (phase !== 'ANTE') { autoAnteFired.current = false; return; }
    if (isMyTurn && !locked && !autoAnteFired.current) {
      autoAnteFired.current = true;
      onAction('ante');
    }
  }, [phase, isMyTurn, locked, onAction]);

  const canAct      = isMyTurn && !locked;
  const isBetPhase  = phase.startsWith('BET_');
  const isWaiting   = phase === 'WAITING';
  const isDeclare   = phase === 'DECLARE';
  const canStart = waitingDealState({ heroChips: chips, activeCount, reservedCount: openSeatsCount, botsEnabled, isClubTable }) === 'deal';

  const base: React.CSSProperties = {
    flex: 1, padding: '14px 8px', borderRadius: 12, fontSize: 14,
    fontFamily: 'monospace', fontWeight: 700, letterSpacing: '0.12em',
    textTransform: 'uppercase', cursor: 'pointer', border: 'none',
    transition: 'opacity 0.15s, transform 0.1s', outline: 'none',
    WebkitTapHighlightColor: 'transparent',
  };

  /* Detroit 2026-10-19 Stage 2: unified button system — one primary, one
     secondary, one tertiary. Same radius, same padding scale, same gold
     treatment across draw / bet / waiting / declare phases. */
  const primaryBtn: React.CSSProperties = {
    ...base,
    background: 'linear-gradient(135deg, #7a5500, #C9A227)',
    color: '#fff',
    boxShadow: `0 0 22px ${G(0.5)}, 0 4px 14px rgba(0,0,0,0.4)`,
  };
  const primaryBtnDisabled: React.CSSProperties = {
    ...primaryBtn,
    background: 'rgba(60,44,0,0.5)',
    color: 'rgba(255,255,255,0.25)',
    boxShadow: 'none',
    opacity: 0.5,
    cursor: 'not-allowed',
  };
  const secondaryBtn: React.CSSProperties = {
    ...base,
    background: 'rgba(20,14,0,0.9)',
    color: 'rgba(255,255,255,0.85)',
    border: `1px solid ${G(0.3)}`,
  };
  const secondaryBtnDisabled: React.CSSProperties = {
    ...secondaryBtn,
    color: 'rgba(255,255,255,0.25)',
    opacity: 0.5,
    cursor: 'not-allowed',
  };
  const tertiaryBtn: React.CSSProperties = {
    ...base,
    flex: 'none',
    width: '100%',
    padding: '10px 8px',
    fontSize: 11,
    fontWeight: 600,
    background: 'rgba(30,10,10,0.7)',
    color: 'rgba(255,100,100,0.6)',
    border: '1px solid rgba(200,50,50,0.15)',
  };
  return (
    <div className="yard-action-bar" style={{ width: '100%' }}>
      <div style={{ padding: '8px 12px 0' }}>
        {/* Draw phase */}
        {isDrawPhase && (
          <div className="yard-action-buttons" style={{ display: 'flex', gap: 10 }}>
            <button style={canAct ? secondaryBtn : secondaryBtnDisabled} disabled={!canAct} onClick={canAct ? onStandPat : undefined} data-testid="button-stand-pat">
              KEEP CARDS
            </button>
            <button
              style={(canAct && selectedCount > 0) ? primaryBtn : primaryBtnDisabled}
              disabled={!canAct || selectedCount === 0}
              onClick={(canAct && selectedCount > 0) ? onDraw : undefined}
              data-testid="button-draw"
            >
              {selectedCount > 0 ? `SWAP ${selectedCount}` : 'SWAP CARDS'}
            </button>
          </div>
        )}

        {/* Bet phase */}
        {isBetPhase && isMyTurn && (
          <BettingControls
            isMyTurn={isMyTurn}
            locked={locked}
            chips={chips}
            currentBet={currentBet}
            myBet={myBet}
            pot={pot}
            minBet={minBet}
            onAction={onAction}
          />
        )}

        {/* Waiting phase */}
        {isWaiting && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 8, paddingTop: 4 }}>
            <button disabled={!canStart} onClick={canStart ? () => onAction('start') : undefined}
              data-testid="button-deal-me-in"
              style={{
                ...(canStart ? primaryBtn : primaryBtnDisabled),
                width: 'auto', minWidth: 180, alignSelf: 'center', padding: '14px 28px',
              }}>
              {chips <= 0 ? 'REBUY BEFORE STARTING' : canStart ? 'DEAL ME IN' : 'NEED 1 MORE PLAYER'}
            </button>

          </div>
        )}

        {/* Declare phase — HIGH vs LOW */}
        {isDeclare && (
          !!myDeclaration ? (
            <div style={{ textAlign: 'center', padding: '14px 0 10px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
              <div style={{ fontSize: 11, fontFamily: 'monospace', color: G(0.7), letterSpacing: '0.14em' }}>YOU DECLARED</div>
              <div style={{ fontSize: 20, fontFamily: 'monospace', fontWeight: 900, letterSpacing: '0.14em',
                color: myDeclaration === 'HIGH' ? '#C9A227' : 'rgba(255,255,255,0.6)',
                textShadow: myDeclaration === 'HIGH' ? `0 0 16px ${G(0.7)}` : 'none' }}>
                {myDeclaration ?? '—'}
              </div>
              <div style={{ fontSize: 11, fontFamily: 'monospace', color: 'rgba(255,255,255,0.7)', letterSpacing: '0.08em' }}>
                Waiting for other players…
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontSize: 11, fontFamily: 'monospace', color: G(0.7), letterSpacing: '0.12em', textAlign: 'center', paddingTop: 4 }}>
                DECLARE HIGH OR LOW
              </div>
              <div className="yard-action-buttons" style={{ display: 'flex', gap: 10 }}>
                <button
                  onClick={() => onAction('declare', { declaration: 'HIGH' })}
                  data-testid="button-declare-high"
                  style={primaryBtn}>
                  HIGH
                </button>
                <button
                  onClick={() => onAction('declare', { declaration: 'LOW' })}
                  data-testid="button-declare-low"
                  style={secondaryBtn}>
                  LOW
                </button>
              </div>
              <button
                onClick={() => onAction('declare', { declaration: 'FOLD' })}
                data-testid="button-declare-fold"
                style={tertiaryBtn}>
                FOLD
              </button>
            </div>
          )
        )}

        {/* Non-action phases */}
        {!isDrawPhase && !isBetPhase && !isWaiting && !isDeclare && (
          <div style={{ textAlign: 'center', padding: '10px 0', fontSize: 11, fontFamily: 'monospace', color: G(0.7), letterSpacing: '0.12em' }}>
            {phase === 'ANTE' ? 'POSTING ANTE...' : ''}
          </div>
        )}
      </div>
    </div>
  );
}
