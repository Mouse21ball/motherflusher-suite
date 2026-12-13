// ─── Lady Luck practice race (wave 3) ─────────────────────────────────────────
// Pure, client-local simulation of the live race rules in
// server/ladyluckEngine.ts: a shuffled 52-card deck is flipped one card at a
// time, each flip moves that suit one step, and the first suit to reach
// LADY_LUCK_FINISH wins. No wagers, no chips, no network (D-01).

import { SUITS, type LadyLuckSuit } from "@shared/modes/ladyluck";

export const LADY_LUCK_FINISH = 9;
const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"] as const;

export interface PracticeCard { rank: string; suit: LadyLuckSuit }

export interface PracticeRace {
  phase: "PICK" | "RACE" | "RESULT";
  pick: LadyLuckSuit | null;
  deck: PracticeCard[];                     // remaining, flipped from the end
  flipped: PracticeCard[];
  positions: Record<LadyLuckSuit, number>;
  winner: LadyLuckSuit | null;
}

/** Uniform integer in [0, n) from a crypto source, without modulo bias. */
export type RandomInt = (n: number) => number;

export const cryptoRandomInt: RandomInt = (n) => {
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % n;
  }
};

export function shuffledDeck(randomInt: RandomInt = cryptoRandomInt): PracticeCard[] {
  const deck: PracticeCard[] = SUITS.flatMap(suit => RANKS.map(rank => ({ rank, suit })));
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

const zeroPositions = (): Record<LadyLuckSuit, number> =>
  Object.fromEntries(SUITS.map(s => [s, 0])) as Record<LadyLuckSuit, number>;

export function newPracticeRace(): PracticeRace {
  return { phase: "PICK", pick: null, deck: [], flipped: [], positions: zeroPositions(), winner: null };
}

export function startPracticeRace(pick: LadyLuckSuit, randomInt: RandomInt = cryptoRandomInt): PracticeRace {
  return { phase: "RACE", pick, deck: shuffledDeck(randomInt), flipped: [], positions: zeroPositions(), winner: null };
}

/** One flip. A suit at LADY_LUCK_FINISH ends the race (a suit has 13 cards, so
 *  some suit always reaches 9 within 33 flips; the deck never runs out). */
export function flipPracticeCard(race: PracticeRace): PracticeRace {
  if (race.phase !== "RACE" || race.deck.length === 0) return race;
  const deck = race.deck.slice(0, -1);
  const card = race.deck[race.deck.length - 1];
  const positions = { ...race.positions, [card.suit]: race.positions[card.suit] + 1 };
  const won = positions[card.suit] >= LADY_LUCK_FINISH;
  return {
    ...race,
    deck,
    flipped: [...race.flipped, card],
    positions,
    phase: won ? "RESULT" : "RACE",
    winner: won ? card.suit : null,
  };
}

/** Runs a race to the end in one call (tests, and "skip to result"). */
export function runPracticeRaceToEnd(race: PracticeRace): PracticeRace {
  let r = race;
  while (r.phase === "RACE") r = flipPracticeCard(r);
  return r;
}
