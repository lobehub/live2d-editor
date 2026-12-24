import { Button, Flexbox, Modal, Text } from '@lobehub/ui';
import { Download, Save } from 'lucide-react';

import { useAccount } from '../account.tsx';
import { t } from '../i18n.ts';
import { useSnapshot, useStudio } from '../store.tsx';

/** Asked before a new picture or model replaces one that has unsaved changes. */
export function UnsavedPrompt() {
  const studio = useStudio();
  const account = useAccount();
  const { confirmLoad, saving } = useSnapshot();
  const canSave = !!account.user;
  return (
    <Modal footer={null} onCancel={() => void studio.resolveLoad('cancel')} open={confirmLoad} title={t('unsaved.title')} width={440}>
      <Flexbox data-testid="unsaved-prompt" gap={16}>
        <Text type={'secondary'}>{t('unsaved.body')}</Text>
        <Flexbox gap={8}>
          {canSave && (
            <Button block icon={Save} id="unsaved-save" loading={!!saving} onClick={() => void studio.resolveLoad('save')} variant={'primary'}>
              {t('unsaved.save')}
            </Button>
          )}
          <Button block icon={Download} id="unsaved-export" onClick={() => void studio.resolveLoad('export')} variant={canSave ? 'outline' : 'primary'}>
            {t('unsaved.export')}
          </Button>
          <Button block danger id="unsaved-discard" onClick={() => void studio.resolveLoad('discard')}>
            {t('unsaved.discard')}
          </Button>
          <Button block id="unsaved-cancel" onClick={() => void studio.resolveLoad('cancel')} variant={'text'}>
            {t('unsaved.cancel')}
          </Button>
        </Flexbox>
      </Flexbox>
    </Modal>
  );
}
