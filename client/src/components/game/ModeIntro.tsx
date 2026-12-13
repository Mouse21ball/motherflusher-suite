import { useState, useEffect, useCallback, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { X, ChevronRight, ChevronLeft, Lightbulb } from "lucide-react";

interface ModeIntroProps {
  modeId: string;
  title: string;
  objective: string;
  steps: string[];
  accentColor: string;
  proTip?: string;
  /** True when the server profile shows this player has already played
   *  hands (handsPlayed > 0). Returning players skip the 3-page carousel
   *  and get a one-line reminder card instead; FULL RULES swaps back to
   *  the full carousel on demand. False while the profile is still
   *  loading — the full carousel is the safe default. */
  returningPlayer?: boolean;
  /** Called when the sheet is dismissed (after the mode is marked seen). */
  onDismiss?: () => void;
}

const STORAGE_KEY = "poker_table_intro_seen_v2";

function getSeenModes(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    // A non-array stored value (older build, hand-edited storage) must read
    // as "nothing seen" — calling .includes on it crashed mode entry.
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function markSeen(modeId: string) {
  const seen = getSeenModes();
  if (!seen.includes(modeId)) { seen.push(modeId); localStorage.setItem(STORAGE_KEY, JSON.stringify(seen)); }
}

/** True once the player has dismissed this mode's intro sheet. */
export function hasSeenModeIntro(modeId: string): boolean {
  return getSeenModes().includes(modeId);
}

/**
 * ModeIntroGate — the first-visit seating hold (P1, 2026-11-06).
 *
 * The intro sheet used to mount INSIDE the live game page, so it opened
 * over an already-dealt hand with the turn clock running. The gate
 * inverts that: for a first-time entrant the game page (and with it the
 * join, the seating and the deal) does not mount at all until the sheet
 * is dismissed. Returning players (intro already seen) pass straight
 * through with no extra render.
 */
export function ModeIntroGate({ modeId, children }: { modeId: string; children: ReactNode }) {
  const intro = MODE_INTROS[modeId];
  const [blocked, setBlocked] = useState(() => !!intro && !hasSeenModeIntro(modeId));

  if (!blocked || !intro) return <>{children}</>;

  return (
    <div style={{ height: '100dvh', background: '#0B0B0D' }}>
      <ModeIntro modeId={modeId} {...intro} onDismiss={() => setBlocked(false)} />
    </div>
  );
}

// ── Progress dots ─────────────────────────────────────────────────────────────
function Dots({ total, current }: { total: number; current: number }) {
  return (
    <div className="flex gap-1.5 items-center justify-center">
      {Array.from({ length: total }).map((_, i) => (
        <div
          key={i}
          className="rounded-full transition-all duration-300"
          style={{
            width:  i === current ? 16 : 6,
            height: 6,
            backgroundColor: i === current ? '#C9A227' : 'rgba(255,255,255,0.15)',
          }}
        />
      ))}
    </div>
  );
}

// ── Slide 0: What & Why ────────────────────────────────────────────────────────
// P1 (2026-11-06): the SignatureTraceGlow wrapper is GONE from this slide.
// Its fixed-aspect SVG rect (viewBox 100x40, preserveAspectRatio="none")
// never matched the panel's real radius, so it painted a second, offset
// outline around the accent panel — the double-outline edge artifact on
// the Badugi (green) and Lady Luck (red) sheets. The panel stands alone.
function SlideObjective({ title, objective, accentColor }: { title: string; objective: string; accentColor: string }) {
  return (
    <div className="flex flex-col gap-4">
      <div className={`rounded-xl px-5 py-5 bg-gradient-to-br ${accentColor} flex flex-col gap-2`}>
        <h2 className="text-xl font-bold text-white/90 font-sans tracking-tight" data-testid="text-intro-title">{title}</h2>
        <p className="text-white/60 text-sm leading-relaxed">{objective}</p>
      </div>
    </div>
  );
}

// ── Slide 1: How to play ──────────────────────────────────────────────────────
function SlideHowTo({ steps }: { steps: string[] }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[12px] font-mono uppercase tracking-[0.22em] text-white/60 mb-1">How it works</p>
      <ol className="space-y-2.5">
        {steps.map((step, i) => (
          <li key={i} className="flex gap-3 items-start">
            <span
              className="w-6 h-6 rounded-full flex items-center justify-center text-[12px] font-black shrink-0 mt-0.5 font-mono border"
              style={{ background: 'rgba(201,162,39,0.12)', borderColor: 'rgba(201,162,39,0.25)', color: 'rgba(201,162,39,0.80)' }}
            >
              {i + 1}
            </span>
            <span className="text-sm text-white/60 leading-relaxed">{step}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

// ── Slide 2: Pro tip ──────────────────────────────────────────────────────────
function SlideProTip({ proTip, onDismiss }: { proTip: string; onDismiss: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl px-4 py-4 border border-[#C9A227]/20 bg-[#C9A227]/[0.04] flex gap-3 items-start">
        <span className="shrink-0" style={{ color: '#C9A227' }}><Lightbulb size={18} /></span>
        <p className="text-sm text-white/60 leading-relaxed">{proTip}</p>
      </div>
      <Button
        onClick={onDismiss}
        className="w-full font-bold uppercase tracking-wider bg-[#C9A227] hover:bg-[#D4B44A] text-[#0B0B0D]"
        size="lg"
        data-testid="button-intro-start"
      >
        Let's Play
      </Button>
      <p className="text-center text-[12px] text-white/60 font-mono tracking-wider">
        Help opens the full rules; this intro will not reopen after dismissal
      </p>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────
export function ModeIntro({ modeId, title, objective, steps, accentColor, proTip, returningPlayer = false, onDismiss }: ModeIntroProps) {
  const [visible, setVisible] = useState(false);
  const [page, setPage] = useState(0);
  const [showFullRules, setShowFullRules] = useState(false);
  const totalPages = proTip ? 3 : 2;

  useEffect(() => {
    const seen = getSeenModes();
    // Returning players always get the reminder card on entry; first-timers
    // get the full carousel until they dismiss it once. Deps include
    // returningPlayer so a late-arriving profile swaps the variant live.
    if (returningPlayer) {
      setShowFullRules(false);
      setVisible(true);
    } else if (!seen.includes(modeId)) {
      setVisible(true);
    } else {
      setVisible(false);
    }
  }, [modeId, returningPlayer]);

  const dismiss = useCallback(() => {
    markSeen(modeId);
    setVisible(false);
    onDismiss?.();
  }, [modeId, onDismiss]);

  const next = useCallback(() => {
    if (page < totalPages - 1) setPage(p => p + 1);
    else dismiss();
  }, [page, totalPages, dismiss]);

  const prev = useCallback(() => {
    if (page > 0) setPage(p => p - 1);
  }, [page]);

  if (!visible) return null;

  // Returning player: one-line reminder card instead of the carousel.
  if (returningPlayer && !showFullRules) {
    return (
      <div
        className="fixed inset-0 z-[100] flex items-center justify-center bg-[#0B0B0D]/92 backdrop-blur-md p-4"
        role="dialog"
        aria-labelledby="mode-intro-title"
        data-testid="overlay-mode-intro"
      >
        <div className="w-full max-w-sm bg-[#141417] border border-white/[0.05] rounded-2xl shadow-2xl overflow-hidden anim-slide-up">
          <div className="px-5 pt-5 pb-5 flex flex-col gap-4">
            <SlideObjective title={title} objective={objective} accentColor={accentColor} />
            <Button
              onClick={dismiss}
              className="w-full min-h-[48px] font-bold uppercase tracking-wider bg-[#C9A227] hover:bg-[#D4B44A] text-[#0B0B0D]"
              size="lg"
              data-testid="button-intro-reminder-play"
            >
              Play
            </Button>
            <Button
              variant="outline"
              onClick={() => { setPage(0); setShowFullRules(true); }}
              className="w-full min-h-[48px] font-bold uppercase tracking-wider border-white/[0.12] text-white/80 hover:text-white hover:bg-white/[0.03]"
              size="lg"
              data-testid="button-intro-full-rules"
            >
              Full Rules
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-[#0B0B0D]/92 backdrop-blur-md p-4"
      role="dialog"
      aria-labelledby="mode-intro-title"
      data-testid="overlay-mode-intro"
    >
      <div className="w-full max-w-sm bg-[#141417] border border-white/[0.05] rounded-2xl shadow-2xl overflow-hidden anim-slide-up">

        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-4 pb-3">
          <Dots total={totalPages} current={page} />
          <button
            onClick={dismiss}
            aria-label="Close"
            className="px-3.5 -mr-1 min-h-[44px] flex items-center justify-center gap-1.5 text-[12px] font-bold uppercase tracking-wider text-white/70 hover:text-white transition-colors rounded-full border border-white/[0.12] touch-manipulation"
            data-testid="button-intro-dismiss"
          >
            <X className="w-4 h-4" />
            Skip
          </button>
        </div>

        {/* Slide content */}
        <div className="px-5 pb-2 min-h-[220px] max-h-[60vh] overflow-y-auto">
          {page === 0 && <SlideObjective title={title} objective={objective} accentColor={accentColor} />}
          {page === 1 && <SlideHowTo steps={steps} />}
          {page === 2 && proTip && <SlideProTip proTip={proTip} onDismiss={dismiss} />}
        </div>

        {/* Nav footer — only on non-final slides */}
        {page < totalPages - 1 && (
          <div className="px-5 pb-5 pt-3 flex gap-2">
            {page > 0 && (
              <Button
                variant="outline"
                size="lg"
                onClick={prev}
                className="flex-shrink-0 border-white/[0.06] text-white/60 hover:text-white/60 hover:bg-white/[0.03]"
                data-testid="button-intro-prev"
              >
                <ChevronLeft className="w-4 h-4" />
              </Button>
            )}
            <Button
              size="lg"
              onClick={next}
              className="flex-1 font-bold uppercase tracking-wider bg-[#C9A227] hover:bg-[#D4B44A] text-[#0B0B0D] flex items-center justify-center gap-1.5"
              data-testid="button-intro-next"
            >
              {page === 0 ? 'How to Play' : 'Pro Tips'}
              <ChevronRight className="w-4 h-4" />
            </Button>
          </div>
        )}

        {/* On last slide when no proTip */}
        {page === totalPages - 1 && !proTip && (
          <div className="px-5 pb-5 pt-3">
            <Button
              onClick={dismiss}
              className="w-full font-bold uppercase tracking-wider bg-[#C9A227] hover:bg-[#D4B44A] text-[#0B0B0D]"
              size="lg"
              data-testid="button-intro-start"
            >
              Got it — Let's Play
            </Button>
            <p className="text-center text-[12px] text-white/60 mt-2.5 font-mono tracking-wider">
              Help opens the full rules; this intro will not reopen after dismissal
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Mode intro content ────────────────────────────────────────────────────────

export const MODE_INTROS: Record<string, Omit<ModeIntroProps, "modeId">> = {
  badugi: {
    title: "Badugi",
    objective: "Build a valid Badugi: four cards that all have different ranks AND different suits. Lowest valid Badugi wins the Low pot, highest wins High.",
    steps: [
      "Receive 4 face-down cards",
      "Swap duplicates across 3 draw rounds (3, 2, then 1 card max)",
      "Declare High, Low, or Fold at the declare round",
      "One final betting round, then cards are revealed",
    ],
    proTip: "A-2-3-4 with all different suits is the perfect Low Badugi. Even a 3-card Badugi beats any 2-card hand — partial Badugi still qualifies.",
    accentColor: "from-emerald-800/60 to-[#141417]",
  },
  flushed_up: {
    title: "Flushed Up",
    objective: "Forget pairs and straights — only suits count. Your hand is scored by your biggest suit group: the longest suit wins, and five of a suit is a flush, the best there is. No flush required — even a two-card suit can take the pot.",
    steps: [
      "Receive 5 cards, then bet in the first betting round",
      "Three draw rounds let you replace up to 3, then 2, then 1 card",
      "A betting round follows each draw, for 4 betting rounds total",
      "No declaration: at showdown, the biggest suit group wins; equal groups compare by card ranks",
    ],
    proTip: "Keep every card of your biggest suit, even the little ones — a low card in your suit beats a King off-suit. Draw toward four or five of a suit.",
    accentColor: "from-indigo-800/60 to-[#141417]",
  },
  ladyluck: {
    title: "Lady Luck",
    objective: "Pick a suit, then watch the cards flip. First suit seen 9 times wins the pot.",
    steps: [
      "Choose one of the four suits (not a Queen), starting left of the dealer",
      "Wager in 100-chip increments: Pony 100–500, Thoroughbred 500–2K, Champion 2K–5K",
      "Cards flip one at a time; first suit to 9 wins",
      "Main wager goes to the winning suit's pot, minus rake",
    ],
    proTip: "Side bets are separate from the main pot: a winning side bet pays 2.5× gross, minus rake. Skip them and play main wager only if you prefer.",
    accentColor: "from-rose-800/60 to-[#141417]",
  },
  box_chevy: {
    title: "Box Chevy",
    objective: "5 hole cards + 5 shared community cards (always visible). Three draw rounds let you swap up to 3/2/1 hole cards. All 10 combined cards must have unique ranks to qualify. Declare HIGH, LOW, or SWING.",
    steps: [
      "5 hole cards dealt to you, 5 community cards face-up in the center",
      "Draw 1: discard up to 3 hole cards, get replacements",
      "Draw 2: discard up to 2, Draw 3: discard up to 1",
      "No pair across all 10 cards = made hand. Declare HIGH / LOW / SWING",
    ],
    proTip: "The community cards are visible from the start — use them to decide which hole cards to keep. If a hole card shares a rank with any community card, discard it immediately. Without a made hand (unique ranks across all 10), you're auto-folded.",
    accentColor: "from-blue-900/60 to-[#0a1628]",
  },
};
