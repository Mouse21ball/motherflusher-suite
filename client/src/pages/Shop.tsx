import { useState, useEffect } from 'react';
import { Link, useLocation } from 'wouter';
import { useServerProfile } from '@/lib/useServerProfile';
import { SignatureTraceGlow } from '@/components/ui/SignatureTraceGlow';
import { ChainMark } from '@/components/ChainMark';
import { apiUrl } from '@/lib/apiConfig';
import { getSessionToken } from '@/lib/session';
import {
  FIRST_PURCHASE_BUNDLE,
  GOOGLE_SUBSCRIPTION_PRODUCT_IDS,
  STRIPES_PACK_CATALOG,
  formatUsdCents,
  subscriptionPlanFor,
  usdYearlySavingsLine,
} from '@shared/billingProducts';
import {
  APPLE_STRIPES_SHOP_PRODUCTS,
  APPLE_SUBSCRIPTION_PRODUCT_BY_GOOGLE_ID,
  APPLE_SUBSCRIPTION_PRODUCT_IDS,
  APPLE_SUBSCRIPTION_PRODUCTS,
  billing,
  storeMonthlyEquivalent,
  storeName,
  storePrice,
  storeQuote,
  storeYearlySavingsPercent,
  type ActiveSubscription,
  type SubscriptionProductReadiness,
} from '@/lib/billing';
import smallChipArt from '@/assets/chips/small.png';
import mediumChipArt from '@/assets/chips/medium.png';
import largeChipArt from '@/assets/chips/large.png';
import megaChipArt from '@/assets/chips/mega.png';
import { YardBottomNav } from '@/components/YardBottomNav';
import { YardPlayerHeader } from '@/components/YardPlayerHeader';
import { DailyBonusCalendarModal } from '@/components/DailyBonusCalendarModal';
import { HourlyBonusModal } from '@/components/HourlyBonusModal';
import { Clock } from 'lucide-react';
import { useBonusStatus } from '@/lib/useBonusStatus';
import '@/yard-reskin.css';

// ── Stripes pack definitions ──────────────────────────────────────────────────
// Google Play packs — used on Android. Derived from the shared catalog (P2 fix 21).
const STRIPES_PACKS = STRIPES_PACK_CATALOG.map(p => ({
  id: p.googleId as string,
  name: p.name,
  stripes: p.stripes,
  price: formatUsdCents(p.priceCents),
  badge: p.badge as string | null,
  featured: p.featured as boolean,
}));

// P5: five packs, five distinct arts. The old 4-art array was indexed with
// Math.min(index, 3), so Large and Mega both rendered megaChipArt (the duffel).
// The Starter slot now uses the existing brand chip-starter art (gold chain
// coin stack) so every tier reads distinct: starter stack → chip stacks →
// vault (large) → duffel (mega).
const STRIPES_ART = ['/chip-starter.webp', smallChipArt, mediumChipArt, largeChipArt, megaChipArt];

// P1 fix 16B: every price below is a fallback. On iOS and Android the Shop shows
// the price the store reports for the player's storefront (storePrice).
const usdPlan = (productId: string): number => subscriptionPlanFor(productId)?.priceCents ?? 0;
const FIRST_PURCHASE_FALLBACK_PRICE = formatUsdCents(FIRST_PURCHASE_BUNDLE.priceCents);
const ELITE_YEARLY_PER_MONTH_FALLBACK = formatUsdCents(
  Math.round(usdPlan(GOOGLE_SUBSCRIPTION_PRODUCT_IDS.diamondEliteYearly) / 12),
);

const SUBSCRIPTIONS_UNAVAILABLE_MESSAGE =
  'Subscriptions are temporarily unavailable. Please try again shortly.';

// ── Subscription tier definitions ─────────────────────────────────────────────
interface TierDef {
  id:                'basic' | 'pro' | 'elite';
  name:              string;
  tier:              null | 'gold_pro' | 'diamond_elite';
  color:             string;
  bg:                string;
  border:            string;
  emblem:            string;
  badge?:            string;
  features:          string[];
  monthlyPrice:      string;
  yearlyPrice:       string;
  yearlySavings:     string;
  monthlyProductId:  string | null;
  yearlyProductId:   string | null;
}

const TIER_DEFS: TierDef[] = [
  {
    id: 'basic', name: 'Chip Player', tier: null,
    color: '#C0C0C0', bg: 'rgba(192,192,192,0.06)', border: 'rgba(192,192,192,0.15)',
    emblem: '/tier-bronze.webp',
    features: [
      '25,000 chips when you join',
      'Standard avatar',
      '5 reaction emotes',
      'Daily and hourly chip bonuses',
    ],
    monthlyPrice: 'Free', yearlyPrice: 'Free', yearlySavings: '',
    monthlyProductId: null, yearlyProductId: null,
  },
  {
    id: 'pro', name: 'Chain Pro', tier: 'gold_pro',
    color: '#C9A227', bg: 'rgba(201,162,39,0.08)', border: 'rgba(201,162,39,0.30)',
    emblem: '/cosmetics/badges/badge-chain-pro.svg', badge: 'MOST POPULAR',
    features: [
      'Exclusive Gold avatar frame',
      '2x daily chip reward',
      'Monthly 1,000◆ Stripes grant',
      'XP boost: +50% per hand',
      'Chain Pro badge at table',
    ],
    monthlyPrice: formatUsdCents(usdPlan(GOOGLE_SUBSCRIPTION_PRODUCT_IDS.goldProMonthly)),
    yearlyPrice:  formatUsdCents(usdPlan(GOOGLE_SUBSCRIPTION_PRODUCT_IDS.goldProYearly)),
    yearlySavings: usdYearlySavingsLine(
      usdPlan(GOOGLE_SUBSCRIPTION_PRODUCT_IDS.goldProMonthly),
      usdPlan(GOOGLE_SUBSCRIPTION_PRODUCT_IDS.goldProYearly),
    ),
    monthlyProductId: GOOGLE_SUBSCRIPTION_PRODUCT_IDS.goldProMonthly,
    yearlyProductId:  GOOGLE_SUBSCRIPTION_PRODUCT_IDS.goldProYearly,
  },
  {
    id: 'elite', name: 'Diamond Elite', tier: 'diamond_elite',
    color: '#9D7DC8', bg: 'rgba(155,89,182,0.08)', border: 'rgba(155,89,182,0.30)',
    emblem: '/cosmetics/badges/badge-diamond-elite.png', badge: 'BEST VALUE',
    features: [
      'All Chain Pro benefits',
      'Exclusive animated Diamond frame',
      '3x daily chip reward',
      'Monthly 2,500◆ Stripes grant',
      'XP boost: +100% per hand',
      'Exclusive Diamond table skin',
      'DIAMOND ELITE badge at table',
    ],
    monthlyPrice: formatUsdCents(usdPlan(GOOGLE_SUBSCRIPTION_PRODUCT_IDS.diamondEliteMonthly)),
    yearlyPrice:  formatUsdCents(usdPlan(GOOGLE_SUBSCRIPTION_PRODUCT_IDS.diamondEliteYearly)),
    yearlySavings: usdYearlySavingsLine(
      usdPlan(GOOGLE_SUBSCRIPTION_PRODUCT_IDS.diamondEliteMonthly),
      usdPlan(GOOGLE_SUBSCRIPTION_PRODUCT_IDS.diamondEliteYearly),
    ),
    monthlyProductId: GOOGLE_SUBSCRIPTION_PRODUCT_IDS.diamondEliteMonthly,
    yearlyProductId:  GOOGLE_SUBSCRIPTION_PRODUCT_IDS.diamondEliteYearly,
  },
];

