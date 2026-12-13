import { Button, Flexbox, Text } from '@lobehub/ui';
import { Coins, RefreshCw } from 'lucide-react';

import { creditsUrl, isInsufficientCredits } from '../../../lib/billing.ts';
import { t } from '../../i18n.ts';
import type { Workbench } from './useWorkbench.ts';

/** The place to put a failed generation's message: when the account is out of credits it says so and offers LobeHub's top-up page. */
export function CreditNotice({ error, onRetry, wb }: { error: string; onRetry?: () => void; wb: Workbench }) {
  const out = isInsufficientCredits(error);
  const url = wb.session && typeof wb.session === 'object' ? wb.session.lobehubUrl : '';
  const slug = wb.space.status === 'ready' ? wb.space.workspace?.slug ?? null : null;
  if (!out) return <Text data-testid="wb-error" type={'danger'}>{error}</Text>;
  return (
    <Flexbox align={'center'} data-testid="wb-no-credits" gap={8}>
      <Coins size={22} />
      <Text weight={600}>{t('wb.noCredits')}</Text>
      <Text fontSize={12} type={'secondary'}>{t('wb.noCreditsBody')}</Text>
      <Flexbox gap={8} horizontal>
        {url && <Button href={creditsUrl(url, slug)} icon={Coins} size={'small'} target="_blank" variant={'primary'}>{t('wb.topUp')}</Button>}
        {onRetry && <Button icon={RefreshCw} onClick={onRetry} size={'small'}>{t('wb.retryAfterTopUp')}</Button>}
      </Flexbox>
    </Flexbox>
  );
}
