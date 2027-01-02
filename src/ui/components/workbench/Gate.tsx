import { Button, cssVar, Flexbox, Text } from '@lobehub/ui';
import { Check, LogIn, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';

import { saveSignInIntent, type SignInIntent } from '../../../lib/signInIntent.ts';
import { signInUrl } from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { t } from '../../i18n.ts';
import { PanelBlock } from '../PanelBlock.tsx';
import type { Workbench } from './useWorkbench.ts';

/** Compact inline sign-in prompt for secondary AI features (assistant, voice TTS, touch line writer). */
export function InlineSignInBar({ intent, messageKey = 'wb.signInInline' }: { intent?: Omit<SignInIntent, 'savedAt'>; messageKey?: string }) {
  const account = useAccount();
  if (account.session === 'loading' || account.user) return null;
  if (account.session === 'down') {
    return (
      <Flexbox align={'center'} data-testid="inline-signin-down" gap={8} horizontal justify={'space-between'}>
        <Text fontSize={12} type={'danger'}>{t('wb.unreachable')}</Text>
        <Button icon={RefreshCw} onClick={() => void account.refreshSession()} size={'small'}>{t('account.retry')}</Button>
      </Flexbox>
    );
  }
  return (
    <Flexbox
      align={'center'}
      data-testid="inline-signin"
      gap={8}
      horizontal
      justify={'space-between'}
      style={{
        background: cssVar.colorFillQuaternary,
        borderRadius: 8,
        padding: '8px 12px',
      }}
    >
      <Text fontSize={12} type={'secondary'}>{t(messageKey)}</Text>
      <Button
        icon={LogIn}
        onClick={() => {
          saveSignInIntent(intent ?? {});
          location.href = signInUrl(location.pathname + location.search);
        }}
        size={'small'}
        variant={'primary'}
      >
        {t('wb.signIn')}
      </Button>
    </Flexbox>
  );
}

/** Shows the sign-in state, and renders its children only for a signed-in account. */
export function Gate({ children, flush = false, intent, loadingFallback, wb }: { children: ReactNode; flush?: boolean; intent?: Omit<SignInIntent, 'savedAt'>; loadingFallback?: ReactNode; wb?: Workbench }) {
  const account = useAccount();
  const session = wb?.session ?? account.session;
  const user = wb?.user ?? account.user;

  if (session === 'loading') {
    const fallback = loadingFallback ?? <PanelBlock padding={12}><Text type={'secondary'}>{t('wb.loading')}</Text></PanelBlock>;
    return flush ? (
      <Flexbox align={'center'} flex={1} justify={'center'} style={{ minHeight: 0, padding: 24 }}>{fallback}</Flexbox>
    ) : fallback;
  }
  if (session === 'down') {
    const downCard = (
      <PanelBlock gap={8} padding={16} style={flush ? { maxWidth: 400, width: '100%' } : undefined}>
        <Text type={'danger'}>{t('wb.unreachable')}</Text>
        <Button icon={RefreshCw} onClick={() => void account.refreshSession()} size={'small'}>{t('account.retry')}</Button>
      </PanelBlock>
    );
    return flush ? (
      <Flexbox align={'center'} flex={1} justify={'center'} style={{ minHeight: 0, padding: 24 }}>{downCard}</Flexbox>
    ) : downCard;
  }
  if (!user) {
    const goSignIn = () => {
      saveSignInIntent({
        ...(wb ? { modelKey: wb.modelKey, prompt: wb.description, quality: wb.quality, ratio: wb.ratio } : {}),
        ...intent,
      });
      location.href = signInUrl(location.pathname + location.search);
    };
    const signInCard = (
      <PanelBlock gap={12} padding={20} style={flush ? { maxWidth: 420, width: '100%' } : undefined}>
        <Text weight={600}>{t('wb.signInTitle')}</Text>
        <Text fontSize={12} type={'secondary'}>{t('wb.signInBody')}</Text>
        <Flexbox gap={6}>
          {['wb.signInPoint1', 'wb.signInPoint2', 'wb.signInPoint3'].map((k) => (
            <Flexbox align={'flex-start'} gap={6} horizontal key={k}>
              <Check size={14} style={{ flex: 'none', marginTop: 2 }} />
              <Text fontSize={12}>{t(k)}</Text>
            </Flexbox>
          ))}
        </Flexbox>
        <Button block icon={LogIn} id="wb-sign-in" onClick={goSignIn} variant={'primary'}>
          {t('wb.signIn')}
        </Button>
        <Text fontSize={12} type={'secondary'}>{t('wb.signInAfter')}</Text>
      </PanelBlock>
    );
    return flush ? (
      <Flexbox align={'center'} flex={1} justify={'center'} style={{ minHeight: 0, padding: 24 }}>{signInCard}</Flexbox>
    ) : signInCard;
  }
  if (flush) {
    return (
      <div
        data-testid="workbench"
        style={{ display: 'flex', flex: 1, flexDirection: 'column', minHeight: 0, width: '100%' }}
      >
        {children}
      </div>
    );
  }
  return (
    <PanelBlock data-testid="workbench" gap={12} padding={12}>
      {children}
    </PanelBlock>
  );
}
