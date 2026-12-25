import { Button, Flexbox, Text } from '@lobehub/ui';
import { CheckCircle2, Coins, ExternalLink, RefreshCw, Sparkles, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import {
  classifyBillingError,
  creditsUrl,
  formatBalanceUsd,
  formatPlanName,
  hasBillingRecovered,
  isTopPlan,
  plansUrl,
} from '../../../lib/billing.ts';
import { formatUsd, CREDITS_PER_DOLLAR } from '../../../lib/imageCost.ts';
import type { AccountBilling } from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { t } from '../../i18n.ts';
import type { Workbench } from './useWorkbench.ts';

const errorText = (error: unknown): string => {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  return '';
};

/**
 * Surfaces failed AI calls cleanly. When the failure is a quota / balance / plan limit, guides the user to LobeHub
 * to buy or upgrade a plan (`/settings/plans`) or top up credits (`/settings/credits`), or enables rolling-plan overflow
 * in one click when they already have balance. Automatically detects updated balance/plan when the user switches back
 * from LobeHub so they can resume right away.
 */
export function CreditNotice({
  error,
  onRetry,
  requiredUsd,
  wb,
}: {
  error: unknown;
  onRetry?: () => void;
  requiredUsd?: number;
  wb?: Workbench;
}) {
  const account = useAccount();
  const billing = account.billing;
  const kind = classifyBillingError(error, billing);
  const url = (wb?.session && typeof wb.session === 'object' ? wb.session.lobehubUrl : '') || account.lobehubUrl;
  const baselineRef = useRef<AccountBilling | null>(null);
  const [openedBilling, setOpenedBilling] = useState(false);
  const [enablingOverflow, setEnablingOverflow] = useState(false);
  const [retrying, setRetrying] = useState(false);

  // Capture the billing snapshot at the moment this notice first appears so returning after paying resolves it automatically.
  useEffect(() => {
    if (kind && billing && !baselineRef.current) {
      baselineRef.current = billing;
    }
  }, [kind, billing]);

  if (!kind) {
    const msg = errorText(error);
    return msg ? <Text data-testid="wb-error" type={'danger'}>{msg}</Text> : null;
  }

  const recovered = hasBillingRecovered(baselineRef.current, billing, kind);
  const currentUsd = billing ? billing.balanceUsd + (billing.subscriptionRemainingUsd ?? 0) : null;
  const neededText = requiredUsd !== undefined ? formatUsd(Math.ceil(requiredUsd * CREDITS_PER_DOLLAR)) : null;

  const markOpened = () => {
    if (billing) baselineRef.current = billing;
    setOpenedBilling(true);
  };

  const handleRetry = async () => {
    if (!onRetry) return;
    setRetrying(true);
    try {
      await account.refreshBilling();
      onRetry();
    } finally {
      setRetrying(false);
    }
  };

  const handleEnableOverflow = async () => {
    setEnablingOverflow(true);
    try {
      const ok = await account.enableOverflowNow();
      if (ok && onRetry) onRetry();
    } finally {
      setEnablingOverflow(false);
    }
  };

  if (recovered) {
    return (
      <Flexbox
        align={'center'}
        data-testid="wb-credits-recovered"
        gap={8}
        style={{
          background: 'var(--lobe-color-success-bg, rgba(34,197,94,.12))',
          border: '1px solid var(--lobe-color-success-border, rgba(34,197,94,.35))',
          borderRadius: 10,
          padding: 12,
          textAlign: 'center',
          width: '100%',
        }}
      >
        <CheckCircle2 size={22} style={{ color: 'var(--lobe-color-success, #22c55e)' }} />
        <Text weight={600}>{t('billing.recoveredTitle')}</Text>
        <Text fontSize={12} type={'secondary'}>
          {billing
            ? t('billing.recoveredBody')
                .replace('{plan}', formatPlanName(billing.plan))
                .replace('{balance}', formatBalanceUsd(currentUsd ?? 0))
            : t('billing.recoveredBodySimple')}
        </Text>
        {onRetry && (
          <Button block icon={RefreshCw} loading={retrying} onClick={() => void handleRetry()} size={'small'} variant={'primary'}>
            {t('billing.resumeNow')}
          </Button>
        )}
      </Flexbox>
    );
  }

  const titleKey =
    kind === 'overflow_off'
      ? 'billing.overflowTitle'
      : kind === 'plan_restricted'
        ? 'billing.planRestrictedTitle'
        : 'wb.noCredits';

  const bodyText =
    kind === 'overflow_off'
      ? t('billing.overflowBody').replace('{balance}', formatBalanceUsd(billing?.balanceUsd ?? 0))
      : kind === 'plan_restricted'
        ? t('billing.planRestrictedBody')
        : t('wb.noCreditsBody');

  return (
    <Flexbox
      align={'center'}
      data-kind={kind}
      data-testid="wb-no-credits"
      gap={8}
      style={{
        background: 'var(--lobe-color-fill-quaternary, rgba(128,128,128,.08))',
        border: '1px solid var(--lobe-color-border, rgba(128,128,128,.25))',
        borderRadius: 10,
        padding: 12,
        textAlign: 'center',
        width: '100%',
      }}
    >
      {kind === 'overflow_off' ? <Zap size={22} /> : kind === 'plan_restricted' ? <Sparkles size={22} /> : <Coins size={22} />}
      <Text weight={600}>{t(titleKey)}</Text>
      <Text fontSize={12} type={'secondary'}>{bodyText}</Text>
      {(neededText || currentUsd !== null) && (
        <Text className="mono" fontSize={12} type={'secondary'}>
          {neededText && currentUsd !== null
            ? t('billing.costVsBalance').replace('{need}', neededText).replace('{balance}', formatBalanceUsd(currentUsd))
            : currentUsd !== null
              ? `${t('billing.balanceLabel')}: ${formatBalanceUsd(currentUsd)}`
              : t('billing.needEstimate').replace('{need}', neededText!)}
        </Text>
      )}

      <Flexbox gap={6} style={{ width: '100%' }}>
        {kind === 'overflow_off' ? (
          <>
            <Button
              block
              data-testid="wb-enable-overflow"
              icon={Zap}
              loading={enablingOverflow}
              onClick={() => void handleEnableOverflow()}
              size={'small'}
              variant={'primary'}
            >
              {t('billing.enableOverflowBtn')}
            </Button>
            {url && !isTopPlan(billing?.plan) && (
              <Button block href={plansUrl(url)} icon={ExternalLink} onClick={markOpened} size={'small'} target="_blank">
                {t('billing.goPlans')}
              </Button>
            )}
          </>
        ) : kind === 'plan_restricted' ? (
          <>
            {url && (
              <Button block data-testid="wb-go-plans" href={plansUrl(url)} icon={Sparkles} onClick={markOpened} size={'small'} target="_blank" variant={'primary'}>
                {t('billing.goPlans')}
              </Button>
            )}
            <Flexbox gap={6} horizontal>
              {url && (
                <Button block data-testid="wb-go-credits" href={creditsUrl(url)} icon={Coins} onClick={markOpened} size={'small'} target="_blank">
                  {t('wb.topUp')}
                </Button>
              )}
              {onRetry && (
                <Button block icon={RefreshCw} loading={retrying} onClick={() => void handleRetry()} size={'small'}>
                  {t('wb.retryAfterTopUp')}
                </Button>
              )}
            </Flexbox>
          </>
        ) : (
          <>
            {url && (
              <Button block data-testid="wb-go-credits" href={creditsUrl(url)} icon={Coins} onClick={markOpened} size={'small'} target="_blank" variant={'primary'}>
                {t('wb.topUp')}
              </Button>
            )}
            <Flexbox gap={6} horizontal>
              {url && !isTopPlan(billing?.plan) && (
                <Button block data-testid="wb-go-plans" href={plansUrl(url)} icon={Sparkles} onClick={markOpened} size={'small'} target="_blank">
                  {t('billing.goPlansShort')}
                </Button>
              )}
              {onRetry && (
                <Button block icon={RefreshCw} loading={retrying} onClick={() => void handleRetry()} size={'small'}>
                  {t('wb.retryAfterTopUp')}
                </Button>
              )}
            </Flexbox>
          </>
        )}
      </Flexbox>

      {openedBilling && (
        <Text fontSize={11} type={'secondary'}>{t('billing.returnAutoRefresh')}</Text>
      )}
    </Flexbox>
  );
}
