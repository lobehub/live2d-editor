import { Button, Checkbox, Flexbox, Input, Modal, Segmented, Text, TextArea } from '@lobehub/ui';
import { PackageOpen, Store } from 'lucide-react';
import { useEffect, useState } from 'react';

import {
  computeStoreCharge,
  formatUsdCents,
  isValidStorePriceCents,
  nextVersion,
  normalizeStoreSlug,
  parseUsdToCents,
  STORE_CREDIT_MAX,
  STORE_DESCRIPTION_MAX,
  STORE_NAME_MAX,
  STORE_PRICE_PRESETS_CENTS,
  STORE_SLUG_RE,
  VERSION_RE,
} from '../../../core/storeVersion.ts';
import { hasStore, listMyStore, publishToStore, StorePublishError, type StoreSubmission } from '../../../platform/index.ts';
import { t } from '../../i18n.ts';
import { slugId, usePack } from '../../packDraft.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { PanelBlock } from '../PanelBlock.tsx';

/** the name and id the pack is exported under (set in the 角色 tab; the model's name and an id made from it until then) */
export const packIdentity = (p: { id: string; profile: { name: string } }, modelName: string): { id: string; name: string } => {
  const name = p.profile.name.trim() || modelName;
  return { id: p.id || slugId(name), name };
};

interface PublishPackMeta {
  description: string;
  id: string;
  license: string;
  name: string;
  version: string;
}

