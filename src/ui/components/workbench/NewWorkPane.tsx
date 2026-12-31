import { Flexbox, Text } from '@lobehub/ui';
import { Bot, Images, Upload, Wand2 } from 'lucide-react';
import type { ComponentType, ReactNode } from 'react';

import { configuredAgentSplitUrl } from '../../../config.ts';
import { t } from '../../i18n.ts';
import { PanelBlock } from '../PanelBlock.tsx';
import { Gate } from './Gate.tsx';
import type { Workbench } from './useWorkbench.ts';

const fire = (name: string, detail?: string) => () => window.dispatchEvent(new CustomEvent(name, { detail }));

/** One way of starting a work: the whole card is the click target. */
function StartCard({ disabled, hint, icon: Icon, id, onClick, title }: { disabled?: boolean; hint: ReactNode; icon: ComponentType<{ size?: number }>; id: string; onClick: () => void; title: string }) {
  const go = () => { if (!disabled) onClick(); };
  return (
    <PanelBlock
      aria-disabled={disabled || undefined}
      clickable={!disabled}
      data-testid={`new-card-${id}`}
      gap={6}
      onClick={go}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }}
      padding={12}
      role={'button'}
      style={disabled ? { cursor: 'not-allowed', opacity: 0.5 } : { cursor: 'pointer' }}
      tabIndex={disabled ? -1 : 0}
    >
      <Flexbox align={'center'} gap={8} horizontal>
        <Icon size={14} />
        <Text weight={600}>{title}</Text>
      </Flexbox>
      <Text fontSize={12} type={'secondary'}>{hint}</Text>
    </PanelBlock>
  );
}

/** The ways of creating: each is a card. Importing a layered file needs no account, so it sits outside the sign-in gate. `onPick` runs first (it closes the dialog); `target` rides on the event so the receiver knows what the result is for. */
export function NewWorkPane({ onPick, target = 'character', wb }: { onPick?: () => void; target?: string; wb: Workbench }) {
  const go = (name: string) => () => { onPick?.(); fire(name, target)(); };
  const agentSplitUrl = configuredAgentSplitUrl();
  const cards = (
    <>
      <StartCard hint={t('sw.aiBody')} icon={Wand2} id="generate" onClick={go('studio:newwork')} title={t('sw.aiTitle')} />
      <StartCard hint={t('sw.byUploadHint')} icon={Upload} id="upload" onClick={go('studio:upload')} title={t('sw.byUpload')} />
      <StartCard hint={t('sp.emptyBody')} icon={Images} id="gallery" onClick={go('studio:gallery')} title={t('sp.pickArtwork')} />
      {agentSplitUrl && (
        <StartCard hint={t('sw.agentSplitHint')} icon={Bot} id="agent-split" onClick={go('studio:agent-split')} title={t('sw.agentSplit')} />
      )}
    </>
  );
  return (
    <Flexbox data-testid="new-work-pane" gap={8}>
      {/* a usable account gets the cards directly; otherwise the gate explains why they are not there */}
      {wb.user ? cards : <Gate intent={{ modal: 'create' }} wb={wb}>{cards}</Gate>}
      <StartCard hint={t('sw.byLayeredHint')} icon={Images} id="layered" onClick={go('studio:layered')} title={t('importLayered')} />
    </Flexbox>
  );
}
