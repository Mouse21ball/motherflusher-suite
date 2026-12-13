import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { waitingDealState } from '../shared/tableStartEligibility';
import { BoxChevyActionBar } from '../client/src/components/boxChevy/BoxChevyActionBar';

// WS5: WAITING action-bar unification + entry triad.
// Server 'start' fills reserved seats with bots (non-crew, bots enabled)
// then requires two active participants — the bars must mirror that.
describe('waitingDealState mirrors the server start rule', () => {
  const base = { heroChips: 1000, activeCount: 1, reservedCount: 4, botsEnabled: true, isClubTable: false };
  it('one human at a bot table can deal in (bots fill reserved seats)', () => {
    expect(waitingDealState(base)).toBe('deal');
  });
  it('crew table with one player needs another player', () => {
    expect(waitingDealState({ ...base, isClubTable: true })).toBe('need-player');
  });
  it('bots disabled with one player needs another player', () => {
    expect(waitingDealState({ ...base, botsEnabled: false })).toBe('need-player');
  });
  it('two active players can always deal in', () => {
    expect(waitingDealState({ ...base, activeCount: 2, reservedCount: 0, isClubTable: true })).toBe('deal');
  });
  it('zero chips is rebuy regardless of seats', () => {
    expect(waitingDealState({ ...base, heroChips: 0, activeCount: 5 })).toBe('rebuy');
  });
});

describe('Box Chevy WAITING bar uses the same gate and labels', () => {
  const props = {
    phase: 'WAITING', isMyTurn: true, pot: 0, currentBet: 0, heroChips: 1000,
    heroBet: 0, raisesThisRound: 0, selectedCards: new Set<number>(), maxSelect: 3,
    communityCards: [], heroCards: [], humanCount: 1,
    onFold: () => {}, onCheck: () => {}, onCall: () => {}, onRaise: () => {},
    onDraw: () => {}, onStandPat: () => {}, onDeclare: () => {}, onAnte: () => {},
    onDeal: () => {}, onRebuy: () => {},
  };
  it('crew table at 1/5: disabled NEED 1 MORE PLAYER (was unconditional DEAL ME IN)', () => {
    const html = renderToStaticMarkup(createElement(BoxChevyActionBar, {
      ...props, activeCount: 1, openSeatsCount: 0, isClubTable: true,
    }));
    expect(html).toContain('NEED 1 MORE PLAYER');
    expect(html.match(/<button\b[^>]*data-testid="button-deal-me-in"[^>]*>/)?.[0]).toContain('disabled=""');
  });
  it('bot table at 1/5: enabled DEAL ME IN', () => {
    const html = renderToStaticMarkup(createElement(BoxChevyActionBar, {
      ...props, activeCount: 1, openSeatsCount: 4, isClubTable: false, botsEnabled: true,
    }));
    expect(html).toContain('DEAL ME IN');
    expect(html.match(/<button\b[^>]*data-testid="button-deal-me-in"[^>]*>/)?.[0]).not.toContain('disabled=""');
  });
});

describe('Home entry triad', () => {
  const home = readFileSync('client/src/pages/Home.tsx', 'utf8');
  it('every mode card offers QUICK PLAY then BROWSE, in that order', () => {
    const quick = home.indexOf('button-quick-play-${card.id}');
    const browse = home.indexOf('button-browse-${card.id}');
    const practice = home.indexOf('button-practice-${card.id}');
    expect(quick).toBeGreaterThan(-1);
    expect(browse).toBeGreaterThan(quick);
    expect(practice).toBeGreaterThan(browse);
  });
  it('browse filters the live strip per mode with an honest empty state', () => {
    expect(home).toContain('publicTables.filter(t => t.modeId === browseMode)');
    expect(home).toContain('data-testid="browse-empty"');
  });
});