/** Submits the pack to the LobePet store (only shown when the platform supports it). */
function StorePublish({
  author,
  build,
  description,
  disabled,
  id,
  name,
}: {
  author: string;
  build: (extra: PublishPackMeta) => Promise<Uint8Array | null>;
  description: string;
  disabled: boolean;
  id: string;
  name: string;
}) {
  const [open, setOpen] = useState(false);
  const [mine, setMine] = useState<StoreSubmission | undefined>();
  const [slug, setSlug] = useState(() => normalizeStoreSlug(id) || slugId(name));
  const [version, setVersion] = useState('1.0.0');
  const [about, setAbout] = useState(description.slice(0, STORE_DESCRIPTION_MAX));
  const [license, setLicense] = useState('');
  const [changelog, setChangelog] = useState('');
  const [pricingMode, setPricingMode] = useState<'free' | 'paid'>('free');
  const [priceInput, setPriceInput] = useState('4.99');
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState<{ errors: string[]; ok: boolean; text?: string } | null>(null);
  const refresh = (targetSlug = slug) => listMyStore().then((all) => {
    const one = all.find((x) => x.id === targetSlug);
    setMine(one);
    setVersion(nextVersion(one));
    if (one && typeof one.priceCents === 'number') {
      if (one.priceCents > 0) {
        setPricingMode('paid');
        setPriceInput((one.priceCents / 100).toFixed(2));
      } else {
        setPricingMode('free');
      }
    }
  }).catch(() => undefined);
  useEffect(() => {
    if (!open) {
      setAbout(description.slice(0, STORE_DESCRIPTION_MAX));
      setSlug(normalizeStoreSlug(id) || slugId(name));
    }
  }, [description, id, name, open]);
  useEffect(() => { if (open) void refresh(slug); }, [open, slug]);
  const badVersion = !VERSION_RE.test(version);
  const badSlug = !STORE_SLUG_RE.test(slug);
  const parsedCents = pricingMode === 'free' ? 0 : parseUsdToCents(priceInput);
  const badPrice = pricingMode === 'paid' && (parsedCents === null || parsedCents === 0 || !isValidStorePriceCents(parsedCents));
  const priceCents = pricingMode === 'free' ? 0 : (parsedCents ?? 0);
  const charge = !badPrice && priceCents > 0 ? computeStoreCharge(priceCents) : null;
  const statusLabel = (phase: string) =>
    phase === 'uploading' ? t('pack.publish.uploading') : phase === 'checking' ? t('pack.publish.checking') : phase;
  const submit = async () => {
    setResult(null);
    try {
      setBusy(t('pack.publish.building'));
      const cleanName = name.trim().slice(0, STORE_NAME_MAX) || slug;
      const cleanDesc = about.trim().slice(0, STORE_DESCRIPTION_MAX);
      const cleanLicense = license.trim().slice(0, 200);
      const cleanAuthor = author.trim().slice(0, STORE_CREDIT_MAX);
      const z = await build({ description: cleanDesc, id: slug, license: cleanLicense, name: cleanName, version });
      if (!z) return;
      const out = await publishToStore(
        {
          author: cleanAuthor,
          changelog,
          description: cleanDesc,
          id: slug,
          license: cleanLicense,
          name: cleanName,
          priceCents,
          version,
          zip: new Blob([z as BlobPart], { type: 'application/zip' }),
        },
        { onStatus: (x) => setBusy(statusLabel(x)) },
      );
      setResult(out.version ? { errors: [], ok: true } : { errors: out.errors, ok: false });
      void refresh(slug);
    } catch (e) {
      const code = e instanceof StorePublishError ? e.code : 'unavailable';
      const detail = e instanceof StorePublishError && (code === 'invalid' || code === 'forbidden') && e.message ? e.message : t(`pack.publish.${code}`);
      setResult({ errors: [], ok: false, text: detail });
    } finally {
      setBusy('');
    }
  };
  return (
    <>
      <Button block data-testid="publish-pack" disabled={disabled} icon={Store} onClick={() => { setResult(null); setOpen(true); }} size={'small'}>{t('pack.publish')}</Button>
      <Modal footer={null} onCancel={() => setOpen(false)} open={open} title={t('pack.publish.title')} width={500}>
        <Flexbox gap={10}>
          <Text fontSize={12} type={'secondary'}>{t('pack.publishHint')}</Text>
          <Flexbox gap={4}>
            <Text fontSize={12} weight={600}>{t('pack.publish.slug')}</Text>
            <Input data-testid="publish-slug" maxLength={40} onChange={(e) => setSlug(e.target.value.trim().toLowerCase())} value={slug} />
            {badSlug && <Text fontSize={12} type={'danger'}>{t('pack.publish.slugBad')}</Text>}
          </Flexbox>
          <Flexbox gap={4}>
            <Text fontSize={12} weight={600}>{t('pack.publish.version')}</Text>
            <Input data-testid="publish-version" onChange={(e) => setVersion(e.target.value.trim())} value={version} />
            {badVersion && <Text fontSize={12} type={'danger'}>{t('pack.publish.versionBad')}</Text>}
          </Flexbox>
          <Flexbox gap={6}>
            <Text fontSize={12} weight={600}>{t('pack.publish.pricing')}</Text>
            <Segmented
              block
              onChange={(v) => setPricingMode(v as 'free' | 'paid')}
              options={[
                { label: t('pack.publish.pricing.free'), value: 'free' },
                { label: t('pack.publish.pricing.paid'), value: 'paid' },
              ]}
              value={pricingMode}
            />
            {pricingMode === 'paid' && (
              <Flexbox gap={6}>
                <Flexbox gap={6} horizontal wrap={'wrap'}>
                  {STORE_PRICE_PRESETS_CENTS.map((preset) => {
                    const label = (preset / 100).toFixed(2);
                    const active = parsedCents === preset;
                    return (
                      <Button
                        key={preset}
                        onClick={() => setPriceInput(label)}
                        size={'small'}
                        type={active ? 'primary' : 'default'}
                      >
                        {`$${label}`}
                      </Button>
                    );
                  })}
                </Flexbox>
                <Input
                  data-testid="publish-price"
                  onChange={(e) => setPriceInput(e.target.value)}
                  placeholder="1.99 - 500.00"
                  prefix="$"
                  value={priceInput}
                />
                {badPrice ? (
                  <Text fontSize={12} type={'danger'}>{t('pack.publish.priceBad')}</Text>
                ) : charge ? (
                  <Text fontSize={12} type={'secondary'}>
                    {t('pack.publish.priceBreakdown')
                      .replace('{fee}', formatUsdCents(charge.feeCents))
                      .replace('{net}', formatUsdCents(charge.creditedCents))}
                  </Text>
                ) : null}
              </Flexbox>
            )}
          </Flexbox>
          <Flexbox gap={4}>
            <Text fontSize={12} weight={600}>{t('pack.publish.description')}</Text>
            <TextArea autoSize={{ maxRows: 4, minRows: 2 }} maxLength={STORE_DESCRIPTION_MAX} onChange={(e) => setAbout(e.target.value)} value={about} />
          </Flexbox>
          <Flexbox gap={4}>
            <Text fontSize={12} weight={600}>{t('pack.publish.license')}</Text>
            <Input data-testid="publish-license" maxLength={200} onChange={(e) => setLicense(e.target.value)} placeholder={t('pack.publish.licenseHint')} value={license} />
          </Flexbox>
          <Flexbox gap={4}>
            <Text fontSize={12} weight={600}>{t('pack.publish.changelog')}</Text>
            <TextArea autoSize={{ maxRows: 4, minRows: 2 }} maxLength={2000} onChange={(e) => setChangelog(e.target.value)} value={changelog} />
          </Flexbox>
          {result?.ok && <Text data-testid="publish-ok" fontSize={12}>{t('pack.publish.accepted')}</Text>}
          {result && !result.ok && (
            <Flexbox data-testid="publish-error" gap={2}>
              <Text fontSize={12} type={'danger'}>{result.text ?? t('pack.publish.refused')}</Text>
              {result.errors.map((x) => <Text fontSize={12} key={x} type={'secondary'}>{x}</Text>)}
            </Flexbox>
          )}
          {!!mine?.versions.length && (
            <Flexbox gap={2}>
              <Text fontSize={12} weight={600}>{t('pack.publish.mine')}</Text>
              {mine.versions.map((v) => <Text fontSize={12} key={v.version} type={'secondary'}>{`${v.version} · ${t(`pack.publish.state.${v.reviewStatus}`)}${v.reviewNotes ? ` · ${v.reviewNotes}` : ''}`}</Text>)}
            </Flexbox>
          )}
          <Flexbox gap={8} horizontal justify={'flex-end'}>
            <Button onClick={() => setOpen(false)}>{t('pack.publish.cancel')}</Button>
            <Button
              data-testid="publish-submit"
              disabled={badSlug || badVersion || badPrice || !license.trim() || !!busy || !about.trim()}
              loading={!!busy}
              onClick={() => void submit()}
              type={'primary'}
            >
              {busy || t('pack.publish.submit')}
            </Button>
          </Flexbox>
        </Flexbox>
      </Modal>
    </>
  );
}

