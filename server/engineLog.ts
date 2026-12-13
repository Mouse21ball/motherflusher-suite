// ─── Engine logger ────────────────────────────────────────────────────────────
// All log lines are prefixed with [engine:EVENT] so they can be grepped
// independently from general Express/WS traffic.
// Used by both the Badugi engine and the generic multi-mode engine.
// Never log card contents — only structural state (phase, pot, player IDs).

type Event =
  | 'TABLE_CREATE'
  | 'PLAYER_JOIN'
  | 'PLAYER_LEAVE'
  | 'PLAYER_DISCONNECT'
  | 'SPECTATOR_JOIN'
  | 'SPECTATOR_LEAVE'
  | 'SESSION_TAKEOVER'
  | 'RECONNECT_NEW_TAB'
  | 'RECONNECT_EXPIRED'
  | 'PHASE'
  | 'ACTION'
  | 'BOT'
  | 'RECONNECT'
  | 'PERSIST'
  | 'TURN_TIMEOUT'
  | 'ERROR';

type Detail = Record<string, string | number | boolean | undefined>;

function timestamp(): string {
  return new Date().toLocaleTimeString('en-US', {
    hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true,
  });
}

// Short table suffix — avoids flooding lines with full table codes.
function tid(tableId: string): string {
  return tableId.length > 8 ? `…${tableId.slice(-8)}` : tableId;
}

export function engineLog(event: Event, tableId: string, detail: Detail = {}): void {
  // Operational logging only; under Vitest it is pure noise (500+ lines/run)
  // and timer-fired lines can land after a test file's environment teardown.
  if (process.env.VITEST) return;
  const kvs = Object.entries(detail)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${v}`)
    .join(' ');
  const line = `${timestamp()} [engine:${event}] t=${tid(tableId)}${kvs ? ' ' + kvs : ''}`;
  if (event === 'ERROR') {
    console.error(line);
  } else {
    console.log(line);
  }
}
