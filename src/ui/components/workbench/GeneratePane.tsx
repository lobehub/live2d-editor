import { Button, Flexbox, Input, Segmented, Select, Slider, Switch, Tag, Text, TextArea } from '@lobehub/ui';
import { ChevronDown, ChevronUp, Dices, Download, ImagePlus, RefreshCw, ScanFace, Sparkles, Wand2, X } from 'lucide-react';
import { useMemo, useState } from 'react';

import { creditsUrl, formatBalanceUsd, isInsufficientCredits, plansUrl } from '../../../lib/billing.ts';
import { CREDITS_PER_DOLLAR, describeImageModelPrice, formatCredits, formatUsd } from '../../../lib/imageCost.ts';
import {
  estimatePreviewAspectRatio,
  formatParamChoice,
  humanizeParamKey,
  imageModelKey,
  LOBEHUB_IMAGE_PROVIDER,
  referenceCapability,
  type VisibleImageParam,
  visibleImageParams,
} from '../../../lib/imageModels.ts';
import { fetchGalleryBlob, generatedImageUrl, type ImageModelOption } from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { t } from '../../i18n.ts';
import { ArtworkPickerModal } from './ArtworkPicker.tsx';
import { CreditNotice } from './CreditNotice.tsx';
import { Gate } from './Gate.tsx';
import { IdeaChips } from './IdeasPane.tsx';
import type { Workbench } from './useWorkbench.ts';

const shouldUseSegmented = (labels: string[], compact = false): boolean => {
  const maxCount = compact ? 3 : 4;
  const maxTotalChars = compact ? 10 : 20;
  const maxSingleChars = compact ? 4 : 8;
  if (labels.length === 0 || labels.length > maxCount) return false;
  const total = labels.reduce((sum, s) => sum + s.length, 0);
  return total <= maxTotalChars && labels.every((s) => s.length <= maxSingleChars);
};

function ParamField({
  compact = false,
  onChange,
  param,
  value,
}: {
  compact?: boolean;
  onChange: (value: unknown) => void;
  param: VisibleImageParam;
  value: unknown;
}) {
  const label = param.labelKey ? t(param.labelKey) : humanizeParamKey(param.key);
  const { constraint, control, key, unit } = param;
  const autoLabel = t('wb.param.auto');

  if (control === 'chips' && constraint.enum?.length) {
    const rawValues = constraint.enum;
    const options = rawValues.map((v) => ({
      label: formatParamChoice(key, v, autoLabel),
      value: String(v),
    }));
    const current = String(value ?? constraint.default ?? rawValues[0]);
    const pick = (str: string) => {
      const matched = rawValues.find((v) => String(v) === str);
      onChange(matched !== undefined ? matched : str);
    };
    if (shouldUseSegmented(options.map((o) => o.label), compact)) {
      return (
        <Flexbox data-gen-param={key} gap={4} style={{ flex: 1, minWidth: 0 }}>
          <Text fontSize={12} type={'secondary'}>{label}</Text>
          <Segmented
            block
            onChange={(v) => pick(String(v))}
            options={options}
            size={'small'}
            value={current}
          />
        </Flexbox>
      );
    }
    return (
      <Flexbox data-gen-param={key} gap={4} style={{ flex: 1, minWidth: 0 }}>
        <Text fontSize={12} type={'secondary'}>{label}</Text>
        <Select
          onChange={(v) => { if (typeof v === 'string') pick(v); }}
          options={options}
          size={'small'}
          style={{ width: '100%' }}
          value={current}
        />
      </Flexbox>
    );
  }

  if (control === 'slider' && typeof constraint.min === 'number' && typeof constraint.max === 'number') {
    const num = typeof value === 'number' ? value : typeof constraint.default === 'number' ? constraint.default : constraint.min;
    const step = typeof constraint.step === 'number' && constraint.step > 0 ? constraint.step : (constraint.max - constraint.min <= 20 ? 0.5 : 1);
    return (
      <Flexbox data-gen-param={key} gap={2} style={{ flex: 1, minWidth: 0 }}>
        <Flexbox align={'center'} horizontal justify={'space-between'}>
          <Text fontSize={12} type={'secondary'}>{label}</Text>
          <Text className="mono" fontSize={12} type={'secondary'}>{`${num}${unit ?? ''}`}</Text>
        </Flexbox>
        <Slider
          max={constraint.max}
          min={constraint.min}
          onChange={(v) => { if (typeof v === 'number') onChange(v); }}
          step={step}
          value={num}
        />
      </Flexbox>
    );
  }

  if (control === 'toggle') {
    return (
      <Flexbox align={'center'} data-gen-param={key} gap={8} horizontal justify={'space-between'}>
        <Text fontSize={12} type={'secondary'}>{label}</Text>
        <Switch
          checked={Boolean(value ?? constraint.default ?? false)}
          onChange={(checked) => onChange(checked)}
          size={'small'}
        />
      </Flexbox>
    );
  }

  if (control === 'seed') {
    return (
      <Flexbox data-gen-param={key} gap={4}>
        <Text fontSize={12} type={'secondary'}>{label}</Text>
        <Flexbox align={'center'} gap={6} horizontal>
          <Input
            onChange={(e) => {
              const raw = e.target.value.trim();
              if (!raw) onChange(undefined);
              else {
                const parsed = Number(raw);
                if (Number.isFinite(parsed)) onChange(Math.trunc(parsed));
              }
            }}
            placeholder={t('wb.param.seedPlaceholder')}
            size={'small'}
            style={{ flex: 1 }}
            type="number"
            value={value === undefined || value === null ? '' : String(value)}
          />
          <Button
            icon={Dices}
            onClick={() => onChange(Math.floor(Math.random() * 2_147_483_647))}
            size={'small'}
            title={t('wb.param.seedRandom')}
          />
        </Flexbox>
      </Flexbox>
    );
  }

  if (control === 'number') {
    return (
      <Flexbox data-gen-param={key} gap={4}>
        <Text fontSize={12} type={'secondary'}>{label}</Text>
        <Input
          max={constraint.max}
          min={constraint.min}
          onChange={(e) => {
            const raw = e.target.value.trim();
            if (!raw) onChange(undefined);
            else {
              const parsed = Number(raw);
              if (Number.isFinite(parsed)) onChange(parsed);
            }
          }}
          size={'small'}
          step={constraint.step}
          type="number"
          value={value === undefined || value === null ? '' : String(value)}
        />
      </Flexbox>
    );
  }

  return (
    <Flexbox data-gen-param={key} gap={4}>
      <Text fontSize={12} type={'secondary'}>{label}</Text>
      <Input
        maxLength={constraint.maxLength}
        onChange={(e) => onChange(e.target.value)}
        size={'small'}
        value={typeof value === 'string' ? value : ''}
      />
    </Flexbox>
  );
}