/** the button that downloads the LobePet character pack */
export function PackExport({ embedded = false }: { embedded?: boolean } = {}) {
  const studio = useStudio();
  const s = useSnapshot();
  const p = usePack(studio.pack);
  const m = s.model;
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const looks = s.looks;
  const picked = looks.map((l) => l.id).filter((id) => !off.has(id));
  const who = packIdentity(p, studio.characterName());
  const disabled = !m || (looks.length > 1 && picked.length === 0);
  const author = p.profile.author.trim();
  const lookIds = looks.length > 1 ? picked : undefined;
  const body = (
    <>
      <Text fontSize={12} type={'secondary'}>{t('pack.exportHint')}</Text>
      {looks.length > 1 && (
        <Flexbox gap={4}>
          <Text fontSize={12} type={'secondary'}>{t('pack.looksHint')}</Text>
          {looks.map((l) => (
            <Checkbox checked={!off.has(l.id)} data-testid="export-look" key={l.id} onChange={(on) => setOff((o) => { const n = new Set(o); if (on) n.delete(l.id); else n.add(l.id); return n; })}>{l.name}</Checkbox>
          ))}
        </Flexbox>
      )}
      {hasStore() && (
        <StorePublish
          author={author}
          build={(extra) => studio.buildPackZip({ ...who, ...(author ? { author } : {}), ...extra }, lookIds)}
          description={p.profile.description}
          disabled={disabled}
          id={who.id}
          name={who.name}
        />
      )}
      <Button block data-testid="export-pack" disabled={disabled} icon={PackageOpen} onClick={() => void studio.exportPack({ ...who, ...(author ? { author } : {}) }, lookIds)} size={'small'} variant={'primary'}>{t('pack.export')}</Button>
    </>
  );
  if (embedded) return body;
  return (
    <PanelBlock gap={8} padding={12}>
      <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.exportTitle')}</Text>
      {body}
    </PanelBlock>
  );
}
