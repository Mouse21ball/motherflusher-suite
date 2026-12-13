// Wave 3 — practice modes: routes, the Lady Luck practice race, and D-01
// (practice is non-competitive: no currency, missions, championship or mastery credit).
import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { practiceModeFromPath, isPracticeBadugiPath, practicePath } from "../client/src/lib/practiceRoute";
import {
  LADY_LUCK_FINISH, flipPracticeCard, newPracticeRace, runPracticeRaceToEnd, shuffledDeck, startPracticeRace,
  type RandomInt,
} from "../client/src/lib/practice/ladyLuckRace";

const ROOT = resolve(__dirname, "..");

/** Deterministic RNG for repeatable races. */
function seeded(seed: number): RandomInt {
  let s = seed >>> 0;
  return n => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s % n; };
}

describe("Wave 3 — practice routes", () => {
  it("maps /practice/<mode> for listed modes only", () => {
    expect(practiceModeFromPath("/practice/badugi")).toBe("badugi");
    expect(practiceModeFromPath("/practice/ladyluck/?x=1")).toBe("ladyluck");
    expect(practiceModeFromPath("/practice/unknown")).toBeNull();
    expect(practiceModeFromPath("/practice")).toBeNull();
    expect(practiceModeFromPath("/table/badugi")).toBeNull();
    expect(practicePath("ladyluck")).toBe("/practice/ladyluck");
  });

  it("the Badugi helpers keep their old meaning", () => {
    expect(isPracticeBadugiPath("/practice/badugi#coach")).toBe(true);
    expect(isPracticeBadugiPath("/practice/ladyluck")).toBe(false);
  });
});

describe("Wave 3 — Lady Luck practice race follows the live rules", () => {
  it("a full 52-card deck, every card once", () => {
    const deck = shuffledDeck(seeded(7));
    expect(deck.length).toBe(52);
    expect(new Set(deck.map(c => c.rank + c.suit)).size).toBe(52);
  });

  it("each flip moves only the flipped suit; first to 9 wins and the race stops", () => {
    for (let seed = 1; seed <= 200; seed++) {
      let race = startPracticeRace("hearts", seeded(seed));
      let flips = 0;
      while (race.phase === "RACE") {
        const before = race.positions;
        race = flipPracticeCard(race);
        flips++;
        const card = race.flipped[race.flipped.length - 1];
        expect(race.positions[card.suit]).toBe(before[card.suit] + 1);
      }
      expect(race.phase).toBe("RESULT");
      expect(race.positions[race.winner!]).toBe(LADY_LUCK_FINISH);
      expect(Object.values(race.positions).filter(p => p >= LADY_LUCK_FINISH).length).toBe(1);
      expect(flips).toBeLessThanOrEqual(33);
      expect(flipPracticeCard(race)).toBe(race);   // no flips after the result
    }
  });

  it("skip-to-finish lands on the same result as flipping one by one", () => {
    const a = runPracticeRaceToEnd(startPracticeRace("spades", seeded(42)));
    let b = startPracticeRace("spades", seeded(42));
    while (b.phase === "RACE") b = flipPracticeCard(b);
    expect(a.winner).toBe(b.winner);
    expect(a.flipped.length).toBe(b.flipped.length);
  });

  it("a fresh race has no pick and no positions", () => {
    const r = newPracticeRace();
    expect(r.phase).toBe("PICK");
    expect(Object.values(r.positions).every(p => p === 0)).toBe(true);
  });
});

describe("Wave 3 — D-01: practice never talks to the server", () => {
  const NETWORK = /apiFetch|apiUrl|@\/lib\/session|@\/lib\/apiConfig|@\/lib\/analytics|\bfetch\(|WebSocket|sendBeacon|useServerProfile|@\/lib\/billing/;
  // The guided first Badugi hand ends with the one-time welcome kit (server-enforced
  // once per account). These are the only network lines allowed in practice code.
  const ALLOWED: Record<string, RegExp[]> = {
    "client/src/pages/PracticeBadugiPage.tsx": [
      /const \{ apiFetch \} = await import\('@\/lib\/session'\);/,
      /const \{ apiUrl \} = await import\('@\/lib\/apiConfig'\);/,
      /await apiFetch\(apiUrl\(`\/api\/players\/\$\{identity\.id\}\/claim-welcome-kit`\), \{ method: 'POST' \}\);/,
    ],
  };

  function files(dir: string, out: string[] = []): string[] {
    if (!existsSync(dir)) return out;
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) files(p, out);
      else if (/\.(ts|tsx)$/.test(name)) out.push(p);
    }
    return out;
  }

  it("no practice page, hook or engine imports the API, session, analytics or billing", () => {
    const practiceFiles = [
      ...files(join(ROOT, "client/src/lib/practice")),
      ...files(join(ROOT, "client/src/components/practice")),
      ...readdirSync(join(ROOT, "client/src/pages")).filter(f => /^Practice.*\.tsx$/.test(f)).map(f => join(ROOT, "client/src/pages", f)),
    ];
    expect(practiceFiles.length).toBeGreaterThanOrEqual(3);
    const offenders: string[] = [];
    for (const file of practiceFiles) {
      const rel = file.slice(ROOT.length + 1);
      const allowed = ALLOWED[rel] ?? [];
      readFileSync(file, "utf8").split("\n").forEach((line, i) => {
        if (NETWORK.test(line) && !allowed.some(a => a.test(line))) offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
