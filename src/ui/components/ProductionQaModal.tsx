import { Button, Flexbox, Modal, Segmented, Switch, Tag, Text } from '@lobehub/ui';
import { CheckCircle2, Layers, Paintbrush, ShieldCheck, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';

import { evaluateProductionQA, type ProductionGrade, type ProductionQAScores } from '../../core/productionQA.ts';
import { partLabel, t } from '../i18n.ts';
import { useSnapshot, useStudio } from '../store.tsx';
import { styles } from '../styles.ts';
import { PanelBlock } from './PanelBlock.tsx';

const GRADE_COLOR: Record<ProductionGrade, 'success' | 'processing' | 'warning' | 'error'> = {
  A: 'processing',
  B: 'warning',
  C: 'error',
  S: 'success',
};

const DIM_KEYS: readonly (keyof ProductionQAScores)[] = [
  'edgePurity',
  'seamSafety',
  'facialReadiness',
  'structure',
  'fidelity',
];

function scoreBarColor(score: number): string {
  if (score >= 88) return 'var(--lobe-color-success, #52c41a)';
  if (score >= 70) return 'var(--lobe-color-warning, #faad14)';
  return 'var(--lobe-color-error, #ff4d4f)';
}

export function ProductionQaModal({
  onClose,
  onTouchUpPart,
  open,
}: {
  onClose: () => void;
  onTouchUpPart?: (partId: string) => void;
  open: boolean;
}) {
  const studio = useStudio();
  const s = useSnapshot();
  const [folderScheme, setFolderScheme] = useState<'cubism' | 'group' | 'none'>('cubism');
  const [naming, setNaming] = useState<'cubism' | 'label' | 'id'>('cubism');
  const [includeReferenceGuide, setIncludeReferenceGuide] = useState(true);
  const [hideDynamicVariants, setHideDynamicVariants] = useState(true);
  const [decontaminateOnExport, setDecontaminateOnExport] = useState(true);

  const report = useMemo(() => {
    if (!open || !s.model) return null;
    return evaluateProductionQA(s.model.parts, s.model.layout, s.model.canvas);
  }, [open, s.model, s.modelId]);

  return (
    <Modal
      destroyOnHidden
      footer={null}
      onCancel={onClose}
      open={open}
      title={t('prodQa.title')}
      width={'min(640px, 94vw)'}
    >
      {report && s.model && (
        <Flexbox data-testid="production-qa-modal" gap={12}>
          <PanelBlock gap={8} padding={12}>
            <Flexbox align={'center'} gap={10} horizontal justify={'space-between'} wrap={'wrap'}>
              <Flexbox align={'center'} gap={8} horizontal>
                <Tag color={GRADE_COLOR[report.grade]} data-testid="prod-qa-grade" style={{ fontSize: 14, fontWeight: 700, paddingInline: 10 }}>
                  {report.grade}
                </Tag>
                <Text weight={600}>
                  {t('prodQa.score').replace('{score}', String(report.overall))}
                </Text>
              </Flexbox>
              <Button
                data-testid="prod-qa-decontaminate"
                icon={Sparkles}
                onClick={() => { studio.decontaminateEdges(); }}
                size={'small'}
                variant={report.edgeHaloRatio >= 0.03 ? 'primary' : 'outline'}
              >
                {t('prodQa.decontamBtn')}
              </Button>
            </Flexbox>
            <Text className={styles.mono} fontSize={12} type={'secondary'}>
              {t('prodQa.meta')
                .replace('{layers}', String(report.layerCount))
                .replace('{variants}', String(report.dynamicVariantCount))
                .replace('{halo}', `${(report.edgeHaloRatio * 100).toFixed(2)}%`)}
            </Text>
            <Flexbox gap={6} style={{ marginTop: 4 }}>
              {DIM_KEYS.map((key) => {
                const val = report.scores[key];
                return (
                  <Flexbox gap={2} key={key}>
                    <Flexbox align={'center'} horizontal justify={'space-between'}>
                      <Text fontSize={12}>{t(`prodQa.dim.${key}`)}</Text>
                      <Text className={styles.mono} fontSize={12} type={'secondary'}>{val}</Text>
                    </Flexbox>
                    <div style={{ background: 'var(--lobe-color-fill-tertiary, rgba(128,128,128,.18))', borderRadius: 4, height: 6, overflow: 'hidden', width: '100%' }}>
                      <div style={{ background: scoreBarColor(val), borderRadius: 4, height: '100%', transition: 'width 0.25s ease', width: `${val}%` }} />
                    </div>
                  </Flexbox>
                );
              })}
            </Flexbox>
          </PanelBlock>

          <PanelBlock gap={8} padding={12}>
            {report.issues.length === 0 ? (
              <Flexbox align={'center'} gap={8} horizontal>
                <CheckCircle2 color="var(--lobe-color-success, #52c41a)" size={16} />
                <Text fontSize={13}>{t('prodQa.allClear')}</Text>
              </Flexbox>
            ) : (
              <>
                <Text fontSize={12} type={'secondary'} weight={600}>
                  {t('prodQa.issuesTitle').replace('{n}', String(report.issues.length))}
                </Text>
                <Flexbox gap={8} style={{ maxHeight: 180, overflowY: 'auto' }}>
                  {report.issues.map((issue, idx) => {
                    const desc = t(`prodQa.issue.${issue.code}`).replace('{m}', issue.metric !== undefined ? String(issue.metric) : '');
                    const targetPart = issue.partIds.find((id) => s.model!.parts.some((p) => p.id === id));
                    return (
                      <Flexbox align={'flex-start'} gap={8} horizontal justify={'space-between'} key={`${issue.code}-${idx}`}>
                        <Flexbox flex={1} gap={4} style={{ minWidth: 0 }}>
                          <Flexbox align={'center'} gap={6} horizontal wrap={'wrap'}>
                            <Tag color={issue.severity === 'error' ? 'error' : issue.severity === 'warn' ? 'warning' : 'default'} size={'small'}>
                              {issue.severity.toUpperCase()}
                            </Tag>
                            <Text fontSize={12}>{desc}</Text>
                          </Flexbox>
                          {issue.partIds.length > 0 && (
                            <Flexbox gap={4} horizontal wrap={'wrap'}>
                              {issue.partIds.slice(0, 6).map((pid) => (
                                <Tag className={styles.mono} key={pid} size={'small'}>{partLabel(pid)}</Tag>
                              ))}
                            </Flexbox>
                          )}
                        </Flexbox>
                        {issue.fixAction === 'decontaminate' && (
                          <Button icon={Sparkles} onClick={() => { studio.decontaminateEdges(); }} size={'small'} variant={'outline'}>
                            {t('prodQa.decontamBtn')}
                          </Button>
                        )}
                        {issue.fixAction === 'paint' && targetPart && onTouchUpPart && (
                          <Button
                            icon={Paintbrush}
                            onClick={() => {
                              onClose();
                              onTouchUpPart(targetPart);
                            }}
                            size={'small'}
                            variant={'outline'}
                          >
                            {t('prodQa.paintLayer')}
                          </Button>
                        )}
                      </Flexbox>
                    );
                  })}
                </Flexbox>
              </>
            )}
          </PanelBlock>

          <PanelBlock gap={10} padding={12}>
            <Flexbox align={'center'} gap={6} horizontal>
              <ShieldCheck size={15} />
              <Text weight={600}>{t('prodQa.psdSection')}</Text>
            </Flexbox>
            <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
              <Text fontSize={12} type={'secondary'}>{t('prodQa.folderLabel')}</Text>
              <Segmented
                onChange={(v) => setFolderScheme(v as 'cubism' | 'group' | 'none')}
                options={[
                  { label: t('prodQa.folder.cubism'), value: 'cubism' },
                  { label: t('prodQa.folder.group'), value: 'group' },
                  { label: t('prodQa.folder.none'), value: 'none' },
                ]}
                size={'small'}
                value={folderScheme}
              />
            </Flexbox>
            <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
              <Text fontSize={12} type={'secondary'}>{t('prodQa.namingLabel')}</Text>
              <Segmented
                onChange={(v) => setNaming(v as 'cubism' | 'label' | 'id')}
                options={[
                  { label: t('prodQa.naming.cubism'), value: 'cubism' },
                  { label: t('prodQa.naming.label'), value: 'label' },
                  { label: t('prodQa.naming.id'), value: 'id' },
                ]}
                size={'small'}
                value={naming}
              />
            </Flexbox>
            <Flexbox align={'center'} horizontal justify={'space-between'}>
              <Text fontSize={12}>{t('prodQa.optRefGuide')}</Text>
              <Switch checked={includeReferenceGuide} onChange={setIncludeReferenceGuide} size={'small'} />
            </Flexbox>
            <Flexbox align={'center'} horizontal justify={'space-between'}>
              <Text fontSize={12}>{t('prodQa.optHideVariants')}</Text>
              <Switch checked={hideDynamicVariants} onChange={setHideDynamicVariants} size={'small'} />
            </Flexbox>
            <Flexbox align={'center'} horizontal justify={'space-between'}>
              <Text fontSize={12}>{t('prodQa.optDecontam')}</Text>
              <Switch checked={decontaminateOnExport} onChange={setDecontaminateOnExport} size={'small'} />
            </Flexbox>
            <Button
              block
              data-testid="prod-qa-export-psd"
              icon={Layers}
              onClick={() => {
                studio.exportPsd({
                  decontaminate: decontaminateOnExport,
                  folderScheme,
                  hideDynamicVariants,
                  includeReferenceGuide,
                  naming,
                });
              }}
              variant={'primary'}
            >
              {t('prodQa.exportBtn')}
            </Button>
          </PanelBlock>
        </Flexbox>
      )}
    </Modal>
  );
}
