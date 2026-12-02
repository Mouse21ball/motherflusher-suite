// ─── useTableRoom ─────────────────────────────────────────────────────────────
// Maintains a WebSocket connection for a player's seat in a room.
// Announces presence on mount, releases seat on unmount.
// Handles reconnection automatically.
// Game state does NOT flow through this channel yet — that is Tier 2.

import { useEffect, useRef } from 'react';
import { ensurePlayerIdentity } from './persistence';
import { apiFetch } from './session';
import { apiUrl, wsUrl } from './apiConfig';
import { SocketLiveness, nextGameBackoffMs, onNetworkWake } from './socketLiveness';

export interface RoomSeat {
  seatId: string;
  playerId: string;
  name: string;
}

export interface RoomState {
  tableId: string;
  humanCount: number;
  seats: RoomSeat[];
}

interface UseTableRoomOptions {
  tableId: string;
  modeId: string;
  seatId?: string;
  onRoomUpdate?: (state: RoomState) => void;
}

export function useTableRoom({ tableId, modeId, seatId = 'p1', onRoomUpdate }: UseTableRoomOptions): void {
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const backoffAttemptRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    // F9: ping/watchdog so a half-open socket is closed and the reconnect
    // below actually runs instead of the room silently freezing.
    const liveness = new SocketLiveness();
    liveness.start();

    // One connect at a time (onclose timer + wake events can overlap).
    let connectInFlight: Promise<void> | null = null;
    function connectOnce(): Promise<void> {
      if (!connectInFlight) connectInFlight = connect().finally(() => { connectInFlight = null; });
      return connectInFlight;
    }

    async function connect() {
      if (!mountedRef.current) return;

      const identity = ensurePlayerIdentity();
      // Exchange the authenticated session for a short-lived WS ticket so the
      // long-lived session token never appears in the WS upgrade URL.
      let ticket: string | null = null;
      try {
        const ticketRes = await apiFetch(apiUrl('/api/auth/ws-ticket'));
        if (ticketRes.ok) { const j = await ticketRes.json(); ticket = j.ticket ?? null; }
      } catch {}
      const url = wsUrl(ticket);

      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        // WebSocket not supported or blocked — fail silently, game still works
        return;
      }

      wsRef.current = ws;
      liveness.attach(ws);

      ws.onopen = () => {
        if (!mountedRef.current) { ws.close(); return; }
        backoffAttemptRef.current = 0;
        liveness.noteActivity();
        ws.send(JSON.stringify({
          type: 'join',
          tableId,
          modeId,
          playerId: identity.id,
          name: identity.name,
          seatId,
        }));
      };

      ws.onmessage = (event: MessageEvent) => {
        liveness.noteActivity();
        try {
          const msg = JSON.parse(event.data as string);
          if (msg.type === 'session_expired') {
            // Server closed this connection because the session token expired.
            // Stop reconnecting — the user must re-authenticate.
            mountedRef.current = false;
            ws.close();
            return;
          }
          if (msg.type === 'room_update' && onRoomUpdate) {
            onRoomUpdate({
              tableId: msg.tableId as string,
              humanCount: msg.humanCount as number,
              seats: msg.seats as RoomSeat[],
            });
          }
        } catch {}
      };

      ws.onclose = () => {
        if (!mountedRef.current) return;
        // Exponential backoff, capped for game sockets (socketLiveness).
        reconnectRef.current = setTimeout(connectOnce, nextGameBackoffMs(backoffAttemptRef.current++));
      };

      ws.onerror = () => ws.close();
    }

    // Wake = page visible again or network back: restart the backoff and
    // reconnect a dead/closing socket now.
    const offWake = onNetworkWake(() => {
      backoffAttemptRef.current = 0;
      if (!mountedRef.current) return;
      const ws = wsRef.current;
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        if (reconnectRef.current) { clearTimeout(reconnectRef.current); reconnectRef.current = null; }
        void connectOnce();
      }
    });

    void connectOnce();

    return () => {
      mountedRef.current = false;
      offWake();
      liveness.stop();

      if (reconnectRef.current) {
        clearTimeout(reconnectRef.current);
        reconnectRef.current = null;
      }

      const ws = wsRef.current;
      if (ws) {
        // Graceful leave before close
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ type: 'leave', tableId, playerId: ensurePlayerIdentity().id }));
          } catch {}
        }
        ws.close();
        wsRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableId, modeId, seatId]);
}
