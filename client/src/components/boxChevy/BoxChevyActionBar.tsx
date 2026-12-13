import { Layers3, RefreshCw, Zap } from 'lucide-react';

import React, { useState, useEffect, useRef } from 'react';
import { CardType } from '@/lib/poker/types';
import { getHeroHandValidity } from '../../../../shared/modes/heroHandValidity';
import { waitingDealState } from '../../../../shared/tableStartEligibility';
import { motion, AnimatePresence } from 'framer-motion';

const B  = (a: number) => `rgba(249,115,22,${a})`;
const Au = (a: number) => `rgba(201,162,39,${a})`;
const Am = (a: number) => `rgba(251,191,36,${a})`;
const Pr = (a: number) => `rgba(168,85,247,${a})`;

type Declaration = 'HIGH' | 'LOW' | 'SWING';

function ChipIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ display: 'inline', verticalAlign: 'middle', marginRight: 3 }}>
      <circle cx="6" cy="6" r="5.5" fill="#2D1B69" stroke="#F97316" strokeWidth="0.75"/>
      <circle cx="6" cy="6" r="3.5" fill="none" stroke="#1d4ed8" strokeWidth="0.75"/>
    </svg>
  );
}

function TutorialPanel() {
  return (
    <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.25 }} style={{ overflow: 'hidden' }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, padding: '10px 4px 6px', borderTop: `1px solid ${B(0.2)}` }}>
        {[
          { icon: <Layers3 size={18} />, label: '5 HOLE CARDS', sub: 'Plus 5 community cards' },
          { icon: <RefreshCw size={18} />, label: '3 DRAW ROUNDS', sub: '3→2→1 cards max' },
          { icon: <Zap size={18} />, label: 'HI/LO/SWING', sub: 'SWING must win both' },
        ].map(step => (
          <div key={step.label} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
            <span style={{ color:'#F97316' }}>{step.icon}</span>
            <span style={{ fontSize: 11, fontFamily: 'monospace', color: '#F97316', fontWeight: 700, letterSpacing: '0.06em', textAlign: 'center', lineHeight: 1.2 }}>{step.label}</span>
            <span style={{ fontSize: 11, fontFamily: 'monospace', color: 'rgba(255,255,255,0.7)', letterSpacing: '0.03em', textAlign: 'center' }}>{step.sub}</span>
          </div>
        ))}
      </div>
    </motion.div>
  );
}

export interface BoxChevyActionBarProps {
  phase: string;
  isMyTurn: boolean;
  pot: number;
  currentBet: number;
  heroChips: number;
  heroBet: number;
  raisesThisRound: number;
  selectedCards: Set<number>;
  maxSelect: number;
  communityCards: CardType[];
  heroCards: CardType[];
  humanCount: number;
  /** Occupied human+bot seats / reserved seats — WAITING deal gate (WS5). */
  activeCount?: number;
  openSeatsCount?: number;
  isClubTable?: boolean;
  botsEnabled?: boolean;
  declaration?: string | null;
  myHasActed?: boolean;
  /** Authoritative hero status from the snapshot ('active' | 'folded' |
   *  'sitting_out'). The DECLARE panel keys off this — never off
   *  hasActed, which cannot distinguish declared / auto-folded /
   *  timed-out / voluntarily folded. */
  heroStatus?: string;
  /** Server-stamped fold reason ('declare-auto-invalid' for the
   *  no-made-hand auto-fold at DECLARE). */
  heroFoldReason?: string | null;
  onFold: () => void;
  onCheck: () => void;
  onCall: () => void;
  onRaise: (amt: number) => void;
  onDraw: () => void;
  onStandPat: () => void;
  onDeclare: (d: Declaration) => void;
  onAnte: () => void;
  onDeal: () => void;
  onRebuy: () => void;
  actionLocked?: boolean;
}

