import { Flexbox, Modal, Segmented, Text } from '@lobehub/ui';

import type { Lang } from '../i18n.ts';
import { t } from '../i18n.ts';
import { useSnapshot, useStudio } from '../store.tsx';

const LANGS: { label: string; value: Lang }[] = [
  { label: '中文', value: 'zh' },
  { label: 'English', value: 'en' },
  { label: '日本語', value: 'ja' },
];

/** The studio's own settings: the interface language (the theme has its own button in the top bar). */
export function SettingsModal({ onClose, open }: { onClose: () => void; open: boolean }) {
  const studio = useStudio();
  const s = useSnapshot();
  return (
    <Modal footer={null} onCancel={onClose} open={open} title={t('settings.title')} width={400}>
      <Flexbox data-testid="settings" gap={16}>
        <Flexbox gap={6}>
          <Text fontSize={12} type={'secondary'}>{t('settings.language')}</Text>
          <Segmented block id="lang" onChange={(v) => studio.setLanguage(v as Lang)} options={LANGS} value={s.lang} />
        </Flexbox>
      </Flexbox>
    </Modal>
  );
}
