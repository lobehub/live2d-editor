import { ActionIcon, Flexbox, Popover, Text } from '@lobehub/ui';
import { ChevronDown, RotateCcw, Smile, Sparkles } from 'lucide-react';

import { EXPRESSIONS, MOTION_DURATION, type ExpressionId, type MotionId } from '../../core/controller.ts';
import { t } from '../i18n.ts';
import { useSnapshot, useStudio } from '../store.tsx';
import { styles } from '../styles.ts';
import { useBooting } from './LoadingSkeleton.tsx';
import { PanelBlock } from './PanelBlock.tsx';
import { ToggleButton } from './ToggleButton.tsx';

const QUICK_EXPRESSIONS: readonly ExpressionId[] = ['normal', 'happy', 'shy', 'wink', 'surprised'];
const ALL_EXPRESSIONS = Object.keys(EXPRESSIONS) as ExpressionId[];
const ALL_MOTIONS = Object.keys(MOTION_DURATION) as MotionId[];

/**
 * Floating stage-bottom control dock shown only in Preview mode:
 * quick expression presets, full expression & motion pickers, and one-click pose reset.
 */
export function PreviewDock() {
  const studio = useStudio();
  const s = useSnapshot();
  const booting = useBooting();

  if (s.workspaceMode !== 'preview' || booting || !s.model) return null;

  const isQuickExpr = QUICK_EXPRESSIONS.includes(s.expression);
  const activeMotion = s.playing[0] ?? null;

  const exprPopover = (
    <Flexbox gap={8} style={{ width: 244 }}>
      <Text fontSize={12} type={'secondary'} weight={600}>
        {t('expressions')}
      </Text>
      <div style={{ display: 'grid', gap: 6, gridTemplateColumns: '1fr 1fr' }}>
        {ALL_EXPRESSIONS.map((id) => (
          <ToggleButton
            data-preview-expr={id}
            key={id}
            onClick={() => studio.setExpression(id)}
            pressed={s.expression === id}
            size={'small'}
          >
            {t(`expr.${id}`)}
          </ToggleButton>
        ))}
      </div>
    </Flexbox>
  );

  const motionPopover = (
    <Flexbox gap={8} style={{ width: 268 }}>
      <Text fontSize={12} type={'secondary'} weight={600}>
        {t('motions')}
      </Text>
      <div style={{ display: 'grid', gap: 6, gridTemplateColumns: '1fr 1fr 1fr' }}>
        {ALL_MOTIONS.map((id) => (
          <ToggleButton
            data-preview-motion={id}
            key={id}
            onClick={() => studio.triggerMotion(id)}
            pressed={s.playing.includes(id)}
            size={'small'}
          >
            {t(`motion.${id}`)}
          </ToggleButton>
        ))}
      </div>
    </Flexbox>
  );

  return (
    <div className={styles.previewDock} data-testid="preview-dock">
      <PanelBlock align={'center'} className={styles.previewDockCard} gap={6} horizontal padding={'6px 8px'}>
        <Flexbox align={'center'} className={styles.previewQuickExprs} gap={4} horizontal>
          {QUICK_EXPRESSIONS.map((id) => (
            <ToggleButton
              data-preview-quick-expr={id}
              key={id}
              onClick={() => studio.setExpression(id)}
              pressed={s.expression === id}
              shape={'round'}
              size={'small'}
            >
              {t(`expr.${id}`)}
            </ToggleButton>
          ))}
        </Flexbox>

        <Popover content={exprPopover} placement={'top'} trigger={'click'}>
          <span style={{ display: 'inline-flex' }}>
            <ToggleButton
              className={styles.previewMoreExprBtn}
              data-testid="preview-expr-menu"
              icon={Smile}
              pressed={!isQuickExpr}
              shape={'round'}
              size={'small'}
            >
              <span className={styles.previewDesktopLabel}>
                {isQuickExpr ? t('preview.moreExpr') : t(`expr.${s.expression}`)}
              </span>
              <span className={styles.previewMobileLabel}>{t(`expr.${s.expression}`)}</span>
              <ChevronDown size={13} style={{ marginInlineStart: 2, opacity: 0.7 }} />
            </ToggleButton>
          </span>
        </Popover>

        <span aria-hidden className={styles.previewDivider} />

        <Popover content={motionPopover} placement={'top'} trigger={'click'}>
          <span style={{ display: 'inline-flex' }}>
            <ToggleButton
              data-testid="preview-motion-menu"
              icon={Sparkles}
              pressed={s.playing.length > 0}
              shape={'round'}
              size={'small'}
            >
              {activeMotion ? t(`motion.${activeMotion}`) : t('motions')}
              <ChevronDown size={13} style={{ marginInlineStart: 2, opacity: 0.7 }} />
            </ToggleButton>
          </span>
        </Popover>

        <ActionIcon
          aria-label={t('preview.resetPose')}
          data-testid="preview-reset-pose"
          icon={RotateCcw}
          onClick={studio.resetParams}
          size={'small'}
          title={t('preview.resetPose')}
        />
      </PanelBlock>
    </div>
  );
}
