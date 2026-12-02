// ─── Batch 4 (Phase 2) — Bell notifications panel (finding F12) ─────────────
// Home's bell used to navigate to /missions. There is no server-side in-app
// notifications feed (only push-delivery infrastructure), so the panel
// aggregates live state the client already fetched — claimable bonuses,
// the broke rescue, the starter kit, mission progress — via the pure
// builder in client/src/lib/yardNotifications.ts. These tests pin the
// builder: an item exists only when the underlying state says it exists.

import { describe, expect, it } from 'vitest';
import {
  buildYardNotifications,
  hasActionableNotification,
  type YardNotificationState,
} from '../client/src/lib/yardNotifications';

describe('buildYardNotifications', () => {
  it('returns no items when nothing is waiting', () => {
    expect(buildYardNotifications({})).toEqual([]);
    expect(buildYardNotifications({
      hourly: { available: false, chips: 500 },
      dailyChainClaimable: false,
      rescue: { available: false, chips: 1000 },
      starterKitAvailable: false,
      dailyQuest: null,
      claimableMilestoneCount: 0,
    })).toEqual([]);
  });

  it('surfaces a ready hourly bonus as an in-place action', () => {
    const items = buildYardNotifications({ hourly: { available: true, chips: 500 } });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: 'hourly-bonus', actionable: true, action: 'hourly' });
    expect(items[0].body).toContain('500');
  });

  it('surfaces the daily chain and the rescue as Bonus Center routes', () => {
    const items = buildYardNotifications({
      dailyChainClaimable: true, dailyChainStreakDay: 3,
      rescue: { available: true, chips: 1000 },
    });
    expect(items.map(i => i.id)).toEqual(['daily-chain', 'broke-rescue']);
    expect(items.every(i => i.route === '/bonus' && i.actionable)).toBe(true);
    expect(items[0].body).toContain('Day 3');
  });

  it('surfaces an unclaimed starter kit', () => {
    const items = buildYardNotifications({ starterKitAvailable: true });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: 'starter-kit', action: 'starter', actionable: true });
  });

  it('surfaces a completed daily quest as claimable, not as progress', () => {
    const items = buildYardNotifications({
      dailyQuest: { description: 'Play 10 hands in Badugi', stripes: 5, hands: 10, requiredHands: 10, claimed: false },
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: 'daily-quest-claim', route: '/missions', actionable: true });
    expect(items[0].body).toContain('+5 ◆');
  });

  it('shows an in-progress daily quest as non-actionable progress', () => {
    const items = buildYardNotifications({
      dailyQuest: { description: 'Play 10 hands in Badugi', stripes: 5, hands: 4, requiredHands: 10, claimed: false },
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: 'daily-quest-progress', actionable: false });
    expect(items[0].body).toContain('4/10');
  });

  it('shows nothing for a claimed quest or a quest with no hands yet', () => {
    const base = { description: 'Play 10 hands', stripes: 5, requiredHands: 10 };
    expect(buildYardNotifications({ dailyQuest: { ...base, hands: 10, claimed: true } })).toEqual([]);
    expect(buildYardNotifications({ dailyQuest: { ...base, hands: 0, claimed: false } })).toEqual([]);
  });

  it('counts claimable milestones with singular/plural copy', () => {
    const one = buildYardNotifications({ claimableMilestoneCount: 1 });
    expect(one[0].body).toContain('A career milestone reward');
    const many = buildYardNotifications({ claimableMilestoneCount: 3 });
    expect(many[0].body).toContain('3 career milestone rewards');
  });

  it('orders actionable items ahead of informational progress', () => {
    const items = buildYardNotifications({
      hourly: { available: true, chips: 500 },
      dailyQuest: { description: 'Play 10 hands', stripes: 5, hands: 2, requiredHands: 10, claimed: false },
    } satisfies YardNotificationState);
    expect(items.map(i => i.id)).toEqual(['hourly-bonus', 'daily-quest-progress']);
    expect(hasActionableNotification(items)).toBe(true);
    expect(hasActionableNotification([items[1]])).toBe(false);
  });
});
