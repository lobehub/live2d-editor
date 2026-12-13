import { Button, Flexbox, Text } from '@lobehub/ui';
import { Check, LogIn } from 'lucide-react';
import type { ReactNode } from 'react';

import { signInUrl } from '../../../platform/index.ts';
import { t } from '../../i18n.ts';
import { PanelBlock } from '../PanelBlock.tsx';
import type { Workbench } from './useWorkbench.ts';

/** Shows the sign-in state, and renders its children only for a signed-in account. */
export function Gate({ children, wb }: { children: ReactNode; wb: Workbench }) {
  const { session, user } = wb;
  if (session === 'loading') return <PanelBlock padding={12}><Text type={'secondary'}>{t('wb.loading')}</Text></PanelBlock>;
  if (session === 'down') return <PanelBlock padding={12}><Text type={'danger'}>{t('wb.unreachable')}</Text></PanelBlock>;
  if (!user) {
    return (
      <PanelBlock gap={12} padding={12}>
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
        <Button block icon={LogIn} id="wb-sign-in" onClick={() => { location.href = signInUrl(location.pathname + location.search); }} variant={'primary'}>
          {t('wb.signIn')}
        </Button>
        <Text fontSize={12} type={'secondary'}>{t('wb.signInAfter')}</Text>
      </PanelBlock>
    );
  }
  return (
    <PanelBlock data-testid="workbench" gap={12} padding={12}>
      {children}
    </PanelBlock>
  );
}
