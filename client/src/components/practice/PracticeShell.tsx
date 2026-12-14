import { useState, type ReactNode } from "react";
import { useLocation } from "wouter";

// Shared frame for the card-mode practice pages (wave 5): the same visit-only
// 18+ gate as Badugi and Lady Luck practice, a header that says plainly this
// is practice, and the reset / next-hand controls. No network (D-01).

export function PracticeAgeGate({ title, children }: { title: string; children: ReactNode }) {
  const [, setLocation] = useLocation();
  const [confirmed, setConfirmed] = useState(false);
  if (confirmed) return <>{children}</>;
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#0b0716] px-4 text-white">
      <section className="w-full max-w-md rounded-2xl border border-violet-200/20 bg-black/40 p-6 text-center shadow-2xl">
        <p className="text-xs font-bold uppercase tracking-[.2em] text-violet-200/70">{title} practice</p>
        <h1 className="mt-3 text-2xl font-black">Age confirmation</h1>
        <p className="mt-3 text-sm leading-relaxed text-white/70">You must be 18 or older to use this game. This confirmation is only held for this visit; practice does not read or write account data.</p>
        <button type="button" className="mt-6 rounded-xl bg-amber-300 px-5 py-3 font-bold text-[#150A2E] hover:bg-amber-200" onClick={() => setConfirmed(true)}>
          I am 18 or older — Continue
        </button>
        <button type="button" onClick={() => setLocation("/")} className="ml-3 rounded-xl border border-white/15 px-4 py-3 text-sm text-white/75 hover:bg-white/10">Exit</button>
      </section>
    </main>
  );
}

export function PracticeHeader({ title, heroChips, onReset }: { title: string; heroChips: number; onReset: () => void }) {
  const [, setLocation] = useLocation();
  return (
    <header className="flex flex-wrap items-center justify-between gap-2 px-3 pt-3 text-white">
      <div>
        <button onClick={() => setLocation("/")} className="text-xs text-violet-200/70 hover:text-white">← Lobby</button>
        <h1 className="text-lg font-black tracking-tight">{title} practice</h1>
        <p className="text-[11px] text-white/55">Bots only · practice chips · nothing is saved or credited</p>
      </div>
      <div className="flex items-center gap-2">
        <div className="rounded-xl border border-amber-300/20 bg-black/30 px-3 py-1.5 text-right">
          <div className="text-[10px] font-bold uppercase tracking-[.18em] text-amber-200/70">Practice stack</div>
          <div className="font-mono text-base font-bold text-amber-100">{heroChips.toLocaleString()}</div>
        </div>
        <button type="button" onClick={onReset} className="rounded-xl border border-white/15 px-3 py-2 text-xs text-white/75 hover:bg-white/10">
          Reset chips
        </button>
      </div>
    </header>
  );
}

/** Showdown / bust controls the live pages get from PostGameContinuation and the rescue modal. */
export function PracticeHandEnd({ showdown, busted, onNextHand, onReset }: {
  showdown: boolean; busted: boolean; onNextHand: () => void; onReset: () => void;
}) {
  if (busted) {
    return (
      <div className="flex flex-col items-center gap-2 p-4 text-center text-white">
        <p className="text-sm text-white/75">Out of practice chips.</p>
        <button type="button" onClick={onReset} className="rounded-xl bg-amber-300 px-5 py-3 font-bold text-[#150A2E] hover:bg-amber-200">Reset practice chips</button>
      </div>
    );
  }
  if (!showdown) return null;
  return (
    <div className="flex justify-center p-4">
      <button type="button" onClick={onNextHand} className="rounded-xl bg-amber-300 px-5 py-3 font-bold text-[#150A2E] hover:bg-amber-200">Next hand</button>
    </div>
  );
}
