// ─── Yard notifications (Batch 4, F12) ──────────────────────────────────────
// There is no server-side in-app notifications feed (only push-delivery
// infrastructure), so the bell panel honestly aggregates live state the
// client has already fetched: claimable bonuses, the broke rescue, the
// starter kit, and mission progress. Nothing here is fabricated — an item
// exists only when the underlying state says it exists, and the empty
// state is shown when nothing is waiting.

export interface YardNotificationItem {
  id: string;
  title: string;
  body: string;
  /** Actionable items light the bell dot and invite a tap. */
  actionable: boolean;
  /** Navigate here on tap. */
  route?: string;
  /** In-place action on tap (handled by the host page). */
  action?: 'hourly' | 'starter';
}

export interface YardNotificationState {
  hourly?: { available: boolean; chips: number } | null;
  dailyChainClaimable?: boolean;
  dailyChainStreakDay?: number;
  rescue?: { available: boolean; chips: number } | null;
  starterKitAvailable?: boolean;
  dailyQuest?: {
    description: string;
    stripes: number;
    hands: number;
    requiredHands: number;
    claimed: boolean;
  } | null;
  claimableMilestoneCount?: number;
}

export function buildYardNotifications(state: YardNotificationState): YardNotificationItem[] {
  const items: YardNotificationItem[] = [];

  if (state.hourly?.available) {
    items.push({
      id: 'hourly-bonus',
      title: 'Hourly bonus ready',
      body: `+${state.hourly.chips.toLocaleString()} chips are waiting in the Commissary Wheel.`,
      actionable: true,
      action: 'hourly',
    });
  }

  if (state.dailyChainClaimable) {
    items.push({
      id: 'daily-chain',
      title: 'Daily bonus ready',
      body: `Day ${state.dailyChainStreakDay ?? 1} of your daily chain is ready to claim in the Bonus Center.`,
      actionable: true,
      route: '/bonus',
    });
  }

  if (state.rescue?.available) {
    items.push({
      id: 'broke-rescue',
      title: 'Broke rescue ready',
      body: `${state.rescue.chips.toLocaleString()} rescue chips are waiting in the Bonus Center.`,
      actionable: true,
      route: '/bonus',
    });
  }

  if (state.starterKitAvailable) {
    items.push({
      id: 'starter-kit',
      title: 'Starter kit waiting',
      body: 'Your one-time starter kit is still unclaimed.',
      actionable: true,
      action: 'starter',
    });
  }

  const quest = state.dailyQuest;
  if (quest && !quest.claimed && quest.hands >= quest.requiredHands) {
    items.push({
      id: 'daily-quest-claim',
      title: 'Mission complete',
      body: `${quest.description} — claim +${quest.stripes} ◆ in Missions.`,
      actionable: true,
      route: '/missions',
    });
  }

  if ((state.claimableMilestoneCount ?? 0) > 0) {
    const count = state.claimableMilestoneCount!;
    items.push({
      id: 'milestone-claim',
      title: 'Milestone reward ready',
      body: count === 1
        ? 'A career milestone reward is ready to claim in Missions.'
        : `${count} career milestone rewards are ready to claim in Missions.`,
      actionable: true,
      route: '/missions',
    });
  }

  if (quest && !quest.claimed && quest.hands > 0 && quest.hands < quest.requiredHands) {
    items.push({
      id: 'daily-quest-progress',
      title: 'Mission in progress',
      body: `${quest.description} — ${quest.hands}/${quest.requiredHands} hands played.`,
      actionable: false,
      route: '/missions',
    });
  }

  return items;
}

export function hasActionableNotification(items: YardNotificationItem[]): boolean {
  return items.some(item => item.actionable);
}
