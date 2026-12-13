export type LadyLuckRoom = 'pony' | 'thoroughbred' | 'champion';
export type LadyLuckSuit = 'spades' | 'hearts' | 'diamonds' | 'clubs';

export interface LadyLuckPlayer {
  id: string;
  name: string;
  chips: number;
  suit: LadyLuckSuit | null;
  wager: number;
  presence: 'human' | 'bot' | 'open';
  wagered: boolean;
  seatIndex: number;
}

export interface LadyLuckSideBet {
  playerId: string;
  playerName: string;
  suit: LadyLuckSuit;
  amount: number;
}

/** Authoritative race settlement (Dot P0 WS3) — built by the server from
 *  the actual ledger settlement, present only during RESULTS, cleared
 *  when the next round is set up. Clients display these amounts; they
 *  never infer payouts from pot/wager math. Additive: older clients
 *  ignore it. */
export interface LadyLuckSettlement {
  raceId: string;
  winningSuit: LadyLuckSuit;
  winnerId: string;
  /** Pot before rake. */
  grossPot: number;
  rake: number;
  /** Chips actually credited to the winner (grossPot - rake). */
  winnerPot: number;
  /** Net side-bet credits to seated players (winners only). */
  seatedPayouts: { playerId: string; net: number }[];
  /** Final queen positions when the race ended. */
  positions: Record<LadyLuckSuit, number>;
}

export interface LadyLuckState {
  /** Unique accounting key for the current round (not a user credential). */
  raceId?: string;
  phase: 'LOBBY' | 'SELECT' | 'WAGER' | 'RACE' | 'RESULTS' | 'BET';
  players: LadyLuckPlayer[];
  positions: Record<LadyLuckSuit, number>;
  flippedCards: { rank: string; suit: LadyLuckSuit }[];
  currentCard: { rank: string; suit: LadyLuckSuit } | null;
  winner: LadyLuckSuit | null;
  pot: number;
  sideBets: LadyLuckSideBet[];
  roomType: LadyLuckRoom;
  dealerIndex: number;
  currentPickIndex: number;
  claimedSuits: LadyLuckSuit[];
  /** Countdown seconds remaining before auto-start from LOBBY (null when not counting down) */
  startingIn: number | null;
  /** Seconds remaining in RESULTS window (10→0) */
  resultsTimeLeft: number | null;
  /** Seconds remaining in BET window (30→0) */
  betTimeLeft: number | null;
  /** How many spectators are watching this table */
  spectatorCount: number;
  /** Authoritative settlement for the finished race (RESULTS only). */
  settlement?: LadyLuckSettlement | null;
}

export const LADY_LUCK_ROOMS: Record<LadyLuckRoom, { minWager: number; maxWager: number; maxSideBet: number }> = {
  pony:         { minWager: 100,  maxWager: 500,   maxSideBet: 200  },
  thoroughbred: { minWager: 500,  maxWager: 2000,  maxSideBet: 1000 },
  champion:     { minWager: 2000, maxWager: 5000,  maxSideBet: 2500 },
};

/** P0 fix 6 (Dec 2026): bots always stake the room minimum.
 *  Lady Luck is winner-takes-all minus 5% rake. With bots staking uniformly in
 *  [min, max], a human always staking the minimum had expected value
 *  0.25 * 0.95 * (min + 3 * meanBotStake) - min > 0 in every room (Champion:
 *  about +969 chips per race), paid out of the house float. At the minimum the
 *  EV is -5% of the stake: the rake, as designed. */
export function ladyLuckBotWager(roomType: LadyLuckRoom): number {
  return LADY_LUCK_ROOMS[roomType].minWager;
}

export const SUITS: LadyLuckSuit[] = ['spades', 'hearts', 'diamonds', 'clubs'];

export const SUIT_SYMBOLS: Record<LadyLuckSuit, string> = {
  spades:   '♠',
  hearts:   '♥',
  diamonds: '♦',
  clubs:    '♣',
};

export const SUIT_COLORS: Record<LadyLuckSuit, string> = {
  spades:   '#ffffff',
  hearts:   '#e53935',
  diamonds: '#e53935',
  clubs:    '#ffffff',
};
