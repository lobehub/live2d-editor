import { describe, expect, it } from 'vitest';
import {
  billingUrl,
  classifyBillingError,
  creditsUrl,
  formatBalanceUsd,
  formatPlanName,
  hasBillingRecovered,
  isInsufficientCredits,
  isTopPlan,
  plansUrl,
  usageUrl,
} from '../src/lib/billing.ts';
import { type AccountBilling, BillingError } from '../src/platform/contract.ts';

describe('billing', () => {
  it('spots credit, quota, and plan-access failures', () => {
    expect(isInsufficientCredits('LobeHub did not start the generation (check your credits)')).toBe(true);
    expect(isInsufficientCredits('Insufficient credits')).toBe(true);
    expect(isInsufficientCredits('Model "gemini-nano-banana-3:image" is available on paid plans only')).toBe(true);
    expect(isInsufficientCredits('额度不足')).toBe(true);
    expect(isInsufficientCredits(new BillingError('ModelAccessRestricted', 'blocked'))).toBe(true);
    expect(isInsufficientCredits(new BillingError('FreePlanLimit', 'limit reached'))).toBe(true);
    expect(isInsufficientCredits('network down')).toBe(false);
    expect(isInsufficientCredits(null)).toBe(false);
  });

  it('classifies overflow_off, plan_restricted, and insufficient_balance accurately', () => {
    const rollingOffWithBalance: AccountBilling = {
      balanceUsd: 8.5,
      plan: 'plus',
      rolling: { minPercentLeft: 0, overflowEnabled: false, resetAt: null },
    };
    expect(classifyBillingError(new BillingError('SubscriptionPlanLimit', 'Insufficient balance'), rollingOffWithBalance)).toBe('overflow_off');

    const rollingOnNoBalance: AccountBilling = {
      balanceUsd: 0,
      plan: 'plus',
      rolling: { minPercentLeft: 0, overflowEnabled: true, resetAt: null },
    };
    expect(classifyBillingError(new BillingError('SubscriptionPlanLimit', 'Insufficient balance'), rollingOnNoBalance)).toBe('insufficient_balance');

    const freeBilling: AccountBilling = { balanceUsd: 0, freePercentLeft: 0, plan: 'free' };
    expect(classifyBillingError(new BillingError('FreePlanLimit', 'Insufficient balance'), freeBilling)).toBe('plan_restricted');
    expect(classifyBillingError(new BillingError('ModelAccessRestricted', 'paid plans only', { plan: 'free' }), freeBilling)).toBe('plan_restricted');
    expect(classifyBillingError('Insufficient credits', freeBilling)).toBe('plan_restricted');

    expect(classifyBillingError('network down', rollingOnNoBalance)).toBeNull();
  });

  it('detects recovery when balance increases, plan upgrades, or overflow is enabled', () => {
    const free0: AccountBilling = { balanceUsd: 0, freePercentLeft: 0, plan: 'free' };
    expect(hasBillingRecovered(free0, { ...free0, balanceUsd: 10 }, 'plan_restricted')).toBe(true);
    expect(hasBillingRecovered(free0, { balanceUsd: 0, plan: 'plus' }, 'plan_restricted')).toBe(true);
    expect(hasBillingRecovered(free0, free0, 'plan_restricted')).toBe(false);

    const rollingOff: AccountBilling = {
      balanceUsd: 5,
      plan: 'plus',
      rolling: { minPercentLeft: 0, overflowEnabled: false, resetAt: null },
    };
    expect(hasBillingRecovered(rollingOff, { ...rollingOff, rolling: { minPercentLeft: 0, overflowEnabled: true, resetAt: null } }, 'overflow_off')).toBe(true);
  });

  it('builds LobeHub billing and plan links and formats plan/balance', () => {
    expect(creditsUrl('https://app.lobehub.com/')).toBe('https://app.lobehub.com/settings/credits');
    expect(plansUrl('https://app.lobehub.com/')).toBe('https://app.lobehub.com/settings/plans');
    expect(usageUrl('https://app.lobehub.com')).toBe('https://app.lobehub.com/settings/usage');
    expect(billingUrl('https://app.lobehub.com')).toBe('https://app.lobehub.com/settings/billing');
    expect(formatPlanName('plus')).toBe('Plus');
    expect(formatBalanceUsd(12.4)).toBe('$12.40');
    expect(formatBalanceUsd(0)).toBe('$0.00');
    expect(isTopPlan('max')).toBe(true);
    expect(isTopPlan('plus')).toBe(false);
  });
});
