import { Modal, Text } from '@lobehub/ui';

import { t } from '../../i18n.ts';
import { NewWorkPane } from './NewWorkPane.tsx';
import type { Workbench } from './useWorkbench.ts';

export type CreateTarget = 'character' | 'look';

/**
 * Where creating begins: the same ways for a new character (replaces what is on the stage) and for a new look of the character on the stage
 * (the result is added to her; her persona, lines and touch settings stay).
 */
export function CreateModal({ onClose, open, target, wb }: { onClose: () => void; open: boolean; target: CreateTarget; wb: Workbench }) {
  return (
    <Modal destroyOnHidden footer={null} onCancel={onClose} open={open} title={t(target === 'look' ? 'create.look' : 'create.character')} width={460}>
      <div data-testid="create-dialog" data-target={target}>
        <Text fontSize={12} style={{ display: 'block', marginBottom: 10 }} type={'secondary'}>{t(target === 'look' ? 'create.lookHint' : 'create.characterHint')}</Text>
        <NewWorkPane onPick={onClose} target={target} wb={wb} />
      </div>
    </Modal>
  );
}
