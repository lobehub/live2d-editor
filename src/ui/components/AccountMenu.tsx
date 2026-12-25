import { ActionIcon, Avatar, Button, Flexbox, Popover, Skeleton, Tag, Text } from '@lobehub/ui';
import { AlertCircle, ChevronsUpDown, Coins, ExternalLink, LogIn, LogOut, RefreshCw, Settings, Sparkles } from 'lucide-react';
import { useState } from 'react';

import { creditsUrl, formatBalanceUsd, formatPlanName, isTopPlan, plansUrl, usageUrl } from '../../lib/billing.ts';
import { saveSignInIntent } from '../../lib/signInIntent.ts';
import { signInUrl } from '../../platform/index.ts';
import { useAccount } from '../account.tsx';
import { t } from '../i18n.ts';
import { SettingsModal } from './SettingsModal.tsx';

const row = { alignItems: 'center', background: 'transparent', border: 0, borderRadius: 6, color: 'inherit', cursor: 'pointer', display: 'flex', font: 'inherit', gap: 8, padding: '6px 8px', textAlign: 'left', width: '100%' } as const;

function Row({ icon, name, onClick }: { icon: React.ReactNode; name: string; onClick: () => void }) {
  return (
    <button data-space={name} onClick={onClick} style={row} type="button">
      {icon}
      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
    </button>
  );
}

/**
 * The one place for who you are, at the bottom of the left panel:
 * - Signed out: clear primary Sign In button + dedicated Settings button (never hidden under Settings).
 * - Unreachable: clear retry button + Settings.
 * - Signed in: avatar, name, plan badge, live balance/quota summary, LobeHub top-up/upgrade links, settings, and sign-out.
 */
