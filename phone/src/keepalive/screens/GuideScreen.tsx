import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {Card, Notice, PillButton, Screen} from '../../recorder/components';
import {colors, fonts, spacing} from '../../recorder/theme';
import type {DeviceProfile} from '../../recorder/types';
import {BOOT_PROMPT_TEXT, BOOT_PROMPT_TITLE} from '../copy';
import {guideFor, stepActionLabel, stepDegradedNote} from '../guide';
import type {BrandGuide, GuideStep} from '../guide';

type Props = {
  device: DeviceProfile | null;
  doneSteps: string[];
  onToggleStep: (stepId: string, done: boolean) => void;
  onOpenStep: (stepId: string) => void;
  onBack: () => void;
};

function deviceLine(device: DeviceProfile | null): string {
  if (!device) {
    return '机型未知';
  }
  const name = [device.manufacturer, device.model].filter(Boolean).join(' ');
  return name || '机型未知';
}

function StepCard({
  step,
  done,
  onToggle,
  onOpen,
}: {
  step: GuideStep;
  done: boolean;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const degraded = stepDegradedNote(step);
  return (
    <View testID={`guide-step-${step.id}`}>
      <Card>
        <View style={styles.headerRow}>
          <Text style={styles.stepTitle}>{step.title}</Text>
          <PillButton
            testID={`guide-toggle-${step.id}`}
            label={done ? '已做 ✓' : '标记已做'}
            variant={done ? 'primary' : 'glass'}
            onPress={onToggle}
            style={styles.toggle}
          />
        </View>
        <Text style={styles.path}>{step.path}</Text>
        {step.notes ? <Text style={styles.notes}>{step.notes}</Text> : null}
        <PillButton testID={`guide-open-${step.id}`} label={stepActionLabel(step)} onPress={onOpen} />
        {degraded ? (
          <Notice>
            <Text>{degraded}</Text>
          </Notice>
        ) : null}
      </Card>
    </View>
  );
}

function GuideBody({
  brand,
  device,
  doneSteps,
  onToggleStep,
  onOpenStep,
}: {
  brand: BrandGuide;
  device: DeviceProfile | null;
  doneSteps: string[];
  onToggleStep: (stepId: string, done: boolean) => void;
  onOpenStep: (stepId: string) => void;
}) {
  const done = new Set(doneSteps);
  const allDone = brand.steps.every(step => done.has(step.id));
  const unrecognised = !device?.brandId || device.brandId !== brand.id;
  return (
    <>
      <Card>
        <Text testID="guide-device" style={styles.device}>
          {deviceLine(device)}
        </Text>
        <Text style={styles.osNames}>
          {`${brand.displayNames.join(' / ')} · ${brand.osNames.join(' / ')}`}
        </Text>
      </Card>
      {unrecognised ? (
        <Notice>
          <Text testID="guide-fallback-note">
            {`没认出这台机型，先按 ${brand.displayNames[0]} 的步骤走`}
          </Text>
        </Notice>
      ) : null}
      {brand.steps.map(step => (
        <StepCard
          key={step.id}
          step={step}
          done={done.has(step.id)}
          onToggle={() => onToggleStep(step.id, !done.has(step.id))}
          onOpen={() => onOpenStep(step.id)}
        />
      ))}
      {allDone ? (
        <View testID="guide-done-all">
          <Card>
            <Text style={styles.doneTitle}>让它一直在</Text>
            <Text style={styles.doneText}>
              这几步都做完了，锁屏和清理任务时系统就不容易把 xpin 停掉。
            </Text>
          </Card>
        </View>
      ) : null}
      <Notice>
        <Text>{`${BOOT_PROMPT_TITLE}：${BOOT_PROMPT_TEXT}`}</Text>
      </Notice>
    </>
  );
}

export function GuideScreen({device, doneSteps, onToggleStep, onOpenStep, onBack}: Props) {
  const brand = guideFor(device?.brandId ?? '');
  return (
    <Screen title="保活" caption="按机型一步步打开系统开关" onBack={onBack}>
      {brand ? (
        <GuideBody
          brand={brand}
          device={device}
          doneSteps={doneSteps}
          onToggleStep={onToggleStep}
          onOpenStep={onOpenStep}
        />
      ) : (
        <Notice>
          <Text testID="guide-unavailable">
            引导数据读不出来，先按系统设置里的自启动、电池和后台锁定手动配置。
          </Text>
        </Notice>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  stepTitle: {
    color: colors.inkPrimary,
    fontSize: 16,
    fontWeight: '600',
    flex: 1,
  },
  toggle: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
  },
  path: {
    color: colors.inkPrimary,
    fontSize: 13,
    lineHeight: 20,
  },
  notes: {
    color: colors.inkMuted,
    fontSize: 12,
    lineHeight: 18,
  },
  device: {
    color: colors.inkPrimary,
    fontFamily: fonts.mono,
    fontSize: 14,
  },
  osNames: {
    color: colors.inkMuted,
    fontSize: 12,
  },
  doneTitle: {
    color: colors.accentPrimary,
    fontFamily: fonts.serif,
    fontSize: 20,
    fontWeight: '600',
  },
  doneText: {
    color: colors.inkMuted,
    fontSize: 13,
    lineHeight: 20,
  },
});
