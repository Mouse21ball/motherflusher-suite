import { useEffect, useState, Suspense } from "react";
import { Switch, Route, useLocation } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { WelcomeGate } from "@/components/WelcomeGate";
import { ColdStartSplash } from "@/components/ColdStartSplash";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { TableEscapeGuard } from "@/components/game/TableEscapeGuard";
import { ServerProfileProvider, useServerProfile } from "@/lib/useServerProfile";
import { initAnalytics } from "@/lib/analytics";
import { practiceModeFromPath } from "@/lib/practiceRoute";
import { isSessionReady, sessionReady } from "@/lib/session";
import { AgeSignalGate, useAgeDecision } from "@/components/AgeSignalGate";

// UNO prototype (Detroit 2026-10-13): bypasses WelcomeGate like the practice route.
// Finish pass 2026-11-02: DEV-gated like the 5-seat previews — production builds
// never serve this route (it fell through to NotFound instead of a live prototype).
function isProtoUnoPath(pathname: string): boolean {
  if (!import.meta.env.DEV) return false;
  const path = pathname.split(/[?#]/, 1)[0].replace(/\/+$/, "") || "/";
  return path === "/proto-uno";
}
import { billing } from "@/lib/billing";
import { music } from "@/lib/music";
import { MUSIC_CATALOG } from "@/lib/musicTracks";
import NotFound from "@/pages/not-found";
import Home from "@/pages/Home";
import Terms from "@/pages/Terms";
import Privacy from "@/pages/Privacy";
import JoinTable from "@/pages/JoinTable";
import InviteLanding from "@/pages/InviteLanding";
import ForgotPassword from "@/pages/ForgotPassword";
import ResetPassword from "@/pages/ResetPassword";
import { RouteFallback } from "@/components/RouteFallback";
import { lazyWithRetry } from "./lib/lazyWithRetry";
import { RouteErrorBoundary } from "./components/RouteErrorBoundary";

// ── Route-level code splitting (Phase 2 Batch 5, F13) ───────────────────────
// Heavy, non-entry screens load on demand so the entry chunk stays small:
// the four game tables first, then the secondary screens. The entry path —
// app shell, Home, the auth/welcome flow (incl. password reset), the legal
// pages linked from it, and the /join/:code deep-link redirect — stays
// eager so first paint and deep links never wait on a chunk fetch.
const BadugiGame = lazyWithRetry(() => import("@/pages/BadugiGame"));
const FlushedUpGame = lazyWithRetry(() => import("@/pages/FlushedUpGame"));
const BoxChevyGame = lazyWithRetry(() => import("@/pages/BoxChevyGame"));
const LadyLuck = lazyWithRetry(() => import("@/pages/LadyLuck"));
const LadyLuckSpectate = lazyWithRetry(() => import("@/pages/LadyLuckSpectate"));
const LadyLuckHistory = lazyWithRetry(() => import("@/pages/LadyLuckHistory"));
const PracticeBadugiPage = lazyWithRetry(() => import("@/pages/PracticeBadugiPage"));
const PracticeLadyLuckPage = lazyWithRetry(() => import("@/pages/PracticeLadyLuckPage"));
const PracticeFlushedUpPage = lazyWithRetry(() => import("@/pages/PracticeFlushedUpPage"));
const PracticeBoxChevyPage = lazyWithRetry(() => import("@/pages/PracticeBoxChevyPage"));
// P2 fix 23: the route was DEV-only but the unconditional import() still emitted
// a ProtoUno chunk into production. Gating the import itself lets Vite drop it.
const ProtoUno = import.meta.env.DEV ? lazyWithRetry(() => import("@/pages/ProtoUno")) : null;
const Profile = lazyWithRetry(() => import("@/pages/Profile"));
const Friends = lazyWithRetry(() => import("@/pages/Friends"));
const Leaderboard = lazyWithRetry(() => import("@/pages/Leaderboard"));
const Shop = lazyWithRetry(() => import("@/pages/Shop"));
const BonusCenter = lazyWithRetry(() => import("@/pages/BonusCenter"));
const CosmeticsStore = lazyWithRetry(() => import("@/pages/CosmeticsStore"));
const Crews = lazyWithRetry(() => import("@/pages/Crews"));
const Admin = lazyWithRetry(() => import("@/pages/Admin"));
const DeleteAccount = lazyWithRetry(() => import("@/pages/DeleteAccount"));
// Detroit 2026-10-19: /dev/5seat and /dev/bc5seat are DEV-only routes (see
// Router below), so their chunks are only ever requested in dev builds.
const FiveSeatPreviewPage = import.meta.env.DEV
  ? lazyWithRetry(() => import("@/pages/FiveSeatPreviewPage"))
  : null;
const BoxChevyFiveSeatMockupPage = import.meta.env.DEV
  ? lazyWithRetry(() => import("@/pages/BoxChevyFiveSeatMockupPage"))
  : null;
import { CelebrationHost } from "@/components/celebrations/CelebrationHost";
import { RateTheChainManager } from "@/components/RateTheChainManager";
import { VersionCheckBanner } from "@/components/VersionCheckBanner";
import { activatePushForProfile, deactivatePushForProfile } from "@/lib/pushNotifications";

// ── Combined profile-driven manager ──────────────────────────────────────────
// Shared profile state handles Diamond Elite background, music playback, and
// page-level profile consumers without issuing parallel guest-init requests.
const LADY_LUCK_PREFIX = '/ladyluck';
const GAME_ROUTE_PREFIXES = [
  '/badugi', '/flushedup', '/box-chevy', '/ladyluck',
];

function ProfileManager() {
  const [location] = useLocation();
  const { profile } = useServerProfile();
  const isGameRoute = GAME_ROUTE_PREFIXES.some(
    p => location === p || location.startsWith(p + '/') || location.startsWith(p + '?'),
  );

  // ── Diamond Elite background ─────────────────────────────────────────────
  useEffect(() => {
    const isDiamond = profile?.activeSubscriptionTier === 'diamond_elite';
    document.body.classList.toggle('diamond-elite-bg', isDiamond);
    return () => { document.body.classList.remove('diamond-elite-bg'); };
  }, [profile?.activeSubscriptionTier]);

  // Scope readability safeguards to menus, account screens, onboarding, and
  // shared overlays without changing the already-tuned game-table presentation.
  useEffect(() => {
    document.body.classList.toggle('non-game-readable', !isGameRoute);
    return () => { document.body.classList.remove('non-game-readable'); };
  }, [isGameRoute]);

  // ── Music: resolve track URL from profile + route ────────────────────────
  useEffect(() => {
    const isLadyLuck = location === LADY_LUCK_PREFIX
      || location.startsWith(LADY_LUCK_PREFIX + '/')
      || location.startsWith(LADY_LUCK_PREFIX + '?');
    const isGame = !isLadyLuck && GAME_ROUTE_PREFIXES.some(
      p => location === p || location.startsWith(p + '?')
    );

    let trackId: string | null = null;
    if (isLadyLuck)  trackId = profile?.equippedLadyLuckTrack ?? null;
    else if (isGame) trackId = profile?.equippedGameTrack     ?? null;
    else             trackId = profile?.equippedLobbyTrack    ?? null;

    const url = trackId
      ? (MUSIC_CATALOG.find(t => t.id === trackId)?.audioPath ?? null)
      : null;
    music.setTrackUrl(url);
  }, [location, profile?.equippedLobbyTrack, profile?.equippedGameTrack, profile?.equippedLadyLuckTrack]);

  return null;
}

function PushRegistrationManager() {
  const { profile } = useServerProfile();

  useEffect(() => {
    if (!profile?.profileId) return;
    void activatePushForProfile(profile.profileId).catch(() => {
      // Push is optional; settings surface errors when the player actively changes it.
    });
    return () => deactivatePushForProfile(profile.profileId);
  }, [profile?.profileId]);

  return null;
}

function Router() {
  return (
    <ErrorBoundary>
      <RouteErrorBoundary>
      <Suspense fallback={<RouteFallback />}>
      <Switch>
        <Route path="/" component={Home}/>
        <Route path="/missions" component={Home}/>
        <Route path="/profile" component={Profile}/>
        <Route path="/friends" component={Friends}/>
        <Route path="/leaderboard" component={Leaderboard}/>
        <Route path="/shop" component={Shop}/>
        <Route path="/cosmetics" component={CosmeticsStore}/>
        <Route path="/crews" component={Crews}/>
        <Route path="/bonus" component={BonusCenter}/>
        <Route path="/badugi" component={BadugiGame}/>
        <Route path="/practice/badugi" component={PracticeBadugiPage}/>
        {/* Detroit 2026-10-19: dev-only 5-seat preview. Gated by import.meta.env.DEV —
            this route does not exist in production builds. */}
        {import.meta.env.DEV && FiveSeatPreviewPage && <Route path="/dev/5seat" component={FiveSeatPreviewPage}/>}
        {/* Detroit 2026-10-21: dev-only Box Chevy 5-seat DESIGN MOCKUP (proposal, not a game). */}
        {import.meta.env.DEV && BoxChevyFiveSeatMockupPage && <Route path="/dev/bc5seat" component={BoxChevyFiveSeatMockupPage}/>}
        <Route path="/flushedup" component={FlushedUpGame}/>
        <Route path="/box-chevy" component={BoxChevyGame}/>
        <Route path="/ladyluck/history" component={LadyLuckHistory}/>
        <Route path="/ladyluck/spectate" component={LadyLuckSpectate}/>
        <Route path="/ladyluck" component={LadyLuck}/>
        <Route path="/join/:code" component={JoinTable}/>
        <Route path="/invite/crew/:code">{() => <InviteLanding kind="crew" />}</Route>
        <Route path="/invite/friend/:code">{() => <InviteLanding kind="friend" />}</Route>
        <Route path="/admin" component={Admin}/>
        <Route path="/terms" component={Terms}/>
        <Route path="/privacy" component={Privacy}/>
        <Route path="/delete-account" component={DeleteAccount}/>
        <Route path="/forgot-password" component={ForgotPassword}/>
        <Route path="/reset-password" component={ResetPassword}/>
        <Route component={NotFound} />
      </Switch>
      </Suspense>
      </RouteErrorBoundary>
    </ErrorBoundary>
  );
}

function App() {
  const [location] = useLocation();
  const practiceMode = practiceModeFromPath(location);
  const isStandalonePractice = practiceMode !== null;
  const isProtoUno = isProtoUnoPath(location);
  const isBypassRoute = isStandalonePractice || isProtoUno;

  // Wave 6: native 1.11 asks the OS for an age range first. A reported minor
  // never gets past here — no practice, no guest bootstrap (ServerProfileProvider),
  // no sign-up, no analytics or billing init. Web / no signal: cleared at once,
  // and WelcomeGate's self-attestation runs exactly as before.
  const ageDecision = useAgeDecision();
  const ageCleared = ageDecision !== null && !ageDecision.block;

  // Native 1.11: the session token is read from the Keychain/Keystore at launch
  // (async). Render the app once it is in memory, so no synchronous
  // getSessionToken() caller sees an empty session. Immediate on web.
  const [sessionLoaded, setSessionLoaded] = useState(isSessionReady);
  useEffect(() => {
    if (sessionLoaded) return;
    let active = true;
    void sessionReady.finally(() => { if (active) setSessionLoaded(true); });
    return () => { active = false; };
  }, [sessionLoaded]);

  useEffect(() => {
    if (!isBypassRoute && ageCleared) initAnalytics();
  }, [isStandalonePractice, ageCleared]);

  // FIX 1: initialize billing once at app startup after the native bridge is ready.
  // cordova-plugin-purchase injects window.CdvPurchase on the 'deviceready' event.
  // On web/dev the WebBillingStub.initialize() is a no-op and safe to call directly.
  // Fire-and-forget: errors are logged but never thrown so the rest of the app is
  // unaffected if Play Billing is unavailable.
  useEffect(() => {
    if (isBypassRoute || !ageCleared) return;
    let active = true;
    let waitingForDeviceReady = false;
    const init = () => {
      if (!active) return;
      billing
        .initialize()
        .then(() => console.log("[billing] initialized"))
        .catch(err => console.error("[billing] initialize failed:", err));
    };
    // window.cordova is present in Capacitor/Cordova native builds; absent on web.
    if ((window as any).cordova) {
      // Race A fix: deviceready may have already fired before this useEffect runs
      // (fast bundle load from local assets). If CdvPurchase is already injected,
      // call init() directly — the listener would never fire otherwise.
      if (typeof (window as any).CdvPurchase !== "undefined") {
        init();
      } else {
        waitingForDeviceReady = true;
        document.addEventListener("deviceready", init, { once: true });
      }
    } else {
      init();
    }
    return () => {
      active = false;
      if (waitingForDeviceReady) document.removeEventListener("deviceready", init);
    };
  }, [isStandalonePractice, ageCleared]);

  if (!ageCleared) return <AgeSignalGate decision={ageDecision}>{null}</AgeSignalGate>;

  // The practice route deliberately bypasses profile/session bootstrap,
  // billing initialization, session analytics, welcome identity persistence,
  // and the profile-driven manager. Its age check is visit-local in memory.
  // The UNO prototype route bypasses the same way (Detroit 2026-10-13).
  if (isBypassRoute) {
    return (
      <ErrorBoundary>
        <TooltipProvider>
          <Toaster />
          <div className="cgp-vignette" aria-hidden="true" />
          <RouteErrorBoundary>
          <Suspense fallback={<RouteFallback />}>
            {isProtoUno && ProtoUno ? <ProtoUno />
              : practiceMode === "ladyluck" ? <PracticeLadyLuckPage />
              : practiceMode === "flushedup" ? <PracticeFlushedUpPage />
              : practiceMode === "box_chevy" ? <PracticeBoxChevyPage />
              : <PracticeBadugiPage />}
          </Suspense>
          </RouteErrorBoundary>
        </TooltipProvider>
      </ErrorBoundary>
    );
  }

  if (!sessionLoaded) return <RouteFallback />;

  return (
    <QueryClientProvider client={queryClient}>
      <ServerProfileProvider>
        <TooltipProvider>
          <Toaster />
          <CelebrationHost />
          <RateTheChainManager />
          <VersionCheckBanner />
          <PushRegistrationManager />
          {/* Screen-edge vignette — always on top, no pointer events */}
          <div className="cgp-vignette" aria-hidden="true" />
          <ProfileManager />
          <ErrorBoundary>
            <ColdStartSplash>
              <WelcomeGate>
                <Router />
              </WelcomeGate>
            </ColdStartSplash>
          </ErrorBoundary>
          <TableEscapeGuard />
        </TooltipProvider>
      </ServerProfileProvider>
    </QueryClientProvider>
  );
}

export default App;