export function BoxChevyActionBar({
  phase, isMyTurn, pot, currentBet, heroChips, heroBet, raisesThisRound,
  selectedCards, maxSelect, communityCards, heroCards,
  humanCount, activeCount = 2, openSeatsCount = 0, isClubTable = false, botsEnabled = true, declaration, myHasActed,
  heroStatus, heroFoldReason,
  onFold, onCheck, onCall, onRaise, onDraw, onStandPat, onDeclare,
  onAnte, onDeal, onRebuy, actionLocked,
}: BoxChevyActionBarProps) {
  void myHasActed; // superseded by heroStatus/heroFoldReason for DECLARE honesty
  const [raiseAmt, setRaiseAmt] = useState(50);
  const [tutorialOpen, setTutorialOpen] = useState(false);

  /* Auto-ante — fires silently, no button shown to hero */
  const autoAnteFired = useRef(false);
  useEffect(() => {
    if (phase !== 'ANTE') { autoAnteFired.current = false; return; }
    if (isMyTurn && !actionLocked && !autoAnteFired.current) {
      autoAnteFired.current = true;
      onAnte();
    }
  }, [phase, isMyTurn, actionLocked, onAnte]);

  const callAmt   = Math.max(0, currentBet - heroBet);
  const canCheck  = callAmt === 0;
  const maxRaises = 3;
  const canRaise  = raisesThisRound < maxRaises && heroChips > callAmt;

  const isDrawPhase = phase === 'DRAW_1' || phase === 'DRAW_2' || phase === 'DRAW_3';
  const isBetPhase  = phase.startsWith('BET_');
  const isWaiting   = phase === 'WAITING';
  const isDeclare   = phase === 'DECLARE';

  const cardsKnown = heroCards.length === 5
    && communityCards.length === 5
    && heroCards.every(card => !card.isHidden)
    && communityCards.every(card => !card.isHidden);
  const validity = getHeroHandValidity('boxchevy', phase, heroCards, communityCards);
  const isMade = validity?.isValid === true;

  const canAct = isMyTurn && !actionLocked;
  const canStart = waitingDealState({ heroChips, activeCount, reservedCount: openSeatsCount, botsEnabled, isClubTable }) === 'deal';

  const base: React.CSSProperties = {
    flex: 1, padding: '13px 8px', borderRadius: 12, fontSize: 13,
    fontFamily: 'monospace', fontWeight: 700, letterSpacing: '0.12em',
    textTransform: 'uppercase', cursor: 'pointer', border: 'none',
    transition: 'opacity 0.15s', outline: 'none',
    WebkitTapHighlightColor: 'transparent',
  };

  // P1 (2026-11-06): ONE action-button system across all modes —
  // primary = gold gradient, secondary = dark glass + gold border,
  // danger = red. The blue CHECK and orange RAISE slab are gone; the
  // mode accents survive only as felt tint / trim.
  const foldStyle: React.CSSProperties = {
    ...base, flex: 0.7,
    background: 'rgba(20,14,0,0.9)',
    color: canAct ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.2)',
    border: `1px solid ${Au(0.3)}`,
    opacity: canAct ? 1 : 0.5,
  };
  const checkCallStyle: React.CSSProperties = {
    ...base,
    background: canAct ? 'linear-gradient(135deg, #7a5500, #C9A227)' : 'rgba(60,44,0,0.5)',
    color: canAct ? '#fff' : 'rgba(255,255,255,0.2)',
    border: 'none',
    boxShadow: canAct ? `0 0 18px ${Au(0.45)}, 0 4px 12px rgba(0,0,0,0.4)` : 'none',
    opacity: canAct ? 1 : 0.5,
  };
  const raiseStyle: React.CSSProperties = {
    ...base, flex: 0.9,
    background: 'rgba(20,14,0,0.9)',
    color: canAct && canRaise ? '#FDE68A' : 'rgba(255,255,255,0.2)',
    border: `1px solid ${Au(0.6)}`,
    boxShadow: canAct && canRaise ? `0 0 12px ${Au(0.25)}` : 'none',
    opacity: canAct && canRaise ? 1 : 0.4,
  };

  return (
    <div className="yard-action-bar" style={{ width: '100%' }}>
      <div style={{ padding: '8px 12px 0' }}>

        {/* Validity badge lives in the table (next to the cards) — not duplicated here. */}

        {/* WAITING — Deal Me In */}
        {isWaiting && isMyTurn && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 8, paddingTop: 4 }}>
            <button
              disabled={!canStart}
              onClick={canStart ? onDeal : undefined}
              data-testid="button-deal-me-in"
              style={{
                width: '100%', padding: '14px 8px', borderRadius: 12, fontSize: 15,
                fontFamily: 'monospace', fontWeight: 700, letterSpacing: '0.12em',
                textTransform: 'uppercase', cursor: canStart ? 'pointer' : 'not-allowed', border: 'none',
                outline: 'none', WebkitTapHighlightColor: 'transparent',
                background: canStart ? 'linear-gradient(135deg, #7a5500, #C9A227)' : 'rgba(60,44,0,0.5)',
                color: canStart ? '#fff' : 'rgba(255,255,255,0.25)',
                boxShadow: canStart ? `0 0 24px ${Au(0.55)}, 0 4px 16px rgba(0,0,0,0.4)` : 'none',
                opacity: canStart ? 1 : 0.5,
              }}
            >
              {heroChips <= 0 ? 'REBUY BEFORE STARTING' : canStart ? 'DEAL ME IN' : 'NEED 1 MORE PLAYER'}
            </button>
            {canStart && (
              <div style={{ textAlign: 'center', fontSize: 11, fontFamily: 'monospace', color: 'rgba(255,255,255,0.6)', letterSpacing: '0.14em' }}>
                or wait for players to join
              </div>
            )}
          </div>
        )}

        {/* ANTE — silent, auto-fires; show "POSTING ANTE…" */}
        {phase === 'ANTE' && (
          <div style={{ textAlign: 'center', padding: '10px 0', fontSize: 11, fontFamily: 'monospace', color: Au(0.7), letterSpacing: '0.12em' }}>
            POSTING ANTE…
          </div>
        )}

        {/* DRAW phases */}
        {isDrawPhase && isMyTurn && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{
              fontSize: 11, fontFamily: 'monospace', color: 'rgba(148,163,184,0.7)',
              letterSpacing: '0.08em', textAlign: 'center',
            }}>
              DISCARD UP TO {maxSelect}&nbsp;
              <span style={{ color: selectedCards.size > 0 ? '#FDE68A' : 'rgba(255,255,255,0.3)' }}>
                [{selectedCards.size}/{maxSelect}]
              </span>
            </div>
            <div className="yard-action-buttons" style={{ display: 'flex', gap: 8 }}>
              <button
                style={{ ...base, flex: 0.7, background: 'rgba(20,14,0,0.9)', color: canAct ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.25)', border: `1px solid ${Au(0.3)}`, opacity: canAct ? 1 : 0.5 }}
                disabled={!canAct}
                onClick={canAct ? onStandPat : undefined}
                data-testid="button-stand-pat"
              >
                STAND PAT
              </button>
              <button
                style={{
                  ...base,
                  background: canAct && selectedCards.size > 0 ? 'linear-gradient(135deg, #7a5500, #C9A227)' : 'rgba(60,44,0,0.5)',
                  color: canAct && selectedCards.size > 0 ? '#fff' : 'rgba(255,255,255,0.25)',
                  boxShadow: canAct && selectedCards.size > 0 ? `0 0 14px ${Au(0.45)}` : 'none',
                }}
                disabled={!canAct || selectedCards.size === 0}
                onClick={canAct && selectedCards.size > 0 ? onDraw : undefined}
                data-testid="button-draw"
              >
                {selectedCards.size === 0 ? 'SELECT CARDS' : `DRAW ${selectedCards.size}`}
              </button>
            </div>
          </div>
        )}

        {/* BET phases */}
        {isBetPhase && isMyTurn && heroChips <= 0 && (
          <div data-testid="all-in-waiting" role="status" style={{ padding: '16px 12px', color: '#d97706', fontFamily: 'monospace', fontSize: 12, fontWeight: 800, letterSpacing: '0.12em', textAlign: 'center' }}>
            ALL IN · WAITING FOR THE HAND TO FINISH
          </div>
        )}
        {isBetPhase && isMyTurn && heroChips > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 11, fontFamily: 'monospace', color: Au(0.7), letterSpacing: '0.1em', textAlign: 'center', paddingTop: 2 }}>
              {phase.replace('_', ' ')} · RAISES {raisesThisRound}/{maxRaises}
            </div>
            {canRaise && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 11, color: 'rgba(148,163,184,0.7)', fontFamily: 'monospace', whiteSpace: 'nowrap' }}>RAISE $</span>
                <input
                  type="range"
                  min={50} max={Math.max(50, Math.min(500, heroChips - callAmt))} step={25}
                  value={raiseAmt}
                  onChange={e => setRaiseAmt(+e.target.value)}
                  data-testid="input-raise-amount"
                  style={{ flex: 1, accentColor: '#F59E0B' }}
                />
                <span style={{ fontSize: 11, color: '#FDE68A', fontFamily: 'monospace', minWidth: 36 }}>{raiseAmt}</span>
              </div>
            )}
            <div className="yard-action-buttons" style={{ display: 'flex', gap: 8 }}>
              <button style={foldStyle} disabled={!canAct} onClick={canAct ? onFold : undefined} data-testid="button-fold">
                FOLD
              </button>
              <button
                style={checkCallStyle}
                disabled={!canAct}
                onClick={canAct ? (canCheck ? onCheck : onCall) : undefined}
                data-testid={canCheck ? 'button-check' : 'button-call'}
              >
                {canCheck ? 'CHECK' : `CALL ${callAmt}`}
              </button>
              {canRaise && (
                <button
                  style={raiseStyle}
                  disabled={!canAct || !canRaise}
                  onClick={canAct && canRaise ? () => onRaise(raiseAmt + callAmt) : undefined}
                  data-testid="button-raise"
                >
                  RAISE
                </button>
              )}
            </div>
          </div>
        )}

        {/* DECLARE phase — branch order is authoritative-state-first
            (Detroit 2026-10-22): a real declaration, then the three
            distinct folded states (auto-fold / timeout / voluntary),
            then the transient unmade notice, then the legal buttons.
            hasActed alone cannot tell these apart: an auto-folded hero
            has acted without ever declaring. */}
        {isDeclare && (
          declaration === 'HIGH' || declaration === 'LOW' || declaration === 'SWING' ? (
            <div style={{ textAlign: 'center', padding: '14px 0 10px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
              <div style={{ fontSize: 11, fontFamily: 'monospace', color: Au(0.7), letterSpacing: '0.14em' }}>YOU DECLARED</div>
              <div style={{
                fontSize: 20, fontFamily: 'monospace', fontWeight: 900, letterSpacing: '0.14em',
                color: declaration === 'HIGH' ? '#FDE68A' : declaration === 'LOW' ? '#7dd3fc' : '#fbbf24',
                textShadow: declaration === 'HIGH' ? `0 0 16px ${Au(0.7)}` : declaration === 'LOW' ? `0 0 16px rgba(125,211,252,0.7)` : `0 0 16px ${Am(0.7)}`,
              }}>
                {declaration}
              </div>
              <div style={{ fontSize: 11, fontFamily: 'monospace', color: 'rgba(255,255,255,0.7)', letterSpacing: '0.08em' }}>Waiting for others…</div>
            </div>
          ) : heroStatus === 'folded' ? (
            <div role="alert" data-testid="box-chevy-declare-folded" style={{ textAlign: 'center', padding: '12px 0 10px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
              <div style={{ fontSize: 14, fontFamily: 'monospace', fontWeight: 900, letterSpacing: '0.1em', color: 'rgba(252,165,165,0.95)' }}>
                {heroFoldReason === 'declare-auto-invalid'
                  ? 'AUTO-FOLDED — NO MADE HAND'
                  : declaration === 'FOLD'
                    ? 'TIMED OUT — FOLDED'
                    : 'YOU FOLDED'}
              </div>
              {heroFoldReason === 'declare-auto-invalid' && validity?.detail ? (
                <div style={{ fontSize: 11, fontFamily: 'monospace', color: 'rgba(255,255,255,0.75)', letterSpacing: '0.05em' }}>{validity.detail}</div>
              ) : declaration === 'FOLD' ? (
                <div style={{ fontSize: 11, fontFamily: 'monospace', color: 'rgba(255,255,255,0.75)', letterSpacing: '0.05em' }}>No declaration was made before the clock ran out.</div>
              ) : null}
              <div style={{ fontSize: 11, fontFamily: 'monospace', color: 'rgba(255,255,255,0.7)', letterSpacing: '0.08em' }}>Waiting for others…</div>
            </div>
          ) : !cardsKnown || !isMade ? (
            <div role="alert" data-testid="box-chevy-declare-invalid" style={{ textAlign: 'center', padding: '10px 0', fontSize: 11, fontFamily: 'monospace', color: 'rgba(252,165,165,0.9)', letterSpacing: '0.06em' }}>
              {!cardsKnown ? 'HAND VALIDITY UNAVAILABLE — WAIT FOR ALL CARDS' : `NO MADE HAND — AUTO-FOLDING${validity?.detail ? ` · ${validity.detail}` : ''}`}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontSize: 11, fontFamily: 'monospace', color: Au(0.8), letterSpacing: '0.12em', textAlign: 'center', paddingTop: 4 }}>
                DECLARE HIGH · LOW · SWING
              </div>
              <div className="yard-action-buttons" style={{ display: 'flex', gap: 7 }}>
                <button onClick={() => onDeclare('HIGH')} data-testid="button-declare-high"
                  style={{ flex: 1, padding: '15px 8px', borderRadius: 12, fontSize: 14, fontFamily: 'monospace', fontWeight: 900, letterSpacing: '0.14em', textTransform: 'uppercase', border: 'none', cursor: 'pointer', background: 'linear-gradient(135deg, #7a5500, #C9A227)', color: '#fff', boxShadow: `0 0 22px ${Au(0.55)}, 0 4px 14px rgba(0,0,0,0.4)`, WebkitTapHighlightColor: 'transparent' }}>
                  HIGH
                </button>
                <button onClick={() => onDeclare('LOW')} data-testid="button-declare-low"
                  style={{ flex: 1, padding: '15px 8px', borderRadius: 12, fontSize: 14, fontFamily: 'monospace', fontWeight: 900, letterSpacing: '0.14em', textTransform: 'uppercase', cursor: 'pointer', background: 'rgba(20,14,0,0.9)', color: '#FDE68A', border: `2px solid ${Au(0.35)}`, boxShadow: `0 0 10px ${Au(0.12)}`, WebkitTapHighlightColor: 'transparent' }}>
                  LOW
                </button>
                <button onClick={() => onDeclare('SWING')} data-testid="button-declare-swing"
                  style={{ flex: 1, padding: '15px 8px', borderRadius: 12, fontSize: 14, fontFamily: 'monospace', fontWeight: 900, letterSpacing: '0.14em', textTransform: 'uppercase', cursor: 'pointer', background: 'linear-gradient(135deg, #7a5500, #C9A227)', color: '#fff', border: '2px solid rgba(253,230,138,0.85)', boxShadow: `0 0 22px ${Au(0.65)}, 0 4px 14px rgba(0,0,0,0.4)`, WebkitTapHighlightColor: 'transparent' }}>
                  SWING
                </button>
              </div>
              <div style={{ fontSize: 11, fontFamily: 'monospace', color: Pr(0.7), letterSpacing: '0.06em', textAlign: 'center' }}>
                SWING = must win both HIGH &amp; LOW — or forfeit
              </div>
            </div>
          )
        )}

        {/* Waiting for others (not your turn, not WAITING phase) */}
        {!isMyTurn && phase !== 'WAITING' && (
          <div style={{ textAlign: 'center', padding: '10px 0', fontSize: 11, fontFamily: 'monospace', color: 'rgba(255,255,255,0.7)', letterSpacing: '0.12em' }}>
            WAITING FOR OTHERS…
          </div>
        )}

      </div>
    </div>
  );
}
