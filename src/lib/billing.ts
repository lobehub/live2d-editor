import { type AccountBilling, BillingError } from '../platform/contract.ts';

const CREDIT_RE = /insufficient|not enough|out of credits|check your credits|credits?\b.*(exhaust|low|required)|balance|quota|payment required|\b402\b|freeplanlimit|subscriptionplanlimit|modelaccessrestricted|paid plans? only|not included in this plan|余额|额度|不足/i;
const PLAN_RESTRICTED_RE = /freeplanlimit|modelaccessrestricted|paid plans? only|not included in this plan/i;
const FREE_LIKE_PLANS = new Set(['free', 'hobby', 'basic']);
const TOP_PLANS = new Set(['max', 'ultimate']);
const PLAN_RANK: Record<string, number> = { basic: 2, free: 0, hobby: 1, max: 6, plus: 3, premium: 4, pro: 5, starter: 3, ultimate: 6 };

const errorText = (error: unknown): string => {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  return '';
};

/** Whether a failure from LobeHub means the account ran out of credits, hit a plan window, or needs a higher plan. */
export const isInsufficientCredits = (error: unknown): boolean => {
  if (error instanceof BillingError) return true;
  const message = errorText(error);
  return !!message && CREDIT_RE.test(message);
};

export type BillingBlockKind = 'overflow_off' | 'plan_restricted' | 'insufficient_balance';

/**
 * Classifies a billing/quota error together with live account billing state so the UI can pick the right recovery path:
 * - `overflow_off`: rolling plan hit its window cap, but the account already holds top-up balance with overflow turned off.
 * - `plan_restricted`: Free / Hobby / Basic plan hit its free limit or model tier gate (lead with LobeHub plan purchase, top-up as secondary).
 * - `insufficient_balance`: paid account ran out of balance/window (lead with LobeHub credit top-up, plan upgrade as secondary).
 */
export const classifyBillingError = (error: unknown, billing?: AccountBilling | null): BillingBlockKind | null => {
  if (!isInsufficientCredits(error)) return null;

  const code = error instanceof BillingError ? error.code : undefined;
  const msg = errorText(error);
  const plan = (error instanceof BillingError && error.plan ? error.plan : billing?.plan)?.toLowerCase();

  // Rolling plan with balance already sitting in the account: turning overflow on unblocks immediately without paying again.
  if (
    billing?.rolling &&
    !billing.rolling.overflowEnabled &&
    billing.balanceUsd > 0 &&
    code !== 'ModelAccessRestricted' &&
    code !== 'FreePlanLimit'
  ) {
    return 'overflow_off';
  }

  if (code === 'FreePlanLimit' || code === 'ModelAccessRestricted' || PLAN_RESTRICTED_RE.test(msg)) {
    return 'plan_restricted';
  }

  if (plan && FREE_LIKE_PLANS.has(plan)) {
    return 'plan_restricted';
  }

  return 'insufficient_balance';
};

/** Whether live account billing has improved since a billing error was shown (top-up landed, plan upgraded, or overflow enabled). */
export const hasBillingRecovered = (
  baseline: AccountBilling | null,
  current: AccountBilling | null,
  kind: BillingBlockKind,
): boolean => {
  if (!baseline || !current) return false;
  if (kind === 'overflow_off' && current.rolling?.overflowEnabled && !baseline.rolling?.overflowEnabled) return true;
  if (current.balanceUsd > baseline.balanceUsd + 0.0001) return true;
  if ((current.subscriptionRemainingUsd ?? 0) > (baseline.subscriptionRemainingUsd ?? 0) + 0.0001) return true;
  const prevRank = PLAN_RANK[baseline.plan.toLowerCase()] ?? -1;
  const nextRank = PLAN_RANK[current.plan.toLowerCase()] ?? -1;
  if (nextRank > prevRank) return true;
  if (baseline.rolling && current.rolling && current.rolling.minPercentLeft > baseline.rolling.minPercentLeft && baseline.rolling.minPercentLeft === 0) return true;
  return false;
};

export const isTopPlan = (plan: string | null | undefined): boolean =>
  !!plan && TOP_PLANS.has(plan.toLowerCase());

export const formatPlanName = (plan: string): string => {
  const lower = plan.toLowerCase();
  if (!lower) return 'Free';
  return lower.charAt(0).toUpperCase() + lower.slice(1);
};

export const formatBalanceUsd = (usd: number): string => {
  if (!Number.isFinite(usd) || usd <= 0) return '$0.00';
  return usd >= 100 ? `$${usd.toFixed(0)}` : `$${usd.toFixed(2)}`;
};

const stripSlash = (url: string): string => url.replace(/\/+$/, '');

/** The LobeHub page where the account tops up its credits. */
export const creditsUrl = (lobehubUrl: string): string => `${stripSlash(lobehubUrl)}/settings/credits`;

/** The LobeHub page where the account buys or upgrades a subscription plan. */
export const plansUrl = (lobehubUrl: string): string => `${stripSlash(lobehubUrl)}/settings/plans`;

/** The LobeHub page showing credit usage and spend history. */
export const usageUrl = (lobehubUrl: string): string => `${stripSlash(lobehubUrl)}/settings/usage`;

/** The LobeHub page showing billing history and invoices. */
export const billingUrl = (lobehubUrl: string): string => `${stripSlash(lobehubUrl)}/settings/billing`;
