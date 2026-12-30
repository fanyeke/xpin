import React, {useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {Notice, PillButton, Screen} from '../../recorder/components';
import {Chip} from '../../ui/Chip';
import {GlassButton} from '../../ui/GlassButton';
import {Mono, Sans, Serif} from '../../ui/text';
import {useTheme} from '../../ui/theme';
import {radii, shared, spacing} from '../../ui/tokens';
import type {DeviceProfile} from '../../recorder/types';
import {BOOT_PROMPT_TEXT, BOOT_PROMPT_TITLE} from '../copy';
import {brands, guideFor, stepActionLabel, stepDegradedNote} from '../guide';
import type {BrandGuide, GuideStep} from '../guide';

type Props = {
  device: DeviceProfile | null;
  /** The guide on screen: the detected brand, or the one picked in the preview selector. */
  brand: BrandGuide | null;
  /** The brand picked in the preview selector; null while the detected one is shown. */
  previewBrandId: string | null;
  doneSteps: string[];
  onSelectBrand: (brandId: string) => void;
  onToggleStep: (stepId: string, done: boolean) => void;
  onOpenStep: (stepId: string) => void;
  /** Cover art of the current pack; `null` falls back to the bundled 星夜列车 cover. */
  coverUri?: string | null;
  onBack: () => void;
};

function deviceLine(device: DeviceProfile | null): string {
  if (!device) {
    return '机型未知';
  }
  const name = [device.manufacturer, device.model].filter(Boolean).join(' ');
  return name || '机型未知';
}

/** One step row (design/index.html #p6): check disc, serif step name, path, glass 去设置. */
function StepRow({
  step,
  index,
  done,
  first,
  onToggle,
  onOpen,
}: {
  step: GuideStep;
  index: number;
  done: boolean;
  first: boolean;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const tokens = useTheme();
  const degraded = stepDegradedNote(step);
  return (
    <View
      testID={`guide-step-${step.id}`}
      style={[styles.step, !first && {borderTopWidth: 1, borderTopColor: tokens.line}]}>
      <View style={styles.stepRow}>
        <View
          style={[
            styles.disc,
            {
              borderColor: done ? shared.successInk : tokens.line,
              backgroundColor: done ? shared.successInk : 'transparent',
            },
          ]}>
          <Mono size={10} color={done ? tokens.card : tokens.muted}>
            {done ? '✓' : String(index + 1)}
          </Mono>
        </View>
        <View style={styles.stepText}>
          <Serif role="heading" size={16} color={tokens.ink}>
            {step.title}
          </Serif>
          <Sans role="label" color={tokens.muted}>
            {step.path}
          </Sans>
        </View>
      </View>
      {step.notes ? (
        <Sans role="caption" color={tokens.muted}>
          {step.notes}
        </Sans>
      ) : null}
      <View style={styles.stepActions}>
        <GlassButton
          testID={`guide-open-${step.id}`}
          label={stepActionLabel(step)}
          height={38}
          compact
          onPress={onOpen}
        />
        <GlassButton
          testID={`guide-toggle-${step.id}`}
          label={done ? '已做 ✓' : '标记已做'}
          height={38}
          compact
          variant={done ? 'primary' : 'glass'}
          onPress={onToggle}
        />
      </View>
      {degraded ? (
        <Sans role="label" color={tokens.accent}>
          {degraded}
        </Sans>
      ) : null}
    </View>
  );
}

function GuideBody({
  brand,
  detectedName,
  previewing,
  device,
  doneSteps,
  onToggleStep,
  onOpenStep,
}: {
  brand: BrandGuide;
  /** The brand this phone was recognised as; null when recognition failed. */
  detectedName: string | null;
  previewing: boolean;
  device: DeviceProfile | null;
  doneSteps: string[];
  onToggleStep: (stepId: string, done: boolean) => void;
  onOpenStep: (stepId: string) => void;
}) {
  const tokens = useTheme();
  const done = new Set(doneSteps);
  const allDone = brand.steps.every(step => done.has(step.id));
  return (
    <>
      <View style={[styles.group, {backgroundColor: tokens.paper2, borderRadius: radii.card}]}>
        <Mono testID="guide-device" size={12} color={tokens.ink}>
          {deviceLine(device)}
        </Mono>
        <Sans testID="guide-detected" role="caption" color={tokens.ink}>
          {`当前识别：${detectedName ?? '未识别'}`}
        </Sans>
        <Mono size={11} color={tokens.muted}>
          {`${brand.displayNames.join(' / ')} · ${brand.osNames.join(' / ')}`}
        </Mono>
      </View>
      {detectedName === null ? (
        <Notice>
          <Sans testID="guide-fallback-note" role="caption" color={tokens.muted}>
            {`没认出这台机型，先按 ${brand.displayNames[0]} 的步骤走`}
          </Sans>
        </Notice>
      ) : null}
      {previewing && detectedName !== null ? (
        <Notice>
          <Sans testID="guide-preview-note" role="caption" color={tokens.muted}>
            {`正在预览 ${brand.displayNames[0]} 的步骤，本机识别为 ${detectedName}`}
          </Sans>
        </Notice>
      ) : null}
      <View style={[styles.group, {backgroundColor: tokens.paper2, borderRadius: radii.card}]}>
        {brand.steps.map((step, index) => (
          <StepRow
            key={step.id}
            step={step}
            index={index}
            done={done.has(step.id)}
            first={index === 0}
            onToggle={() => {
              onToggleStep(step.id, !done.has(step.id));
            }}
            onOpen={() => {
              onOpenStep(step.id);
            }}
          />
        ))}
      </View>
      {allDone ? (
        <View testID="guide-done-all">
          <View style={[styles.doneCard, {backgroundColor: tokens.card, borderRadius: radii.card}]}>
            <Serif role="heading" color={tokens.accent}>
              让它一直在
            </Serif>
            <Sans role="caption" color={tokens.muted}>
              这几步都做完了，锁屏和清理任务时系统就不容易把 xpin 停掉。
            </Sans>
          </View>
        </View>
      ) : null}
      <Notice>
        <Sans role="caption" color={tokens.muted}>
          {`${BOOT_PROMPT_TITLE}：${BOOT_PROMPT_TEXT}`}
        </Sans>
      </Notice>
    </>
  );
}

/**
 * Keep-alive guide (design/index.html #p6): the paper sheet carries the brand chips and the step
 * rows, each step a serif name with its path and a glass 去设置 button.
 */
export function GuideScreen({
  device,
  brand,
  previewBrandId,
  doneSteps,
  onSelectBrand,
  onToggleStep,
  onOpenStep,
  coverUri = null,
  onBack,
}: Props) {
  const tokens = useTheme();
  // `guideFor` always answers with a fallback, so recognition is judged by the id it was asked for.
  const detected = guideFor(device?.brandId ?? '');
  const recognised = detected !== null && detected.id === (device?.brandId ?? '');
  const detectedName = recognised ? detected.displayNames[0] : null;
  // 识别不到品牌时选择器默认展开，用户自己挑一个机型；识别到了就先收起，点一下再展开。
  const [expanded, setExpanded] = useState(!recognised);
  const catalog = brands();
  return (
    <Screen title="保活" caption="按机型一步步打开系统开关" coverUri={coverUri} onBack={onBack}>
      {brand ? (
        <>
          <PillButton
            testID="guide-preview-brands"
            label={expanded ? '收起机型预览' : '预览其他机型'}
            variant="glass"
            onPress={() => {
              setExpanded(open => !open);
            }}
          />
          {expanded ? (
            <View style={styles.brandPicker}>
              {catalog.map(entry => (
                <Chip
                  key={entry.id}
                  testID={`guide-brand-${entry.id}`}
                  label={entry.displayNames[0]}
                  selected={entry.id === brand.id}
                  onPress={() => {
                    onSelectBrand(entry.id);
                  }}
                />
              ))}
            </View>
          ) : null}
          <GuideBody
            brand={brand}
            detectedName={detectedName}
            previewing={previewBrandId !== null}
            device={device}
            doneSteps={doneSteps}
            onToggleStep={onToggleStep}
            onOpenStep={onOpenStep}
          />
        </>
      ) : (
        <Notice>
          <Sans testID="guide-unavailable" role="caption" color={tokens.muted}>
            引导数据读不出来，先按系统设置里的自启动、电池和后台锁定手动配置。
          </Sans>
        </Notice>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  group: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  brandPicker: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  step: {
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  disc: {
    width: 22,
    height: 22,
    borderRadius: radii.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: {
    flex: 1,
    gap: 2,
  },
  stepActions: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingLeft: 22 + spacing.sm,
  },
  doneCard: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    gap: spacing.xs,
  },
});