// ── Helpers ───────────────────────────────────────────────────────────────────
function SectionHeader({ children }: { children: string }) {
  return (
    <div className="flex items-center justify-center gap-2 mb-4">
      <span style={{ color: '#FFD700', fontSize: 10 }}>◆</span>
      <span
        style={{
          color: '#FFD700',
          fontSize: 14,
          fontWeight: 700,
          letterSpacing: '0.18em',
          fontFamily: 'Impact, "Arial Narrow Bold", Arial, sans-serif',
        }}
      >
        {children}
      </span>
      <span style={{ color: '#FFD700', fontSize: 10 }}>◆</span>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────
export default function Shop() {
  const [, navigate]       = useLocation();
  const { profile, refetch } = useServerProfile();
  const bonusStatus = useBonusStatus();

  const [purchaseBusy, setPurchaseBusy] = useState<string | null>(null);
  const [purchaseMsg,  setPurchaseMsg]  = useState<string | null>(null);
  const [firstPurchaseOffer, setFirstPurchaseOffer] = useState<{
    eligible: boolean;
    available: boolean;
    claimed: boolean;
    expiresAt: string | null;
  } | null>(null);
  const [offerClock, setOfferClock] = useState(Date.now());
  const [bonusClock, setBonusClock] = useState(Date.now());

  const [billingPeriod, setBillingPeriod] = useState<'monthly' | 'yearly'>('monthly');
  const [subStatus,     setSubStatus]     = useState<ActiveSubscription | null>(null);
  const [subBusy,       setSubBusy]       = useState<string | null>(null);
  const [subMsg,        setSubMsg]        = useState<string | null>(null);
  const [subscriptionSuccessTrace, setSubscriptionSuccessTrace] = useState(false);
  const [appleProductReadiness, setAppleProductReadiness] = useState<Record<string, SubscriptionProductReadiness>>(
    Object.fromEntries(APPLE_SUBSCRIPTION_PRODUCT_IDS.map(id => [id, 'loading'])),
  );

  async function refreshFirstPurchaseOffer() {
    try {
      const response = await fetch(apiUrl('/api/billing/first-purchase-offer'), {
        method: 'POST',
        headers: { 'X-Session-Token': getSessionToken() ?? '' },
      });
      if (!response.ok) {
        setFirstPurchaseOffer(null);
        return;
      }
      const data = await response.json();
      setFirstPurchaseOffer(data);
    } catch {
      setFirstPurchaseOffer(null);
    }
  }

  useEffect(() => {
    void refreshFirstPurchaseOffer();
    const refresh = window.setInterval(() => void refreshFirstPurchaseOffer(), 30_000);
    return () => window.clearInterval(refresh);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setBonusClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!firstPurchaseOffer?.available || !firstPurchaseOffer.expiresAt) return;
    const timer = window.setInterval(() => setOfferClock(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [firstPurchaseOffer?.available, firstPurchaseOffer?.expiresAt]);

  useEffect(() => {
    billing.getActiveSubscription().then(setSubStatus).catch(() => {});
  }, []);

  useEffect(() => {
    const handleReconciledPurchase = (event: Event) => {
      const detail = (event as CustomEvent<{ kind?: 'purchase' | 'subscription' }>).detail;
      if (detail?.kind === 'subscription') {
        setSubMsg('✓ Your delayed subscription purchase was verified and applied.');
        billing.getActiveSubscription().then(setSubStatus).catch(() => {});
      } else {
        setPurchaseMsg('✓ Your delayed purchase was verified and applied.');
      }
      refetch();
      void refreshFirstPurchaseOffer();
    };
    window.addEventListener('billing:purchase-reconciled', handleReconciledPurchase);
    return () => window.removeEventListener('billing:purchase-reconciled', handleReconciledPurchase);
  }, [refetch]);


  useEffect(() => {
    if (!subscriptionSuccessTrace) return;
    const timer = window.setTimeout(() => setSubscriptionSuccessTrace(false), 2000);
    return () => window.clearTimeout(timer);
  }, [subscriptionSuccessTrace]);

  // Detect iOS Capacitor runtime — uses Apple product IDs and purchase flow.
  const isIOS = typeof window !== 'undefined' &&
    (window as any)?.Capacitor?.getPlatform?.() === 'ios';

  useEffect(() => {
    if (!isIOS) return;

    let stopped = false;
    let intervalId: number | undefined;
    let timeoutId: number | undefined;
    const refreshReadiness = () => {
      if (stopped) return;
      const next = Object.fromEntries(
        APPLE_SUBSCRIPTION_PRODUCT_IDS.map(id => [
          id,
          billing.getSubscriptionProductReadiness(id),
        ]),
      ) as Record<string, SubscriptionProductReadiness>;
      setAppleProductReadiness(next);

      if (Object.values(next).every(status => status !== 'loading') && intervalId !== undefined) {
        window.clearInterval(intervalId);
        intervalId = undefined;
        if (timeoutId !== undefined) {
          window.clearTimeout(timeoutId);
          timeoutId = undefined;
        }
      }
      if (Object.values(next).some(status => status === 'unavailable')) {
        setSubMsg(current => current ?? SUBSCRIPTIONS_UNAVAILABLE_MESSAGE);
      }
    };

    refreshReadiness();
    intervalId = window.setInterval(refreshReadiness, 300);
    timeoutId = window.setTimeout(() => {
      if (stopped) return;
      const next = Object.fromEntries(
        APPLE_SUBSCRIPTION_PRODUCT_IDS.map(id => {
          const status = billing.getSubscriptionProductReadiness(id);
          return [id, status === 'available' ? 'available' : 'unavailable'];
        }),
      ) as Record<string, SubscriptionProductReadiness>;
      setAppleProductReadiness(next);
      if (Object.values(next).some(status => status === 'unavailable')) {
        setSubMsg(current => current ?? SUBSCRIPTIONS_UNAVAILABLE_MESSAGE);
      }
      if (intervalId !== undefined) window.clearInterval(intervalId);
    }, 15_000);

    return () => {
      stopped = true;
      if (intervalId !== undefined) window.clearInterval(intervalId);
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, [isIOS]);

  // Show platform-appropriate Stripes packs:
  // iOS  → Apple App Store product IDs with App Store prices/quantities
  // Web/Android → Google Play product IDs
  const activePacks = isIOS ? APPLE_STRIPES_SHOP_PRODUCTS : STRIPES_PACKS;
  const [hourlyBonusOpen, setHourlyBonusOpen] = useState(false);

  // Store prices arrive asynchronously after billing initializes. Re-render for
  // up to 20 s so localized prices replace the fallbacks without waiting on an
  // unrelated state change.
  const [, setStorePriceTick] = useState(0);
  useEffect(() => {
    if (storeName() === 'your app store') return;
    let ticks = 0;
    const id = window.setInterval(() => {
      ticks += 1;
      setStorePriceTick(t => t + 1);
      if (ticks >= 40) window.clearInterval(id);
    }, 500);
    return () => window.clearInterval(id);
  }, []);

  const subscriptionPriceFor = (tier: TierDef): string => {
    if (isIOS && billingPeriod === 'yearly') {
      return tier.tier === 'diamond_elite'
        ? APPLE_SUBSCRIPTION_PRODUCTS.diamondElite.yearlyPrice
        : 'Unavailable';
    }
    if (isIOS && tier.tier === 'gold_pro') return APPLE_SUBSCRIPTION_PRODUCTS.goldPro.price;
    if (isIOS && tier.tier === 'diamond_elite') return APPLE_SUBSCRIPTION_PRODUCTS.diamondElite.price;
    const googleProductId = billingPeriod === 'monthly' ? tier.monthlyProductId : tier.yearlyProductId;
    return storePrice(googleProductId, billingPeriod === 'monthly' ? tier.monthlyPrice : tier.yearlyPrice);
  };

  const monthlyProductIdFor = (tier: TierDef): string | null => {
    if (!tier.monthlyProductId) return null;
    return isIOS ? APPLE_SUBSCRIPTION_PRODUCT_BY_GOOGLE_ID[tier.monthlyProductId] ?? null : tier.monthlyProductId;
  };

  const selectedProductIdFor = (tier: TierDef): string | null => {
    const googleProductId = billingPeriod === 'monthly'
      ? tier.monthlyProductId
      : tier.yearlyProductId;
    if (!googleProductId) return null;
    if (!isIOS) return googleProductId;
    return APPLE_SUBSCRIPTION_PRODUCT_BY_GOOGLE_ID[googleProductId] ?? null;
  };

  /** "~X/mo" for the yearly plan in the store's currency. null = show nothing:
   *  the store gave a localized price but no amount to divide, so a USD
   *  fallback beside it would be wrong. */
  const yearlyPerMonthFor = (tier: TierDef, fallback: string | null): string | null => {
    const yearlyId = tier.yearlyProductId
      ? (isIOS ? APPLE_SUBSCRIPTION_PRODUCT_BY_GOOGLE_ID[tier.yearlyProductId] ?? null : tier.yearlyProductId)
      : null;
    if (!yearlyId) return null;
    const perMonth = storeMonthlyEquivalent(yearlyId);
    if (perMonth) return perMonth;
    return storeQuote(yearlyId) ? null : fallback;
  };

  const yearlySavingsLineFor = (tier: TierDef): string => {
    if (!tier.tier || billingPeriod !== 'yearly') return '';
    const yearlyId = selectedProductIdFor(tier);
    if (!yearlyId) return '';
    const perMonth = storeMonthlyEquivalent(yearlyId);
    if (!perMonth) return storeQuote(yearlyId) ? '' : tier.yearlySavings;
    const pct = storeYearlySavingsPercent(monthlyProductIdFor(tier), yearlyId);
    return pct ? `~${perMonth}/mo · save ~${pct}%` : `~${perMonth}/mo`;
  };

  const appleReadinessFor = (tier: TierDef): SubscriptionProductReadiness => {
    if (!isIOS || tier.tier === null) return 'available';
    const productId = selectedProductIdFor(tier);
    if (!productId) return 'unavailable';
    return appleProductReadiness[productId] ?? 'loading';
  };

  const subscriptionErrorMessage = (error: unknown): string => {
    const message = error instanceof Error ? error.message : '';
    const isTechnicalAvailabilityError =
      message === 'Billing not initialized'
      || message.startsWith('Subscription product not found:')
      || message.startsWith('No offer found for:')
      || APPLE_SUBSCRIPTION_PRODUCT_IDS.some(id => message.includes(id));
    if (isIOS && isTechnicalAvailabilityError) return SUBSCRIPTIONS_UNAVAILABLE_MESSAGE;
    return message || 'Subscription failed';
  };

  // ── Handlers (preserved verbatim) ──────────────────────────────────────────
  async function handlePurchase(productId: string) {
    setPurchaseBusy(productId);
    setPurchaseMsg(null);
    try {
      const result = await billing.purchase(productId);
      setPurchaseMsg(result.productId === FIRST_PURCHASE_BUNDLE.googleId
        || result.productId === FIRST_PURCHASE_BUNDLE.appleId
        ? `✓ ${result.chipsGranted?.toLocaleString()} personal chips + ${result.stripesGranted}◆ Stripes added!`
        : result.chipsGranted
        ? `✓ ${result.chipsGranted.toLocaleString()} personal chips added!`
        : `✓ ${result.stripesGranted}◆ Stripes added!`);
      refetch();
      void refreshFirstPurchaseOffer();
    } catch (err: any) {
      setPurchaseMsg(err.message ?? 'Purchase failed');
    } finally {
      setPurchaseBusy(null);
    }
  }

  async function handleFirstPurchaseBundle() {
    const googleProductId = FIRST_PURCHASE_BUNDLE.googleId;
    setPurchaseBusy(googleProductId);
    setPurchaseMsg(null);
    try {
      const claim = await fetch(apiUrl('/api/billing/first-purchase-offer/claim'), {
        method: 'POST',
        headers: { 'X-Session-Token': getSessionToken() ?? '' },
      });
      const claimData = await claim.json().catch(() => ({}));
      if (!claim.ok) throw new Error(claimData.error ?? 'This offer is no longer available.');
      setFirstPurchaseOffer(current => current ? { ...current, claimed: true, available: false } : null);
      const productId = isIOS ? claimData.appleProductId : claimData.productId;
      const result = await billing.purchase(productId);
      setPurchaseMsg(`✓ ${result.chipsGranted?.toLocaleString()} personal chips + ${result.stripesGranted}◆ Stripes added!`);
      refetch();
      void refreshFirstPurchaseOffer();
    } catch (err: any) {
      setPurchaseMsg(err.message ?? 'Bundle purchase failed');
      void refreshFirstPurchaseOffer();
    } finally {
      setPurchaseBusy(null);
    }
  }

  async function handleSubscribe(tier: TierDef) {
    // On iOS, only Apple identifiers registered in the shared catalog are usable.
    const productId = selectedProductIdFor(tier);
    if (!productId) {
      setSubMsg(SUBSCRIPTIONS_UNAVAILABLE_MESSAGE);
      return;
    }
    if (isIOS && billing.getSubscriptionProductReadiness(productId) !== 'available') {
      setSubMsg(SUBSCRIPTIONS_UNAVAILABLE_MESSAGE);
      return;
    }

    setSubBusy(tier.id);
    setSubMsg(null);
    try {
      const result = await billing.launchSubscriptionPurchase(productId);
      setSubMsg(`✓ ${tier.name} activated! ${result.stripesGranted}◆ granted.`);
      const updated = await billing.getActiveSubscription();
      setSubStatus(updated);
      if (updated.active && updated.tier === tier.tier) {
        setSubscriptionSuccessTrace(true);
      }
      refetch();
      void refreshFirstPurchaseOffer();
    } catch (err: unknown) {
      setSubMsg(subscriptionErrorMessage(err));
    } finally {
      setSubBusy(null);
    }
  }

  function handleManageSubscription() {
    billing.openSubscriptionManagement();
  }

  function getCardState(tier: TierDef): 'current' | 'active' | 'grace' | 'hold' | 'upgrade' | 'downgrade' | 'locked' {
    if (tier.tier === null) {
      return !subStatus?.active ? 'current' : 'locked';
    }
    if (!subStatus) return 'locked';
    if (subStatus.tier === tier.tier) {
      if (subStatus.status === 'in_grace_period') return 'grace';
      if (subStatus.status === 'on_hold') return 'hold';
      return 'active';
    }
    if (subStatus.active) {
      const activeIsDiamond = subStatus.tier === 'diamond_elite';
      const thisIsDiamond   = tier.tier === 'diamond_elite';
      return (activeIsDiamond && !thisIsDiamond) ? 'downgrade' : 'upgrade';
    }
    return 'locked';
  }

  function formatExpiry(iso: string | null): string {
    if (!iso) return '';
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  // ── Derived values for hero button ─────────────────────────────────────────
  const eliteTier       = TIER_DEFS[2];
  const eliteCardState  = getCardState(eliteTier);
  const eliteIsActive   = eliteCardState === 'active';
  // P5 dedupe: with the elite plan card gone, the hero also owns the
  // grace/hold states the card used to surface — those route to subscription
  // management, never to a fresh subscribe.
  const eliteIsManaged  = eliteCardState === 'active' || eliteCardState === 'grace' || eliteCardState === 'hold';
  const elitePrice      = `${subscriptionPriceFor(eliteTier)}${billingPeriod === 'monthly' ? '/MO' : '/YR'}`;
  const elitePerMonth   = yearlyPerMonthFor(eliteTier, ELITE_YEARLY_PER_MONTH_FALLBACK);
  const firstPurchasePrice = storePrice(
    isIOS ? FIRST_PURCHASE_BUNDLE.appleId : FIRST_PURCHASE_BUNDLE.googleId,
    FIRST_PURCHASE_FALLBACK_PRICE,
  );
  const purchasesProcessedBy = storeName();
  const firstPurchaseMsLeft = firstPurchaseOffer?.expiresAt
    ? Math.max(0, new Date(firstPurchaseOffer.expiresAt).getTime() - offerClock)
    : 0;
  const firstPurchaseCountdown = `${String(Math.floor(firstPurchaseMsLeft / 3_600_000)).padStart(2, '0')}:` +
    `${String(Math.floor((firstPurchaseMsLeft % 3_600_000) / 60_000)).padStart(2, '0')}:` +
    `${String(Math.floor((firstPurchaseMsLeft % 60_000) / 1_000)).padStart(2, '0')}`;

  // ── CTA button renderer for tier cards ─────────────────────────────────────
  function TierCTA({ tier }: { tier: TierDef }) {
    const cardState = getCardState(tier);
    const isActive  = cardState === 'active';
    const isGrace   = cardState === 'grace';
    const isHold    = cardState === 'hold';
    const productReadiness = appleReadinessFor(tier);
    const waitingForProduct = isIOS && productReadiness === 'loading';
    const productUnavailable = isIOS && productReadiness === 'unavailable';
    const purchaseDisabled = !!subBusy || waitingForProduct || productUnavailable;

    const baseStyle: React.CSSProperties = {
      borderRadius: 10,
      fontWeight: 800,
      fontSize: 12,
      letterSpacing: '0.03em',
      padding: '10px 10px',
      cursor: 'pointer',
      width: '100%',
      minHeight: 44,
      whiteSpace: 'nowrap',
      transition: 'box-shadow 0.15s, transform 0.1s',
      lineHeight: 1.2,
    };

    if (tier.tier === null) {
      return (
        <button
          disabled
          style={{ ...baseStyle, fontSize: 12, background: 'rgba(255,255,255,0.06)', color: 'rgba(255,255,255,0.72)', border: '1px solid rgba(255,255,255,0.16)', cursor: 'default' }}
          data-testid={`button-subscribe-${tier.id}`}
        >
          CURRENT<br />PLAN
        </button>
      );
    }
    if (isActive) {
      return (
        <button
          onClick={handleManageSubscription}
          style={{ ...baseStyle, background: 'transparent', border: `1px solid ${tier.color}`, color: tier.color }}
          data-testid={`button-subscribe-${tier.id}`}
        >
          MANAGE
        </button>
      );
    }
    if (isGrace || isHold) {
      return (
        <button
          onClick={handleManageSubscription}
          style={{ ...baseStyle, background: isGrace ? '#f59e0b' : '#ef4444', color: '#fff', border: 'none' }}
          data-testid={`button-subscribe-${tier.id}`}
        >
          {isGrace ? 'FIX\nPAYMENT' : 'UPDATE\nPAYMENT'}
        </button>
      );
    }
    if (tier.id === 'pro') {
      return (
        <button
          onClick={() => handleSubscribe(tier)}
          disabled={purchaseDisabled}
          style={{
            ...baseStyle,
            background: subBusy === tier.id
              ? 'rgba(201,162,39,0.35)'
              : 'linear-gradient(135deg, #FFD700 0%, #DAA520 100%)',
            color: '#0B0B0D',
            border: 'none',
            boxShadow: subBusy === tier.id ? 'none' : '0 0 16px rgba(255,215,0,0.5)',
            opacity: purchaseDisabled && subBusy !== tier.id ? 0.7 : 1,
            cursor: purchaseDisabled ? 'wait' : 'pointer',
          }}
          data-testid={`button-subscribe-${tier.id}`}
        >
          {subBusy === tier.id
            ? '…'
            : waitingForProduct
              ? 'LOADING…'
              : productUnavailable
                ? 'UNAVAILABLE'
                : cardState === 'downgrade' ? 'DOWNGRADE' : 'UPGRADE'}
        </button>
      );
    }
    return (
      <button
        onClick={() => handleSubscribe(tier)}
        disabled={purchaseDisabled}
        style={{
          ...baseStyle,
          background: subBusy === tier.id
            ? 'rgba(201,162,39,0.35)'
            : 'linear-gradient(135deg, #FFD700 0%, #C9A227 100%)',
          color: '#0B0B0D',
          border: 'none',
          boxShadow: subBusy === tier.id ? 'none' : '0 0 16px rgba(255,215,0,0.45)',
          opacity: purchaseDisabled && subBusy !== tier.id ? 0.7 : 1,
          cursor: purchaseDisabled ? 'wait' : 'pointer',
        }}
        data-testid={`button-subscribe-${tier.id}`}
      >
        {subBusy === tier.id
          ? '…'
          : waitingForProduct
            ? 'LOADING…'
            : productUnavailable
              ? 'UNAVAILABLE'
              : cardState === 'upgrade' ? 'UPGRADE' : 'SUBSCRIBE'}
      </button>
    );
  }

  // ── Render ──────────────────────────────────────────────────────────────────
  return (
    <div
      className="yard-shop-page min-h-[100dvh] text-white"
      style={{
        backgroundImage: "url('/assets/backgrounds/bg-cellblock.webp')",
        backgroundSize: 'cover',
        backgroundPosition: 'center top',
        backgroundRepeat: 'no-repeat',
        backgroundAttachment: 'fixed',
        position: 'relative',
      }}
    >
      {/* Dark overlay */}
      <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.50)', zIndex: 0, pointerEvents: 'none' }} />

      {/* Content */}
      <div className="min-h-screen flex flex-col" style={{ position: 'relative', zIndex: 1 }}>
        <HourlyBonusModal open={hourlyBonusOpen} onClose={() => { setHourlyBonusOpen(false); void refetch(); }} />
        <YardPlayerHeader />
        <div className="w-full max-w-md mx-auto px-4 pt-10 pb-4">

          {/* ── Back button ──────────────────────────────────────────────── */}
          <button
            onClick={() => navigate('/')}
            className="text-white/40 text-sm font-semibold mb-6 inline-flex items-center gap-1 hover:text-white/60 transition-colors min-h-[44px] px-2 -ml-2"
            data-testid="button-back-shop"
          >
            ← BACK
          </button>

          <h1 className="yard-shop-title"><ChainMark width={26} color="rgba(240,184,41,0.85)" style={{ marginRight: 10 }} />MY CHIPS<ChainMark width={26} color="rgba(240,184,41,0.85)" style={{ marginLeft: 10 }} /></h1>
          <section className="yard-chip-balance-hero" aria-label="Current chip and Stripes balance">
            <div><span>YOUR CHIP BALANCE</span><strong>{(profile?.chipBalance ?? 0).toLocaleString()}</strong><small>SERVER BALANCE · PLAYABLE AT EVERY TABLE</small></div>
            <div className="yard-chip-hero-stripes"><span>STRIPES</span><strong>{(profile?.stripes ?? 0).toLocaleString()}</strong></div>
          </section>

          <section className="yard-reward-stack" aria-label="Daily and hourly bonuses">
            <div className="yard-shop-hero yard-hourly-banner">
              <img src={smallChipArt} alt="" aria-hidden="true" />
              <div className="yard-hourly-copy"><span><Clock size={16} /> HOURLY BONUS</span><strong>{bonusStatus?.hourly.available ? 'READY TO CLAIM' : bonusStatus?.hourly.nextAt
                ? `NEXT IN ${(() => { const ms=Math.max(0,new Date(bonusStatus.hourly.nextAt).getTime()-bonusClock);return `${String(Math.floor(ms/60000)).padStart(2,'0')}:${String(Math.floor(ms%60000/1000)).padStart(2,'0')}`; })()}`
                : 'CHECKING STATUS'}</strong></div>
              <button onClick={() => setHourlyBonusOpen(true)} aria-label="Open hourly reward" className={bonusStatus?.hourly.available ? 'is-ready' : ''}>{bonusStatus?.hourly.available ? 'CLAIM' : 'VIEW'}</button>
            </div>
            <div className="yard-calendar-inline-wrap">
              <div className="yard-calendar-inline-heading"><span>7-DAY CHAIN BONUS</span><span>CLAIM A DAY · KEEP THE RUN ALIVE</span></div>
              {/* The inline calendar shares the exact status, countdown, and claim flow used by the modal. */}
              <DailyBonusCalendarModal open presentation="inline" onClose={() => undefined} onClaimed={() => { void refetch(); }} />
            </div>
          </section>

          {/* ── Stripes explainer ──────────────────────────────────────── */}
          <p style={{ textAlign: 'center', fontSize: 14, color: 'rgba(255,255,255,0.65)', margin: '0 0 20px', lineHeight: 1.5 }}>
            Stripes are your premium currency — spend them on cosmetics and exclusive features. Crews are free.
          </p>

          {/* ══════════════════════════════════════════════════════════════ */}
          {/* HERO — Diamond Elite pitch                                     */}
          {/* ══════════════════════════════════════════════════════════════ */}
          <div
            className="mb-6 p-6 rounded-[20px]"
            style={{ background: 'rgba(15,10,25,0.40)' }}
          >
            {/* Title */}
            <h2
              style={{
                fontSize: 48,
                fontWeight: 900,
                letterSpacing: '0.08em',
                lineHeight: 1,
                marginBottom: 8,
                background: 'linear-gradient(180deg, #FFFFFF 0%, #D9C8FF 55%, #A98BD8 100%)',
                WebkitBackgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
                backgroundClip: 'text',
                fontFamily: 'Impact, "Arial Narrow Bold", Arial, sans-serif',
                textShadow: '0 2px 10px rgba(0,0,0,0.55), 0 0 22px rgba(157,125,200,0.35)',
              }}
            >
              DIAMOND ELITE
            </h2>

            {/* Price */}
            <div className="flex items-baseline gap-1.5 mb-4">
              <span style={{ fontSize: 28, fontWeight: 900, color: '#9D7DC8' }}>
                {subscriptionPriceFor(eliteTier)}
              </span>
              <span style={{ fontSize: 14, color: 'rgba(255,255,255,0.70)', fontWeight: 600 }}>
                {billingPeriod === 'monthly' ? '/MO' : '/YR'}
              </span>
              {billingPeriod === 'yearly' && elitePerMonth && (
                <span style={{ fontSize: 12, color: '#D8C7F2', fontFamily: 'var(--font-num)', marginLeft: 4, fontWeight: 700 }}>~{elitePerMonth}/mo</span>
              )}
            </div>

            {/* Grace / hold warning (moved from the removed elite plan card) */}
            {(eliteCardState === 'grace' || eliteCardState === 'hold') && (
              <div className={`mb-3 py-2 px-3 rounded-xl border text-[11px] font-mono ${eliteCardState === 'grace' ? 'bg-amber-500/10 border-amber-500/20 text-amber-400' : 'bg-red-500/10 border-red-500/20 text-red-400'}`}>
                {eliteCardState === 'grace'
                  ? 'Payment issue — update payment in your app store within 3 days to keep benefits.'
                  : 'Benefits paused — update your payment method in your app store to restore access.'}
              </div>
            )}

            {/* Benefits */}
            <ul className="space-y-1.5 mb-5">
              {eliteTier.features.map((f, i) => (
                <li key={i} className="flex items-center gap-2 text-sm" style={{ color: 'rgba(255,255,255,0.85)' }}>
                  <span style={{ color: '#9D7DC8', fontSize: 9, flexShrink: 0 }}>◆</span>
                  {f}
                </li>
              ))}
            </ul>

            {/* Subscribe CTA */}
            <button
              onClick={() => eliteIsManaged ? handleManageSubscription() : handleSubscribe(eliteTier)}
              disabled={
                !!subBusy
                || (!eliteIsManaged && isIOS && appleReadinessFor(eliteTier) !== 'available')
              }
              className="w-full transition-all duration-200 active:scale-[0.98]"
              style={{
                background: subBusy === 'elite' ? 'rgba(201,162,39,0.35)' : 'linear-gradient(135deg, #FFD700 0%, #C9A227 100%)',
                borderRadius: 12,
                padding: '18px 32px',
                fontWeight: 800,
                fontSize: 15,
                color: '#150A2E',
                border: 'none',
                cursor: !eliteIsManaged && isIOS && appleReadinessFor(eliteTier) !== 'available' ? 'wait' : 'pointer',
                boxShadow: subBusy === 'elite' ? 'none' : '0 0 24px rgba(255,215,0,0.45)',
                letterSpacing: '0.05em',
                fontFamily: 'Impact, "Arial Narrow Bold", Arial, sans-serif',
              }}
              onMouseEnter={e => { (e.target as HTMLButtonElement).style.boxShadow = '0 0 32px rgba(255,215,0,0.65)'; }}
              onMouseLeave={e => { (e.target as HTMLButtonElement).style.boxShadow = '0 0 24px rgba(255,215,0,0.45)'; }}
              data-testid="button-subscribe-hero-elite"
            >
              {subBusy === 'elite'
                ? '…'
                : eliteIsManaged
                  ? 'MANAGE SUBSCRIPTION'
                  : isIOS && appleReadinessFor(eliteTier) === 'loading'
                    ? 'LOADING SUBSCRIPTIONS…'
                    : isIOS && appleReadinessFor(eliteTier) === 'unavailable'
                      ? 'SUBSCRIPTIONS UNAVAILABLE'
                      : `SUBSCRIBE — ${elitePrice}`}
            </button>

            {/* Disclaimer */}
            <p className="text-center mt-3 leading-relaxed" style={{ fontSize: 12, color: 'rgba(255,255,255,0.70)', fontStyle: 'italic' }}>
              Subscriptions auto-renew. Cancel anytime via your app store. Virtual chips and Stripes have no real-world value.
              {' '}
              <Link href="/terms"   style={{ color: 'rgba(255,215,0,0.85)', textDecoration: 'underline', fontSize: 12 }}>Terms of Use</Link>
              {' · '}
              <Link href="/privacy" style={{ color: 'rgba(255,215,0,0.85)', textDecoration: 'underline', fontSize: 12 }}>Privacy Policy</Link>
            </p>
          </div>

          {/* ══════════════════════════════════════════════════════════════ */}
          {/* SUBSCRIPTION PLANS                                             */}
          {/* ══════════════════════════════════════════════════════════════ */}
          <div className="mb-6">
            <SectionHeader>SUBSCRIPTION PLANS</SectionHeader>

            {/* Monthly / Yearly toggle */}
            <div className="flex mb-4 rounded-full overflow-hidden mx-auto w-fit" style={{ border: '1px solid rgba(255,215,0,0.30)' }}>
              {(['monthly', 'yearly'] as const).map(period => (
                <button
                  key={period}
                  onClick={() => setBillingPeriod(period)}
                  className="transition-all duration-200"
                  style={{
                    padding: '8px 24px',
                    fontSize: 12,
                    fontWeight: 700,
                    letterSpacing: '0.08em',
                    background: billingPeriod === period ? '#FFD700' : 'transparent',
                    color:      billingPeriod === period ? '#0B0B0D' : 'rgba(255,255,255,0.50)',
                    border: 'none',
                    cursor: 'pointer',
                    minHeight: 44,
                    fontFamily: 'Impact, "Arial Narrow Bold", Arial, sans-serif',
                  }}
                  data-testid={`button-billing-${period}`}
                >
                  {period === 'monthly' ? 'MONTHLY' : 'YEARLY'}
                </button>
              ))}
            </div>

            {/* Sub status message */}
            {subMsg && (
               <div className="flex justify-center mb-3">
                 {subscriptionSuccessTrace && subMsg.startsWith('✓') ? (
                   <SignatureTraceGlow variant="trace" durationMs={1600}>
                     <div className="text-sm text-center py-2 px-3 rounded-xl" style={{ background: 'rgba(34,197,94,0.12)', color: '#4ade80' }}>
                       {subMsg}
                     </div>
                   </SignatureTraceGlow>
                 ) : (
                   <div className="text-sm text-center py-2 px-3 rounded-xl" style={{
                     background: subMsg.startsWith('✓') ? 'rgba(34,197,94,0.12)' : 'rgba(239,68,68,0.12)',
                     color: subMsg.startsWith('✓') ? '#4ade80' : '#f87171',
                   }}>
                     {subMsg}
                   </div>
                 )}
               </div>
            )}

            {/* Tier cards — P5: Diamond Elite is NOT rendered here. Its single
                presentation is the hero directly above (same features, price,
                and subscribe/manage CTA); the audit flagged the hero + plan
                card duplication as page bloat. */}
            <div className="flex flex-col gap-3">
              {TIER_DEFS.filter(tier => tier.id !== 'elite').map(tier => {
                const cardState = getCardState(tier);
                const isActive  = cardState === 'active';
                const isGrace   = cardState === 'grace';
                const isHold    = cardState === 'hold';

                return (
                  <div
                    key={tier.id}
                    className="w-full rounded-2xl p-4 relative"
                    style={{
                      background: 'rgba(15,10,25,0.70)',
                      border: `1px solid ${tier.border}`,
                      borderRadius: 16,
                    }}
                    data-testid={`tier-${tier.id}`}
                  >
                    {/* MOST POPULAR / BEST VALUE tag */}
                    {tier.badge && !isActive && !isGrace && !isHold && (
                      <div
                        className="absolute -top-3 right-4 text-[11px] font-bold px-3 py-1 rounded-full uppercase"
                        style={{
                          background: tier.id === 'pro' ? '#FFD700' : '#9D7DC8',
                          color: tier.id === 'pro' ? '#0B0B0D' : '#fff',
                          letterSpacing: '0.04em',
                          fontFamily: 'Impact, "Arial Narrow Bold", Arial, sans-serif',
                        }}
                      >
                        {tier.badge}
                      </div>
                    )}

                    {/* ACTIVE / GRACE / HOLD tag */}
                    {(isActive || isGrace || isHold) && (
                      <div
                        className="absolute -top-3 right-4 text-[10px] font-bold px-3 py-1 rounded-full uppercase"
                        style={{
                          background: isGrace ? '#f59e0b' : isHold ? '#ef4444' : '#22c55e',
                          color: '#0B0B0D',
                          letterSpacing: '0.04em',
                        }}
                      >
                        {isGrace ? 'GRACE PERIOD' : isHold ? 'PAYMENT HOLD' : 'ACTIVE'}
                      </div>
                    )}

                    {/* Grace period warning */}
                    {isGrace && (
                      <div className="mb-3 py-2 px-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-400">
                        Payment issue — update payment in your app store within 3 days to keep benefits.
                      </div>
                    )}
                    {isHold && (
                      <div className="mb-3 py-2 px-3 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-400">
                        Benefits paused — update your payment method in your app store to restore access.
                      </div>
                    )}

                    {/* 3-column layout: medallion | info | button */}
                    <div className="flex items-center gap-3">

                      {/* LEFT: Medallion */}
                      <div className="shrink-0">
                        {tier.id === 'basic' ? (
                          <div
                            style={{
                              width: 80,
                              height: 80,
                              borderRadius: '50%',
                              background: 'radial-gradient(circle at 40% 35%, #8B5A2B, #4A2C17)',
                              border: '4px solid rgba(139,90,43,0.6)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              boxShadow: '0 2px 12px rgba(0,0,0,0.5)',
                            }}
                          >
                            <span style={{ color: '#D4AF37', fontWeight: 900, fontSize: 36, fontFamily: 'Georgia, "Times New Roman", serif', lineHeight: 1 }}>I</span>
                          </div>
                        ) : (
                          <img
                            src={tier.emblem}
                            alt={tier.name}
                            style={{ width: 80, height: 80, objectFit: 'contain' }}
                            onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                          />
                        )}
                      </div>

                      {/* CENTER: Name + price + benefits */}
                      <div className="flex-1 min-w-0">
                        <div style={{ fontWeight: 700, color: tier.color, fontSize: 15, marginBottom: 1 }}>{tier.name}</div>

                        {/* Price display */}
                        {tier.tier === null ? (
                          <div style={{ fontWeight: 900, fontSize: 24, color: '#C0C0C0', lineHeight: 1.1, marginBottom: 4 }}>FREE</div>
                        ) : (
                          <div className="flex items-baseline gap-1 mb-1">
                            <span style={{ fontWeight: 900, fontSize: 22, color: '#fff', fontFamily: 'var(--font-num)' }}>
                              {subscriptionPriceFor(tier)}
                            </span>
                            <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)', fontWeight: 600 }}>
                              {billingPeriod === 'monthly' ? '/MO' : '/YR'}
                            </span>
                          </div>
                        )}
                        {yearlySavingsLineFor(tier) && (
                          <div style={{ fontSize: 12, color: tier.color, fontFamily: 'var(--font-num)', marginBottom: 4 }}>{yearlySavingsLineFor(tier)}</div>
                        )}

                        {/* Benefits list */}
                        <ul className="space-y-0.5 mt-1">
                          {tier.features.map((f, i) => (
                            <li key={i} className="flex items-start gap-1.5" style={{ fontSize: 12, color: 'rgba(255,255,255,0.72)' }}>
                              <span style={{ color: tier.id === 'basic' ? '#C0C0C0' : tier.id === 'pro' ? '#FFD700' : '#9D7DC8', flexShrink: 0, fontSize: 7, marginTop: 3 }}>◆</span>
                              {f}
                            </li>
                          ))}
                        </ul>

                        {/* Expiry line for active */}
                        {(isActive || isGrace || isHold) && subStatus?.expiresAt && tier.tier !== null && (
                          <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.40)', fontFamily: 'monospace', marginTop: 4 }}>
                            {subStatus.autoRenewing ? 'Renews' : 'Expires'} {formatExpiry(subStatus.expiresAt)}
                          </div>
                        )}
                      </div>

                      {/* RIGHT: Action button */}
                      <div className="shrink-0" style={{ width: 112 }}>
                        <TierCTA tier={tier} />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <p className="text-sm text-white/70 text-center mt-3 leading-relaxed">
              Subscriptions auto-renew. Cancel anytime via your app store. Virtual chips and Stripes have no real-world value.
              {' '}
              <Link href="/terms"   className="underline" style={{ color: 'rgba(255,215,0,0.85)', fontSize: 12 }}>Terms of Use</Link>
              {' · '}
              <Link href="/privacy" className="underline" style={{ color: 'rgba(255,215,0,0.85)', fontSize: 12 }}>Privacy Policy</Link>
            </p>
          </div>

          {/* ══════════════════════════════════════════════════════════════ */}
          {/* BUY STRIPES                                                    */}
          {/* ══════════════════════════════════════════════════════════════ */}
          <div className="mb-6">
            <SectionHeader>BUY STRIPES</SectionHeader>

            {/* Purchase status message */}
            {purchaseMsg && (
              <div
                className="text-sm text-center mb-3 py-2 px-3 rounded-xl"
                style={{
                  background: purchaseMsg.startsWith('✓') ? 'rgba(34,197,94,0.12)' : 'rgba(239,68,68,0.12)',
                  color: purchaseMsg.startsWith('✓') ? '#4ade80' : '#f87171',
                }}
              >
                {purchaseMsg}
              </div>
            )}

            {/* Pack rows */}
            <div className="yard-stripes-pack-grid">
              {activePacks.map((pack, packIndex) => (
                <div
                  key={pack.id}
                  className="relative"
                  data-testid={`pack-${pack.id}`}
                >
                  {/* Pill tag */}
                  {pack.badge && (
                    <div
                      className="absolute z-10 text-[11px] font-bold uppercase"
                      style={{
                        top: -8,
                        right: 14,
                        background: '#C9A227',
                        color: '#150A2E',
                        padding: '4px 10px',
                        borderRadius: 12,
                        letterSpacing: '0.05em',
                        fontFamily: 'Impact, "Arial Narrow Bold", Arial, sans-serif',
                      }}
                    >
                      {pack.badge}
                    </div>
                  )}

                  <div
                    className="yard-stripes-pack-content flex items-center gap-3"
                    style={{
                      background: 'rgba(15,10,25,0.50)',
                      borderRadius: 14,
                      padding: '14px 18px',
                      border: pack.featured
                        ? '2px solid #C9A227'
                        : '1px solid rgba(120,70,220,0.35)',
                      boxShadow: pack.featured
                        ? '0 0 16px rgba(201,162,39,0.35)'
                        : 'none',
                    }}
                  >
                    {/* Tier illustration only; approved product amount below remains authoritative. */}
                    <div className="shrink-0">
                      <img
                        src={STRIPES_ART[Math.min(packIndex, STRIPES_ART.length - 1)]}
                        alt=""
                        aria-hidden="true"
                        className="yard-shop-pack-art"
                        style={{ width: 70 }}
                        onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                      />
                    </div>

                    {/* Name + amount */}
                    <div className="flex-1 min-w-0">
                      <div style={{ fontWeight: 700, fontSize: 15, color: 'rgba(255,255,255,0.90)' }}>{pack.name}</div>
                      <div style={{ fontWeight: 900, fontSize: 18, color: '#C9A227', fontFamily: 'var(--font-num)', lineHeight: 1.2 }}>
                        {pack.stripes}◆
                      </div>
                    </div>

                    {/* Price button */}
                    <button
                      onClick={() => handlePurchase(pack.id)}
                      disabled={!!purchaseBusy}
                      className="shrink-0 transition-all duration-150 active:scale-[0.97]"
                      style={{
                        background: purchaseBusy === pack.id
                          ? 'rgba(88,28,135,0.50)'
                          : 'linear-gradient(135deg, #FFD700 0%, #C9A227 100%)',
                        color: '#150A2E',
                        fontWeight: 800,
                        padding: '12px 20px',
                        borderRadius: 10,
                        border: 'none',
                        cursor: 'pointer',
                        fontSize: 14,
                        boxShadow: purchaseBusy === pack.id ? 'none' : '0 2px 8px rgba(201,162,39,0.40)',
                        opacity: purchaseBusy && purchaseBusy !== pack.id ? 0.4 : 1,
                        minHeight: 48,
                        minWidth: 72,
                        letterSpacing: '0.02em',
                      }}
                      data-testid={`button-buy-${pack.id}`}
                    >
                      {purchaseBusy === pack.id ? '…' : storePrice(pack.id, pack.price)}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <p className="text-xs text-white/40 text-center mt-4 leading-relaxed italic">
              Stripes are virtual currency for cosmetic features only. No real-world value. Purchases processed by {purchasesProcessedBy}.
            </p>
          </div>

          <div className="yard-shop-hero mb-6 p-4 text-center" data-testid="personal-chip-packs-section">
            <SectionHeader>CHIP BALANCE</SectionHeader>
            <p className="text-sm leading-relaxed text-[#EDE9FE]">Personal chip packs are not available for purchase. Your table stack and chip bonuses remain available through gameplay and existing claim offers.</p>
          </div>

          {firstPurchaseOffer?.eligible
            && firstPurchaseOffer.available
            && !firstPurchaseOffer.claimed
            && firstPurchaseMsLeft > 0 && (
            <div
              className="mb-6 rounded-2xl p-4"
              style={{
                border: '1px solid rgba(255,107,26,0.7)',
                background: 'linear-gradient(135deg, rgba(255,107,26,0.20), rgba(201,162,39,0.13))',
                boxShadow: '0 0 24px rgba(255,107,26,0.15)',
              }}
              data-testid="first-purchase-bundle-offer"
            >
              <div className="text-center font-black text-lg tracking-wide text-[#FFD36B]">
                FIRST-PURCHASE SPECIAL
              </div>
              <p className="text-center text-xs text-white/75 mt-1">
                One-time offer — expires in <span className="cgp-num font-bold text-[#FFB36B]" data-testid="first-purchase-countdown">{firstPurchaseCountdown}</span>
              </p>
              <div className="my-4 text-center">
                <div className="cgp-num font-black text-2xl text-white">
                  {FIRST_PURCHASE_BUNDLE.chips.toLocaleString()} chips + {FIRST_PURCHASE_BUNDLE.stripes}◆
                </div>
                <div className="text-xl font-black text-[#FFD36B]">{firstPurchasePrice}</div>
              </div>
              <button
                onClick={handleFirstPurchaseBundle}
                disabled={!!purchaseBusy || firstPurchaseMsLeft <= 0}
                className="w-full rounded-xl py-3 font-black tracking-wide text-[#0B0B0D] transition active:scale-[0.98]"
                style={{
                  background: 'linear-gradient(135deg, #FFD36B, #FF8C42)',
                  opacity: purchaseBusy ? 0.5 : 1,
                }}
                data-testid="button-first-purchase-bundle"
              >
                {purchaseBusy === FIRST_PURCHASE_BUNDLE.googleId ? '…' : `CLAIM ONE-TIME BUNDLE — ${firstPurchasePrice}`}
              </button>
              <p className="text-xs text-center text-white/50 mt-2">
                For new purchasers only. Chips and Stripes have no real-world value.
              </p>
            </div>
          )}

          <div className="h-24" />
        </div>
      </div>
      <YardBottomNav active="MY CHIPS" />
    </div>
  );
}
