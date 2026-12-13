import type { ModeRules } from '../shared/engine/modeRules';
import type { GenericTable } from './genericEngine';

/** Table plumbing calls these ports; mechanics belong to individual engines.
 *  The game rules are ModeRules (shared with practice, wave 5); bot-fill
 *  scheduling needs server timers and tables, so it stays here. */
export interface ModeEngine extends ModeRules {
  scheduleBotFill?(key: string, host: BotFillHost): void;
}

export interface BotFillHost {
  getTable(key: string): GenericTable | undefined;
  broadcast(table: GenericTable): void;
  startHand(table: GenericTable): void;
}