function ModelOptionRow({ model }: { model: ImageModelOption }) {
  const price = describeImageModelPrice(model.pricing);
  const supportsRef = referenceCapability(model.parameters) !== null;
  return (
    <Flexbox align={'center'} gap={6} horizontal justify={'space-between'} style={{ minWidth: 0, width: '100%' }}>
      <Flexbox align={'center'} gap={6} horizontal style={{ minWidth: 0, overflow: 'hidden' }}>
        <Text ellipsis fontSize={12} weight={500}>{model.displayName}</Text>
        {supportsRef && (
          <Tag size={'small'} style={{ flex: 'none', fontSize: 10, lineHeight: '16px', margin: 0, paddingInline: 4 }}>
            {t('wb.model.i2i')}
          </Tag>
        )}
      </Flexbox>
      {price && (
        <Text className="mono" fontSize={11} style={{ flex: 'none' }} type={'secondary'}>
          {price}
        </Text>
      )}
    </Flexbox>
  );
}

/**
 * Generating a character picture: the form on the left, the picture on the right. Supports all enabled
 * LobeHub image models with schema-driven parameters and adaptive reference-image support.
 */
export function GeneratePane({ onAiSplit, wb }: { onAiSplit: (url: string) => void; wb: Workbench }) {
  const [picking, setPicking] = useState(false);
  const [showMoreParams, setShowMoreParams] = useState(false);
  const account = useAccount();
  const {
    busy,
    creditsPerImage,
    description,
    error,
    errorObj,
    image,
    modelKey,
    modelParams,
    models,
    modelsLoading,
    phase,
    referenceCap,
    selectedModel,
    status,
  } = wb;

  const allParams = useMemo(() => visibleImageParams(selectedModel.parameters), [selectedModel.parameters]);
  const primaryParams = useMemo(() => allParams.filter((p) => !p.advanced), [allParams]);
  const advancedParams = useMemo(() => allParams.filter((p) => p.advanced), [allParams]);

  const modelByKey = useMemo(() => new Map(models.map((m) => [imageModelKey(m), m])), [models]);
  const selectOptions = useMemo(() => {
    const hasCustomProviders = models.some((m) => m.providerId !== LOBEHUB_IMAGE_PROVIDER);
    const toOpt = (m: ImageModelOption) => ({
      label: m.displayName,
      title: `${m.displayName} ${m.id} ${m.providerName ?? m.providerId}`,
      value: imageModelKey(m),
    });
    if (!hasCustomProviders) return models.map(toOpt);

    const groups = new Map<string, { label: string; options: ReturnType<typeof toOpt>[] }>();
    for (const m of models) {
      const gid = m.providerId;
      const g = groups.get(gid) ?? { label: m.providerName || m.providerId, options: [] };
      g.options.push(toOpt(m));
      groups.set(gid, g);
    }
    return [...groups.values()];
  }, [models]);

  const frame = estimatePreviewAspectRatio(modelParams);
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
  const missingRequiredRef = Boolean(referenceCap?.required && !wb.reference);
  const selectedPriceSummary = describeImageModelPrice(wb.activePricing);

  // Pack short primary controls cleanly in pairs when adjacent items are compact chip/select controls
  const canPairPrimary = primaryParams.length === 2 && primaryParams.every((p) => p.control === 'chips');

  return (
    <Gate intent={{ modal: 'generate' }} wb={wb}>
      <Flexbox gap={20} horizontal style={{ alignItems: 'stretch' }}>
        <Flexbox gap={12} style={{ flex: '0 0 340px', minWidth: 0 }}>
          <Flexbox data-testid="wb-model-picker" gap={4}>
            <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
              <Text fontSize={12} type={'secondary'}>{t('wb.model')}</Text>
              {selectedPriceSummary && (
                <Text className="mono" fontSize={11} type={'secondary'}>{selectedPriceSummary}</Text>
              )}
            </Flexbox>
            <Select
              data-model={selectedModel.id}
              filterOption={(input, option) => {
                const q = input.trim().toLowerCase();
                if (!q) return true;
                const hay = (option.title || String(option.label ?? '') || String(option.value ?? '')).toLowerCase();
                return hay.includes(q);
              }}
              id="wb-model"
              loading={modelsLoading}
              onChange={(v) => { if (typeof v === 'string') wb.setModel(v); }}
              optionRender={(option) => {
                const m = modelByKey.get(String(option.value));
                return m ? <ModelOptionRow model={m} /> : option.label;
              }}
              options={selectOptions}
              popupMatchSelectWidth={340}
              showSearch={models.length > 5}
              size={'small'}
              style={{ width: '100%' }}
              value={modelKey}
            />
          </Flexbox>

          <Flexbox gap={6}>
            <Text weight={600}>{t('wb.prompt')}</Text>
            <IdeaChips onPick={(prompt) => wb.setDescription(prompt)} />
            <TextArea autoSize={{ maxRows: 8, minRows: 4 }} id="wb-prompt" onChange={(e) => wb.setDescription(e.target.value)} value={description} />
            <Text fontSize={12} type={'secondary'}>{t('wb.promptHint')}</Text>
          </Flexbox>

          {referenceCap && (
            <Flexbox data-testid="wb-reference" gap={6}>
              <Text fontSize={12} type={'secondary'}>
                {referenceCap.required ? t('wb.reference.required') : t('wb.reference')}
              </Text>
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
          )}

          {primaryParams.length > 0 && (
            canPairPrimary ? (
              <Flexbox data-testid="wb-params" gap={10} horizontal>
                {primaryParams.map((p) => (
                  <ParamField
                    compact
                    key={p.key}
                    onChange={(v) => wb.setModelParam(p.key, v)}
                    param={p}
                    value={modelParams[p.key]}
                  />
                ))}
              </Flexbox>
            ) : (
              <Flexbox data-testid="wb-params" gap={8}>
                {primaryParams.map((p) => (
                  <ParamField
                    key={p.key}
                    onChange={(v) => wb.setModelParam(p.key, v)}
                    param={p}
                    value={modelParams[p.key]}
                  />
                ))}
              </Flexbox>
            )
          )}

          {advancedParams.length > 0 && (
            <Flexbox data-testid="wb-advanced-params" gap={8}>
              <Button
                icon={showMoreParams ? ChevronUp : ChevronDown}
                onClick={() => setShowMoreParams((v) => !v)}
                size={'small'}
                style={{ alignSelf: 'flex-start', paddingInline: 4 }}
                variant={'text'}
              >
                {t('wb.param.more').replace('{n}', String(advancedParams.length))}
              </Button>
              {showMoreParams && (
                <Flexbox gap={8} style={{ paddingLeft: 2 }}>
                  {advancedParams.map((p) => (
                    <ParamField
                      key={p.key}
                      onChange={(v) => wb.setModelParam(p.key, v)}
                      param={p}
                      value={modelParams[p.key]}
                    />
                  ))}
                </Flexbox>
              )}
            </Flexbox>
          )}

          <Flexbox gap={6} style={{ marginTop: 'auto' }}>
            <Button block disabled={!description.trim() || busy || missingRequiredRef} icon={image ? RefreshCw : Sparkles} id="wb-generate" loading={phase === 'generating'} onClick={() => void wb.run()} size={'large'} variant={'primary'}>
              {phase === 'generating' ? t('wb.generating') : image ? t('wb.regenerate') : t('wb.generate')}
            </Button>
            {missingRequiredRef && (
              <Text fontSize={12} style={{ textAlign: 'center' }} type={'warning'}>
                {t('wb.reference.needOne')}
              </Text>
            )}
            <Text data-testid="wb-credit" fontSize={12} style={{ textAlign: 'center' }} type={'secondary'}>
              {creditsPerImage === undefined
                ? t('wb.credit')
                : t('wb.creditEstimate').replace('{usd}', formatUsd(creditsPerImage)).replace('{n}', formatCredits(creditsPerImage))}
            </Text>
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