export function AccountMenu() {
  const account = useAccount();
  const { billing, lobehubUrl, session, user } = account;
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState(false);

  if (session === 'loading') {
    return (
      <Flexbox align={'center'} data-testid="account-skeleton" gap={8} horizontal style={{ padding: '5px 8px' }}>
        <Skeleton.Avatar size={26} />
        <Skeleton.Text rows={1} width={'50%'} />
      </Flexbox>
    );
  }

  const goSignIn = () => {
    saveSignInIntent({});
    location.href = signInUrl(location.pathname + location.search);
  };

  if (session === 'down') {
    return (
      <>
        <Flexbox align={'center'} data-testid="account-down" gap={6} horizontal style={{ padding: '5px 8px' }}>
          <AlertCircle size={15} style={{ color: 'var(--lobe-color-error, #ef4444)', flex: 'none' }} />
          <Text ellipsis fontSize={12} style={{ flex: 1, minWidth: 0 }} type={'danger'}>{t('account.downShort')}</Text>
          <Button icon={RefreshCw} onClick={() => void account.refreshSession()} size={'small'}>{t('account.retry')}</Button>
          <ActionIcon aria-label={t('account.settings')} icon={Settings} onClick={() => setSettings(true)} size={'small'} title={t('account.settings')} />
        </Flexbox>
        <SettingsModal onClose={() => setSettings(false)} open={settings} />
      </>
    );
  }

  if (!user) {
    return (
      <>
        <Flexbox align={'center'} data-testid="account-guest-bar" gap={6} horizontal style={{ padding: '6px 8px' }}>
          <Button block data-testid="account-signin-btn" icon={LogIn} onClick={goSignIn} size={'small'} variant={'primary'}>
            {t('account.signIn')}
          </Button>
          <ActionIcon aria-label={t('account.settings')} data-testid="account-settings-btn" icon={Settings} onClick={() => setSettings(true)} size={'small'} title={t('account.settings')} />
        </Flexbox>
        <SettingsModal onClose={() => setSettings(false)} open={settings} />
      </>
    );
  }

  const name = user.name ?? user.email ?? t('account.guest');
  const planName = billing ? formatPlanName(billing.plan) : null;
  const totalUsd = billing ? billing.balanceUsd + (billing.subscriptionRemainingUsd ?? 0) : null;
  const subtitle = billing
    ? billing.rolling
      ? `${t('billing.balanceShort')} ${formatBalanceUsd(billing.balanceUsd)} · ${t('billing.quotaShort')} ${billing.rolling.minPercentLeft}%`
      : billing.freePercentLeft !== undefined && billing.balanceUsd <= 0
        ? `${t('billing.freeLeft').replace('{n}', String(billing.freePercentLeft))}`
        : `${t('billing.balanceShort')} ${formatBalanceUsd(totalUsd ?? 0)}`
    : user.name && user.email
      ? user.email
      : null;

  const quotaPercent = billing?.rolling
    ? billing.rolling.minPercentLeft
    : billing?.freePercentLeft;

  const content = (
    <Flexbox data-testid="account-menu" gap={4} style={{ width: 288 }}>
      <Flexbox gap={2} style={{ padding: '4px 8px' }}>
        <Flexbox align={'center'} gap={6} horizontal>
          <Text ellipsis style={{ flex: 1, minWidth: 0 }} weight={600}>{name}</Text>
          {planName && <Tag color={billing?.plan.toLowerCase() === 'free' ? undefined : 'blue'} size={'small'}>{planName}</Tag>}
        </Flexbox>
        {user.name && user.email && <Text ellipsis fontSize={12} type={'secondary'}>{user.email}</Text>}
      </Flexbox>

      {billing && (
        <Flexbox
          data-testid="account-billing-summary"
          gap={8}
          style={{
            background: 'var(--lobe-color-fill-quaternary, rgba(128,128,128,.08))',
            borderRadius: 8,
            margin: '4px 4px',
            padding: 10,
          }}
        >
          <Flexbox align={'baseline'} horizontal justify={'space-between'}>
            <Text fontSize={12} type={'secondary'}>{t('billing.balanceLabel')}</Text>
            <Text className="mono" fontSize={15} weight={600}>{formatBalanceUsd(totalUsd ?? 0)}</Text>
          </Flexbox>
          {quotaPercent !== undefined && (
            <Flexbox gap={4}>
              <Flexbox align={'center'} horizontal justify={'space-between'}>
                <Text fontSize={11} type={'secondary'}>{billing.rolling ? t('billing.rollingQuota') : t('billing.freeQuota')}</Text>
                <Text className="mono" fontSize={11} type={'secondary'}>{quotaPercent}%</Text>
              </Flexbox>
              <div style={{ background: 'var(--lobe-color-fill-secondary, rgba(128,128,128,.2))', borderRadius: 999, height: 5, overflow: 'hidden' }}>
                <div style={{ background: quotaPercent <= 10 ? 'var(--lobe-color-error, #ef4444)' : 'var(--lobe-color-info, #3b82f6)', borderRadius: 999, height: '100%', width: `${Math.max(0, Math.min(100, quotaPercent))}%` }} />
              </div>
            </Flexbox>
          )}
          {lobehubUrl && (
            <Flexbox gap={6} horizontal>
              <Button block href={creditsUrl(lobehubUrl)} icon={Coins} size={'small'} target="_blank" variant={'primary'}>
                {t('billing.topUpBtn')}
              </Button>
              {!isTopPlan(billing.plan) && (
                <Button block href={plansUrl(lobehubUrl)} icon={Sparkles} size={'small'} target="_blank">
                  {t('billing.upgradeBtn')}
                </Button>
              )}
            </Flexbox>
          )}
        </Flexbox>
      )}

      <div role="separator" style={{ borderTop: '1px solid var(--lobe-color-border, rgba(128,128,128,.25))', margin: '4px 0' }} />
      {lobehubUrl && (
        <Row
          icon={<ExternalLink size={15} />}
          name={t('billing.usageLink')}
          onClick={() => { setOpen(false); window.open(usageUrl(lobehubUrl), '_blank', 'noopener'); }}
        />
      )}
      <Row icon={<Settings size={15} />} name={t('account.settings')} onClick={() => { setOpen(false); setSettings(true); }} />
      <Row icon={<LogOut size={15} />} name={t('account.signOut')} onClick={() => { setOpen(false); void account.signOutNow(); }} />
    </Flexbox>
  );

  return (
    <>
      <Popover content={content} onOpenChange={(next) => { setOpen(next); if (next) void account.refreshBilling(); }} open={open} placement={'topLeft'} trigger={'click'}>
        <button aria-label={name} data-testid="account-trigger" style={{ ...row, gap: 8, padding: '5px 8px' }} type="button">
          <Avatar avatar={user.image ?? undefined} shape={'circle'} size={26} title={name} />
          <span style={{ display: 'flex', flex: 1, flexDirection: 'column', lineHeight: 1.25, minWidth: 0 }}>
            <span style={{ alignItems: 'center', display: 'flex', gap: 5, minWidth: 0 }}>
              <Text ellipsis fontSize={13} weight={600}>{name}</Text>
              {planName && <Tag size={'small'} style={{ flex: 'none', fontSize: 10, lineHeight: '14px', paddingInline: 4 }}>{planName}</Tag>}
            </span>
            {subtitle && <Text ellipsis fontSize={11} type={'secondary'}>{subtitle}</Text>}
          </span>
          <ChevronsUpDown size={14} style={{ opacity: 0.6 }} />
        </button>
      </Popover>
      <SettingsModal onClose={() => setSettings(false)} open={settings} />
    </>
  );
}
