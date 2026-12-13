interface StartSeat {
  id: string;
  presence?: string;
  chips?: number;
  status?: string;
}

export function hasFundedHuman(
  players: readonly StartSeat[],
  fundedSeats: ReadonlySet<string>,
): boolean {
  return players.some(player =>
    player.presence === 'human'
    && player.status === 'active'
    && player.chips !== undefined
    && player.chips > 0
    && fundedSeats.has(player.id)
  );
}

export function canStartNextHand(
  players: readonly StartSeat[],
  fundedSeats: ReadonlySet<string>,
): boolean {
  const eligible = players.filter(player =>
    player.status === 'active'
    && player.chips !== undefined
    && player.chips > 0
    && (player.presence === 'bot'
      || (player.presence === 'human' && fundedSeats.has(player.id)))
  );
  return eligible.length >= 2 && eligible.some(player => player.presence === 'human');
}
export type WaitingDealState = 'deal' | 'need-player' | 'rebuy';

/**
 * Client mirror of the server 'start' rule (WS5 WAITING unification):
 * starting fills reserved seats with bots first — but only on non-crew
 * tables with bots enabled — then requires two active participants.
 * So one seated human CAN deal in at a bot table, and genuinely cannot
 * at a crew / no-bots table. All three poker action bars key off this.
 */
export function waitingDealState(input: {
  heroChips: number;
  /** Human + bot seats currently occupied. */
  activeCount: number;
  /** Reserved seats the server would convert to bots on start. */
  reservedCount: number;
  botsEnabled: boolean;
  isClubTable: boolean;
}): WaitingDealState {
  if (input.heroChips <= 0) return 'rebuy';
  const botFill = input.botsEnabled && !input.isClubTable ? input.reservedCount : 0;
  return input.activeCount + botFill >= 2 ? 'deal' : 'need-player';
}
