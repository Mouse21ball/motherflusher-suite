import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import { LADY_LUCK_ROOMS, ladyLuckBotWager, type LadyLuckRoom } from "../shared/modes/ladyluck";

const RAKE = 0.05;
/** Winner-takes-all over 4 suits, 5% rake: EV for a human staking `human` vs 3 bots. */
function humanEv(human: number, botStake: number): number {
  return 0.25 * (1 - RAKE) * (human + 3 * botStake) - human;
}

describe("P0 fix 6 — Lady Luck bots stake the room minimum", () => {
  const rooms = Object.keys(LADY_LUCK_ROOMS) as LadyLuckRoom[];

  it("bot stake is exactly the room minimum in every room", () => {
    for (const r of rooms) expect(ladyLuckBotWager(r)).toBe(LADY_LUCK_ROOMS[r].minWager);
  });

  it("no human stake has positive EV against bots (no house-funded faucet)", () => {
    for (const r of rooms) {
      const { minWager, maxWager } = LADY_LUCK_ROOMS[r];
      for (let stake = minWager; stake <= maxWager; stake += 100) {
        expect(humanEv(stake, ladyLuckBotWager(r))).toBeLessThanOrEqual(0);
      }
    }
  });

  it("documents the old faucet: uniform bot stakes made min-betting +EV", () => {
    const { minWager, maxWager } = LADY_LUCK_ROOMS.champion;
    expect(humanEv(minWager, (minWager + maxWager) / 2)).toBeGreaterThan(900);
  });

  it("engine no longer draws random bot stakes", () => {
    const src = readFileSync(resolve(__dirname, "../server/ladyluckEngine.ts"), "utf8");
    expect(src).not.toMatch(/Math\.random\(\)\s*\*\s*\(steps \+ 1\)/);
    expect(src.match(/ladyLuckBotWager\(/g)?.length).toBe(2);
  });

  it("house float grants are logged as an economy alert", () => {
    const src = readFileSync(resolve(__dirname, "../server/storage.ts"), "utf8");
    expect(src).toContain("[ECONOMY-ALERT] ladyluck_house_float_grant");
  });
});
