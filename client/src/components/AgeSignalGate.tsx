import { useEffect, useState, type ReactNode } from "react";
import { BrandBackground } from "./BrandBackground";
import { ChainMark } from "./ChainMark";
import { RouteFallback } from "./RouteFallback";
import { initialAgeDecision, resolveAgeDecision, type AgeDecision } from "@/lib/ageSignal";

/** The platform age decision. Synchronous on web and on a cached native
 *  answer; otherwise null until the OS answers (iOS shows its own sheet). */
export function useAgeDecision(): AgeDecision | null {
  const [decision, setDecision] = useState<AgeDecision | null>(() => initialAgeDecision());
  useEffect(() => {
    if (decision) return;
    let active = true;
    void resolveAgeDecision().then(d => { if (active) setDecision(d); });
    return () => { active = false; };
  }, [decision]);
  return decision;
}

/** Renders children only once the player is not a platform-reported minor.
 *  Wraps the whole app, above the profile provider: a blocked device never
 *  bootstraps a guest, never reaches sign-up, never reaches a table. */
export function AgeSignalGate({ decision, children }: { decision: AgeDecision | null; children: ReactNode }) {
  if (!decision) return <RouteFallback />;
  if (decision.block) return <UnderageBlockScreen />;
  return <>{children}</>;
}

export function UnderageBlockScreen() {
  return (
    <BrandBackground variant="welcome">
      <div className="min-h-[100dvh] flex flex-col items-center justify-center px-6 py-10" data-testid="screen-age-blocked">
        <div
          className="w-full max-w-sm rounded-2xl px-6 py-8 text-center flex flex-col items-center gap-5"
          style={{
            background: 'rgba(10,10,16,0.82)',
            border: '1px solid rgba(240,184,41,0.18)',
            boxShadow: '0 0 48px rgba(0,0,0,0.55), 0 0 1px rgba(240,184,41,0.12)',
          }}
        >
          <ChainMark width={32} color="rgba(240,184,41,0.95)" />
          <h1
            className="text-xl font-bold font-sans"
            style={{ color: 'rgba(255,255,255,0.93)' }}
            data-testid="text-age-blocked-title"
          >
            Adults only
          </h1>
          <p className="text-sm leading-relaxed" style={{ color: 'rgba(255,255,255,0.6)' }} data-testid="text-age-blocked-body">
            Chain Gang Poker is for players 18 and older. The age setting on this
            device shows you're under 18, so the app isn't available here.
          </p>
          <p className="text-xs leading-relaxed" style={{ color: 'rgba(255,255,255,0.38)' }}>
            If that setting is wrong, it can be changed in your Apple Account or
            Google Account settings. Chain Gang Poker doesn't see or store your birthdate.
          </p>
          <p className="text-xs leading-relaxed" style={{ color: 'rgba(255,255,255,0.38)' }}>
            Already have an account?{' '}
            <a href="https://chainggangpoker.com/delete-account" style={{ color: '#F59E0B', textDecoration: 'underline' }}>
              Request account deletion
            </a>
          </p>
        </div>
        <p className="mt-8 font-mono" style={{ fontSize: '12px', color: 'rgba(255,255,255,0.22)' }}>
          © 2026 DGM Entertainment LLC
        </p>
      </div>
    </BrandBackground>
  );
}
