import { useEffect, useRef, useState } from "react";
import { useLocation, useParams } from "wouter";
import { ChainMark } from "@/components/ChainMark";
import { fire2 } from "@/lib/analytics";
import { apiFetch } from "@/lib/session";
import { useServerProfile } from "@/lib/useServerProfile";
import {
  isPlausibleInviteCode,
  normalizeInviteCode,
  type InviteKind,
} from "@/lib/inviteLinks";

// ─── Invite landing (Dot P0 WS2) ───────────────────────────────────────────
// /invite/crew/:code and /invite/friend/:code. Preview first (crew name +
// member count / friend display name), honest invalid state, then one JOIN
// action against the existing endpoints. Guests can join on their guest
// session — progress persists (WS2) — and get the account-protection prompt
// instead of a wall. The code never goes to analytics.

type Status = "looking" | "invalid" | "ready" | "joining" | "done" | "error";

const GOLD = "#F0B829";

export default function InviteLanding({ kind }: { kind: InviteKind }) {
  const [, navigate] = useLocation();
  const params = useParams<{ code: string }>();
  const { profile } = useServerProfile();
  const [status, setStatus] = useState<Status>("looking");
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [error, setError] = useState("");
  const firedRef = useRef(false);

  const code = normalizeInviteCode(params.code);

  useEffect(() => {
    if (!isPlausibleInviteCode(kind, code)) {
      if (!firedRef.current) { firedRef.current = true; fire2("deep_link_invalid", { kind }); }
      setStatus("invalid");
      return;
    }
    let cancelled = false;
    const previewUrl = kind === "crew" ? `/api/crews/preview/${code}` : `/api/friends/preview/${code}`;
    apiFetch(previewUrl)
      .then(async res => {
        if (cancelled) return;
        if (!res.ok) {
          if (!firedRef.current) { firedRef.current = true; fire2("deep_link_invalid", { kind }); }
          setStatus("invalid");
          return;
        }
        const d = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!firedRef.current) { firedRef.current = true; fire2("deep_link_opened", { kind }); }
        if (kind === "crew") {
          setTitle(d.name ?? "Crew");
          setSubtitle(`${d.memberCount ?? 0} member${d.memberCount === 1 ? "" : "s"} · joining costs 50◆`);
        } else {
          setTitle(d.displayName ?? "A player");
          setSubtitle("wants you in their corner");
        }
        setStatus("ready");
      })
      .catch(() => {
        if (!cancelled) { setError("Couldn't reach the yard. Check your connection and try again."); setStatus("error"); }
      });
    return () => { cancelled = true; };
  }, [kind, code]);

  async function join() {
    setStatus("joining");
    setError("");
    try {
      const res = kind === "crew"
        ? await apiFetch("/api/crews/join", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ invite_code: code }),
          })
        : await apiFetch("/api/friends/by-code", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code }),
          });
      const d = await res.json().catch(() => ({} as { error?: string }));
      if (!res.ok) {
        setError(d.error ?? "That didn't go through. Try again.");
        setStatus("ready");
        return;
      }
      if (kind === "crew") fire2("crew_joined", { via: "deep_link" });
      setStatus("done");
    } catch {
      setError("Couldn't reach the yard. Check your connection and try again.");
      setStatus("ready");
    }
  }

  const isGuest = profile != null && !profile.hasAuth;

  return (
    <div className="min-h-screen bg-[#05050A] flex items-center justify-center px-6">
      <div className="text-center space-y-4 max-w-sm w-full">
        <div className="flex justify-center">
          <div className={`w-12 h-12 rounded-xl border flex items-center justify-center ${status === "done" ? "border-[#00C896]/30 bg-[#00C896]/10" : "border-[#F0B829]/20"}`}>
            <ChainMark width={25} color={status === "done" ? "rgba(0,200,150,0.9)" : "rgba(240,184,41,0.85)"} />
          </div>
        </div>

        {status === "looking" && (
          <p className="text-white/50 text-xs font-mono tracking-widest uppercase animate-pulse">
            {kind === "crew" ? "Looking up crew…" : "Looking up invite…"}
          </p>
        )}

        {status === "invalid" && (
          <>
            <p className="text-white/70 text-sm font-mono" data-testid="text-invite-invalid">
              {kind === "crew" ? "That crew invite isn't valid." : "That friend invite isn't valid."}
            </p>
            <p className="text-white/40 text-xs">It may have expired or been replaced. Ask for a fresh link.</p>
            <button
              className="text-xs font-mono underline underline-offset-4"
              style={{ color: GOLD }}
              onClick={() => navigate("/")}
              data-testid="button-invite-home"
            >
              Back to home
            </button>
          </>
        )}

        {(status === "ready" || status === "joining") && (
          <>
            <p className="text-white/40 text-[10px] font-mono tracking-widest uppercase">
              {kind === "crew" ? "You've been invited to join" : "Friend invite"}
            </p>
            <h1 className="text-white text-2xl font-bold" data-testid="text-invite-title">{title}</h1>
            <p className="text-white/50 text-sm">{subtitle}</p>
            {error && <p className="text-red-300 text-sm" role="alert">{error}</p>}
            <button
              onClick={join}
              disabled={status === "joining"}
              className="w-full py-3 rounded-xl font-mono font-bold text-sm tracking-widest disabled:opacity-50"
              style={{ background: GOLD, color: "#150A2E", minHeight: 48 }}
              data-testid="button-invite-join"
            >
              {status === "joining" ? "…" : kind === "crew" ? "JOIN CREW · 50◆" : "SEND FRIEND REQUEST"}
            </button>
            {isGuest && (
              <p className="text-white/40 text-xs">
                You're playing as a guest — your progress is saved on this device.{" "}
                <button className="underline underline-offset-2" style={{ color: GOLD }} onClick={() => navigate("/profile")}>
                  Register to protect your place in the yard.
                </button>
              </p>
            )}
          </>
        )}

        {status === "done" && (
          <>
            <p className="text-[#00C896] text-sm font-mono tracking-widest uppercase" data-testid="text-invite-done">
              {kind === "crew" ? `You're in — welcome to ${title}` : "Request sent"}
            </p>
            <button
              className="w-full py-3 rounded-xl font-mono font-bold text-sm tracking-widest"
              style={{ background: GOLD, color: "#150A2E", minHeight: 48 }}
              onClick={() => navigate(kind === "crew" ? "/crews" : "/friends")}
              data-testid="button-invite-continue"
            >
              {kind === "crew" ? "GO TO YOUR CREW" : "GO TO FRIENDS"}
            </button>
          </>
        )}

        {status === "error" && (
          <>
            <p className="text-red-300 text-sm" role="alert">{error}</p>
            <button
              className="text-xs font-mono underline underline-offset-4"
              style={{ color: GOLD }}
              onClick={() => window.location.reload()}
              data-testid="button-invite-retry"
            >
              Try again
            </button>
          </>
        )}
      </div>
    </div>
  );
}
