// lib/referrals.ts
// Referral tier + reward logic for AI Ignite 360
// RULE: Tiers only count PAID referrals (payment.status === 'confirmed').
// A referral that has registered but not paid does NOT count toward any tier.

export type ReferralStatus = "pending" | "paid" | "refunded" | "failed";

export interface Referral {
  id: string;
  referrerId: string;
  referredUserId: string;
  status: ReferralStatus;
  createdAt: string;
  paidAt: string | null;
}

export interface RewardTier {
  id: string;
  paidReferralsRequired: number;
  type: "credit" | "badge" | "masterclass" | "certificate" | "partner";
  label: string;
  creditAmountGBP?: number; // only set for the credit tier
}

// Tier table — matches the structure in the master prompt,
// but every threshold below is counted in PAID referrals only.
export const REWARD_TIERS: RewardTier[] = [
  {
    id: "credit_15",
    paidReferralsRequired: 3,
    type: "credit",
    label: "£15 in referral credits",
    creditAmountGBP: 15,
  },
  {
    id: "ambassador_badge",
    paidReferralsRequired: 10,
    type: "badge",
    label: "AI Ignite 360 Ambassador Badge",
  },
  {
    id: "masterclass",
    paidReferralsRequired: 20,
    type: "masterclass",
    label: "Exclusive AI Masterclass",
  },
  {
    id: "campus_ambassador",
    paidReferralsRequired: 50,
    type: "certificate",
    label: "Campus Ambassador Certificate + Featured Profile",
  },
  {
    id: "official_partner",
    paidReferralsRequired: 100,
    type: "partner",
    label: "Invitation to become an official AI Ignite 360 Partner",
  },
];

/** Counts only referrals whose payment has actually cleared. */
export function countPaidReferrals(referrals: Referral[]): number {
  return referrals.filter((r) => r.status === "paid").length;
}

/** Returns every tier the user has unlocked so far, based on paid referrals. */
export function getUnlockedTiers(referrals: Referral[]): RewardTier[] {
  const paidCount = countPaidReferrals(referrals);
  return REWARD_TIERS.filter((t) => paidCount >= t.paidReferralsRequired);
}

/** Returns the next tier still locked, and how many more paid referrals are needed. */
export function getNextTier(referrals: Referral[]): {
  tier: RewardTier | null;
  paidCount: number;
  remaining: number;
} {
  const paidCount = countPaidReferrals(referrals);
  const next = REWARD_TIERS.find((t) => paidCount < t.paidReferralsRequired) ?? null;
  return {
    tier: next,
    paidCount,
    remaining: next ? next.paidReferralsRequired - paidCount : 0,
  };
}

/**
 * Call this from your Stripe webhook handler AFTER payment.status is
 * confirmed for the referred user. It flips that referral to "paid"
 * and re-evaluates tiers — the £15 credit only appears in the wallet
 * once this pushes paidCount to 3.
 */
export function onReferralPaymentConfirmed(
  referrals: Referral[],
  referralId: string
): Referral[] {
  return referrals.map((r) =>
    r.id === referralId ? { ...r, status: "paid", paidAt: new Date().toISOString() } : r
  );
}

/**
 * Call this from your refund webhook. If the refunded referral had
 * already been counted toward the 3-referral credit, this can drop
 * the user back below the threshold — handle clawback in your wallet
 * logic by re-running getUnlockedTiers() after this.
 */
export function onReferralRefunded(referrals: Referral[], referralId: string): Referral[] {
  return referrals.map((r) => (r.id === referralId ? { ...r, status: "refunded" } : r));
}
