import { Button, Flexbox, Segmented, Tag, Text, TextArea } from '@lobehub/ui';
import { Download, ImagePlus, RefreshCw, ScanFace, Sparkles, Wand2, X } from 'lucide-react';
import { useState } from 'react';

import { creditsUrl, formatBalanceUsd, isInsufficientCredits, plansUrl } from '../../../lib/billing.ts';
import { CREDITS_PER_DOLLAR, formatCredits, formatUsd } from '../../../lib/imageCost.ts';
import { DEFAULT_MODEL, fetchGalleryBlob, generatedImageUrl } from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { t } from '../../i18n.ts';
import { ArtworkPickerModal } from './ArtworkPicker.tsx';
import { CreditNotice } from './CreditNotice.tsx';
import { Gate } from './Gate.tsx';
import { IdeaChips } from './IdeasPane.tsx';
import type { Workbench } from './useWorkbench.ts';


/**
 * Generating a character picture: the form on the left, the picture on the right. The one action that matters (generate) sits
 * at the foot of the form with what it costs right beside it, and the right side always shows where the picture will appear,
 * so nothing jumps when it arrives.
 */
export function GeneratePane({ onAiSplit, wb }: { onAiSplit: (url: string) => void; wb: Workbench }) {
  const [picking, setPicking] = useState(false);
  const account = useAccount();
  const { busy, creditsPerImage, description, error, errorObj, image, phase, quality, ratio, status } = wb;
  const frame = ratio.replace(':', ' / ');
  const requiredUsd = creditsPerImage !== undefined ? creditsPerImage / CREDITS_PER_DOLLAR : undefined;
  const billing = account.billing;
  const availableUsd = billing ? billing.balanceUsd + (billing.subscriptionRemainingUsd ?? 0) : null;
  const showLowBalanceHint =
    !!billing &&
    requiredUsd !== undefined &&
    !billing.rolling &&
    !(billing.freePercentLeft && billing.freePercentLeft > 0) &&
    availableUsd !== null &&
    availableUsd < requiredUsd;
  return (
    <Gate intent={{ modal: 'generate' }} wb={wb}>
      <Flexbox gap={20} horizontal style={{ alignItems: 'stretch' }}>
        <Flexbox gap={14} style={{ flex: '0 0 340px', minWidth: 0 }}>
          <Flexbox gap={6}>
            <Text weight={600}>{t('wb.prompt')}</Text>
            <IdeaChips onPick={(prompt) => wb.setDescription(prompt)} />
            <TextArea autoSize={{ maxRows: 9, minRows: 5 }} id="wb-prompt" onChange={(e) => wb.setDescription(e.target.value)} value={description} />
            <Text fontSize={12} type={'secondary'}>{t('wb.promptHint')}</Text>
          </Flexbox>
          <Flexbox data-testid="wb-reference" gap={6}>
            <Text fontSize={12} type={'secondary'}>{t('wb.reference')}</Text>
            {wb.reference ? (
              <Flexbox align={'center'} gap={8} horizontal>
                <img alt="" data-testid="wb-reference-preview" src={wb.reference.preview} style={{ borderRadius: 6, height: 64, objectFit: 'cover', width: 64 }} />
                <Segmented
                  onChange={(v) => wb.setReferenceMode(v as 'style' | 'character')}
                  options={[{ label: t('wb.reference.style'), value: 'style' }, { label: t('wb.reference.character'), value: 'character' }]}
                  size={'small'}
                  value={wb.referenceMode}
                />
                <Button icon={X} onClick={() => void wb.setReference(null)} size={'small'} title={t('wb.reference.remove')} variant={'text'} />
              </Flexbox>
            ) : (
              <Button block icon={ImagePlus} id="wb-reference-pick" onClick={() => setPicking(true)} size={'small'}>{t('wb.reference.pick')}</Button>
            )}
            {wb.reference && <Text fontSize={12} type={'secondary'}>{t(`wb.reference.${wb.referenceMode}.hint`)}</Text>}
            {wb.referenceError && <Text fontSize={12} type={'danger'}>{wb.referenceError}</Text>}
            <ArtworkPickerModal onClose={() => setPicking(false)} onPick={(c) => void fetchGalleryBlob(c.id).then((b) => wb.setReference(b))} open={picking} />
          </Flexbox>
          <Flexbox gap={10} horizontal>
            <Flexbox gap={4} style={{ flex: 1 }}>
              <Text fontSize={12} type={'secondary'}>{t('wb.ratio')}</Text>
              <Segmented block onChange={(v) => wb.setRatio(v as string)} options={['3:4', '2:3', '1:1']} size={'small'} value={ratio} />
            </Flexbox>
            <Flexbox gap={4} style={{ flex: 1 }}>
              <Text fontSize={12} type={'secondary'}>{t('wb.quality')}</Text>
              <Segmented block onChange={(v) => wb.setQuality(v as '1K' | '2K' | '4K')} options={['1K', '2K', '4K']} size={'small'} value={quality} />
            </Flexbox>
          </Flexbox>
          <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
            <Text fontSize={12} type={'secondary'}>{t('wb.model')}</Text>
            <Tag data-model={DEFAULT_MODEL.model} icon={<Sparkles size={12} />}>Nano Banana 3</Tag>
          </Flexbox>
          <Flexbox gap={6} style={{ marginTop: 'auto' }}>
            <Button block disabled={!description.trim() || busy} icon={image ? RefreshCw : Sparkles} id="wb-generate" loading={phase === 'generating'} onClick={() => void wb.run()} size={'large'} variant={'primary'}>
              {phase === 'generating' ? t('wb.generating') : image ? t('wb.regenerate') : t('wb.generate')}
            </Button>
            <Text data-testid="wb-credit" fontSize={12} style={{ textAlign: 'center' }} type={'secondary'}>{creditsPerImage === undefined ? t('wb.credit') : t('wb.creditEstimate').replace('{usd}', formatUsd(creditsPerImage)).replace('{n}', formatCredits(creditsPerImage))}</Text>
            {showLowBalanceHint && account.lobehubUrl && (
              <Flexbox align={'center'} gap={6} horizontal justify={'center'} wrap={'wrap'}>
                <Text fontSize={12} type={'warning'}>
                  {t('billing.lowBalanceWarn').replace('{balance}', formatBalanceUsd(availableUsd!))}
                </Text>
                <a href={billing.plan.toLowerCase() === 'free' ? plansUrl(account.lobehubUrl) : creditsUrl(account.lobehubUrl)} rel="noreferrer" style={{ fontSize: 12 }} target="_blank">
                  {billing.plan.toLowerCase() === 'free' ? t('billing.goPlansShort') : t('wb.topUp')}
                </a>
              </Flexbox>
            )}
          </Flexbox>
        </Flexbox>

        <Flexbox gap={10} style={{ flex: 1, minWidth: 0 }}>
          <Text fontSize={12} type={'secondary'} weight={600}>{t('wb.result')}</Text>
          <div
            data-state={phase === 'generating' ? 'generating' : image ? 'image' : phase === 'error' ? 'error' : 'empty'}
            style={{
              alignItems: 'center',
              aspectRatio: frame,
              background: 'var(--lobe-color-fill-quaternary, rgba(128,128,128,.06))',
              border: image ? '1px solid var(--lobe-color-border-secondary, rgba(128,128,128,.25))' : '1px dashed var(--lobe-color-border, rgba(128,128,128,.4))',
              borderRadius: 14,
              display: 'flex',
              justifyContent: 'center',
              maxHeight: '58vh',
              margin: '0 auto',
              overflow: 'hidden',
              width: '100%',
            }}
          >
            {phase === 'generating' ? (
              <Flexbox align={'center'} gap={10} style={{ padding: 16, textAlign: 'center' }}>
                <style>{'@keyframes l2d-pulse{0%,100%{opacity:.45}50%{opacity:1}}'}</style>
                <Wand2 size={28} style={{ animation: 'l2d-pulse 1.4s ease-in-out infinite' }} />
                <Text weight={600}>{t('wb.generating')}</Text>
                {status && <Text className="mono" fontSize={12} type={'secondary'}>{status}</Text>}
              </Flexbox>
            ) : image ? (
              <img alt="" data-testid="wb-image" src={generatedImageUrl(image.url)} style={{ height: '100%', objectFit: 'contain', width: '100%' }} />
            ) : phase === 'error' ? (
              <Flexbox align={'center'} gap={6} style={{ padding: 20, textAlign: 'center', width: '100%' }}>
                <CreditNotice error={errorObj ?? error} onRetry={() => void wb.run()} requiredUsd={requiredUsd} wb={wb} />
                {!isInsufficientCredits(errorObj ?? error) && <Text fontSize={12} type={'secondary'}>{t('wb.errorHint')}</Text>}
              </Flexbox>
            ) : (
              <Flexbox align={'center'} gap={8} style={{ padding: 20, textAlign: 'center' }}>
                <ImagePlus size={28} style={{ opacity: 0.5 }} />
                <Text fontSize={12} type={'secondary'}>{t('wb.empty')}</Text>
              </Flexbox>
            )}
          </div>
          {image && (
            <Flexbox gap={8}>
              <Button block disabled={busy} icon={Wand2} id="wb-ai-split" onClick={() => onAiSplit(image.url)} size={'large'} variant={'primary'}>
                {t('split.open')}
              </Button>
              <Flexbox gap={8} horizontal>
                <Button block disabled={busy} icon={ScanFace} id="wb-use" loading={phase === 'loading'} onClick={() => void wb.rig(image)} size={'small'}>
                  {t('wb.useThis')}
                </Button>
                <Button block href={generatedImageUrl(image.url)} icon={Download} size={'small'} target="_blank">
                  {t('wb.download')}
                </Button>
              </Flexbox>
            </Flexbox>
          )}
        </Flexbox>
      </Flexbox>
    </Gate>
  );
}
