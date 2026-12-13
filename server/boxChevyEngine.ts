import { BoxChevyRules } from '../shared/engine/modeRules';
import type { ModeEngine } from './modeEngine';

/** Box Chevy owns its draw sequence and made-hand declaration eligibility.
 *  The rules live in shared/engine/modeRules.ts (wave 5), shared with practice. */
export const BoxChevyEngine: ModeEngine = { ...BoxChevyRules };
