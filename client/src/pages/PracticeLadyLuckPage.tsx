import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { SUITS, SUIT_SYMBOLS, SUIT_COLORS, type LadyLuckSuit } from "@shared/modes/ladyluck";
import { LADY_LUCK_FLIP_INTERVAL_MS } from "@shared/ladyluckTiming";
import {
  LADY_LUCK_FINISH,
  flipPracticeCard,
  newPracticeRace,
  runPracticeRaceToEnd,
  startPracticeRace,
  type PracticeRace,
} from "@/lib/practice/ladyLuckRace";

// Lady Luck practice (wave 3, D-01): a simulated race with no wagers, no chips
// and no account data. The race follows the live rules (one card per flip, the
// flipped card's suit moves one step, first to 9 wins).

const SUIT_NAME: Record<LadyLuckSuit, string> = { spades: "Spades", hearts: "Hearts", diamonds: "Diamonds", clubs: "Clubs" };

export default function PracticeLadyLuckPage() {
  const [, setLocation] = useLocation();
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [race, setRace] = useState<PracticeRace>(newPracticeRace);
  const [pick, setPick] = useState<LadyLuckSuit | null>(null);

  useEffect(() => {
    if (race.phase !== "RACE") return;
    const timer = window.setTimeout(() => setRace(r => flipPracticeCard(r)), LADY_LUCK_FLIP_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [race]);

  if (!ageConfirmed) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#0d0716] px-4 text-white">
        <section className="w-full max-w-md rounded-2xl border border-fuchsia-200/20 bg-black/40 p-6 text-center shadow-2xl">
          <p className="text-xs font-bold uppercase tracking-[.2em] text-fuchsia-200/70">Lady Luck practice</p>
          <h1 className="mt-3 text-2xl font-black">Age confirmation</h1>
          <p className="mt-3 text-sm leading-relaxed text-white/70">You must be 17 or older to use this game. This confirmation is only held for this visit; practice does not read or write account data.</p>
          <button type="button" className="mt-6 rounded-xl bg-amber-300 px-5 py-3 font-bold text-[#1a0b2e] hover:bg-amber-200" onClick={() => setAgeConfirmed(true)}>
            I am 17 or older — Continue
          </button>
          <button type="button" onClick={() => setLocation("/")} className="ml-3 rounded-xl border border-white/15 px-4 py-3 text-sm text-white/75 hover:bg-white/10">Exit</button>
        </section>
      </main>
    );
  }

  const current = race.flipped[race.flipped.length - 1] ?? null;
  const youWon = race.phase === "RESULT" && race.winner === race.pick;

  return (
    <main className="min-h-screen bg-[#0d0716] px-3 pb-24 pt-4 text-white sm:px-6">
      <div className="mx-auto max-w-3xl">
        <header className="mb-5">
          <button onClick={() => setLocation("/")} className="mb-2 text-xs text-fuchsia-200/70 hover:text-white">← Lobby</button>
          <h1 className="text-2xl font-black tracking-tight sm:text-3xl">Lady Luck practice</h1>
          <p className="mt-1 text-sm text-fuchsia-100/70">Pick a suit and watch the race · simulated only, no wagers, nothing is saved</p>
        </header>

        <section className="rounded-[28px] border border-fuchsia-200/10 bg-gradient-to-b from-[#24103d] to-[#0d0716] p-4 shadow-2xl sm:p-7">
          <div className="mb-4 flex items-center justify-between text-sm">
            <span className="font-semibold">{race.phase === "PICK" ? "Choose your suit" : race.phase === "RACE" ? "And they're off" : "Race over"}</span>
            <span className="font-mono text-white/60">First to {LADY_LUCK_FINISH} wins · {race.flipped.length} flips</span>
          </div>

          <div className="space-y-2" aria-label="Race track">
            {SUITS.map(suit => (
              <div key={suit} className={`flex items-center gap-3 rounded-xl border px-3 py-2 ${race.pick === suit ? "border-amber-300/60 bg-amber-300/5" : "border-white/10"}`}>
                <span className="w-24 text-sm font-bold" style={{ color: SUIT_COLORS[suit] }}>{SUIT_SYMBOLS[suit]} {SUIT_NAME[suit]}</span>
                <div className="relative h-6 flex-1 rounded-full bg-black/40" role="progressbar" aria-valuemin={0} aria-valuemax={LADY_LUCK_FINISH} aria-valuenow={race.positions[suit]} aria-label={`${SUIT_NAME[suit]} position`}>
                  <div
                    className="absolute inset-y-0 left-0 rounded-full transition-all duration-300"
                    style={{ width: `${(race.positions[suit] / LADY_LUCK_FINISH) * 100}%`, background: SUIT_COLORS[suit], opacity: 0.85 }}
                  />
                </div>
                <span className="w-6 text-right font-mono text-sm">{race.positions[suit]}</span>
              </div>
            ))}
          </div>

          <div className="mt-5 flex min-h-12 flex-wrap items-center justify-center gap-2">
            {race.phase === "PICK" && (
              <>
                {SUITS.map(suit => (
                  <button
                    key={suit}
                    type="button"
                    aria-pressed={pick === suit}
                    onClick={() => setPick(suit)}
                    className={`rounded-xl border px-4 py-3 font-bold ${pick === suit ? "border-amber-300 bg-amber-300/15" : "border-white/15 hover:bg-white/10"}`}
                    style={{ color: SUIT_COLORS[suit] }}
                  >
                    {SUIT_SYMBOLS[suit]} {SUIT_NAME[suit]}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={!pick}
                  onClick={() => pick && setRace(startPracticeRace(pick))}
                  className="rounded-xl bg-amber-300 px-5 py-3 font-bold text-[#1a0b2e] hover:bg-amber-200 disabled:opacity-40"
                >
                  Start practice race
                </button>
              </>
            )}
            {race.phase === "RACE" && (
              <>
                {current && (
                  <span className={`rounded-lg bg-[#fffdf7] px-3 py-2 font-black ${current.suit === "hearts" || current.suit === "diamonds" ? "text-red-600" : "text-slate-950"}`} aria-live="polite">
                    {current.rank}{SUIT_SYMBOLS[current.suit]}
                  </span>
                )}
                <button type="button" onClick={() => setRace(r => runPracticeRaceToEnd(r))} className="rounded-xl border border-white/20 px-4 py-3 text-sm hover:bg-white/10">
                  Skip to finish
                </button>
              </>
            )}
            {race.phase === "RESULT" && race.winner && (
              <div className="w-full text-center">
                <p className="text-lg font-black" role="status">
                  {SUIT_SYMBOLS[race.winner]} {SUIT_NAME[race.winner]} win{youWon ? " — your pick!" : ""}
                </p>
                {!youWon && race.pick && <p className="mt-1 text-sm text-white/60">You picked {SUIT_NAME[race.pick]}.</p>}
                <button type="button" onClick={() => { setRace(newPracticeRace()); setPick(null); }} className="mt-3 rounded-xl bg-amber-300 px-5 py-3 font-bold text-[#1a0b2e] hover:bg-amber-200">
                  Practice another race
                </button>
              </div>
            )}
          </div>

          <p className="mt-4 text-center text-[11px] text-white/40">Practice races are simulated on this device. No chips are wagered or won, and nothing counts toward missions, championships or mastery.</p>
        </section>
      </div>
    </main>
  );
}
