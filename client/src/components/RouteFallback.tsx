// Phase 2 Batch 5 (F13): Suspense fallback for lazily-loaded routes.
// Deliberately mirrors the ColdStartSplash boot treatment — near-black
// background with the gold monospace status line — instead of introducing
// a new spinner style.
export function RouteFallback() {
  return (
    <div
      role="status"
      aria-label="Loading"
      style={{
        position: "fixed",
        inset: 0,
        display: "grid",
        placeItems: "center",
        background: "#05050A",
        zIndex: 9000,
      }}
    >
      <div
        style={{
          fontFamily: "monospace",
          fontSize: 12,
          color: "rgba(240,184,41,0.6)",
          letterSpacing: "0.08em",
        }}
      >
        Loading…
      </div>
    </div>
  );
}
