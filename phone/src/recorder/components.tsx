import React from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {colors, fonts, radii, spacing} from './theme';

type PillButtonProps = {
  testID: string;
  label: string;
  onPress?: () => void;
  enabled?: boolean;
  variant?: 'primary' | 'glass';
  style?: StyleProp<ViewStyle>;
};

export function PillButton({
  testID,
  label,
  onPress,
  enabled = true,
  variant = 'glass',
  style,
}: PillButtonProps) {
  const primary = variant === 'primary';
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{disabled: !enabled}}
      disabled={!enabled}
      onPress={enabled ? onPress : undefined}
      style={[
        styles.pill,
        primary ? styles.pillPrimary : styles.pillGlass,
        !enabled && styles.pillDisabled,
        style,
      ]}>
      <Text style={[styles.pillText, primary ? styles.pillTextPrimary : styles.pillTextGlass]}>
        {label}
      </Text>
    </Pressable>
  );
}

type ScreenProps = {
  title: string;
  caption?: string;
  onBack?: () => void;
  children: React.ReactNode;
};

export function Screen({title, caption, onBack, children}: ScreenProps) {
  return (
    <View style={styles.root}>
      <View style={styles.cover}>
        <View style={styles.glow} />
        <Text style={styles.coverTitle}>xpin</Text>
        <Text style={styles.coverCaption}>生活上下文记录</Text>
      </View>
      <View style={styles.sheet}>
        {onBack ? (
          <PillButton
            testID="nav-back"
            label="返回"
            onPress={onBack}
            style={styles.backButton}
          />
        ) : null}
        <Text style={styles.sheetTitle}>{title}</Text>
        {caption ? <Text style={styles.sheetCaption}>{caption}</Text> : null}
        <ScrollView contentContainerStyle={styles.sheetContent}>{children}</ScrollView>
      </View>
    </View>
  );
}

export function Notice({children}: {children: React.ReactNode}) {
  return (
    <View style={styles.notice}>
      <Text style={styles.noticeText}>{children}</Text>
    </View>
  );
}

export function Card({children}: {children: React.ReactNode}) {
  return <View style={styles.card}>{children}</View>;
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.inkPrimary,
  },
  cover: {
    paddingTop: 56,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.lg,
  },
  glow: {
    position: 'absolute',
    top: -80,
    left: -60,
    width: 260,
    height: 200,
    borderRadius: 130,
    backgroundColor: colors.accentSecondary,
    opacity: 0.18,
  },
  coverTitle: {
    color: colors.onCover,
    fontFamily: fonts.serif,
    fontSize: 32,
    fontWeight: '600',
    letterSpacing: 2,
  },
  coverCaption: {
    color: colors.onCover,
    opacity: 0.7,
    fontSize: 13,
    marginTop: spacing.xs,
  },
  sheet: {
    flex: 1,
    backgroundColor: colors.paper,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
  },
  backButton: {
    alignSelf: 'flex-start',
    height: 36,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.sm,
  },
  sheetTitle: {
    color: colors.inkPrimary,
    fontFamily: fonts.serif,
    fontSize: 24,
    fontWeight: '600',
  },
  sheetCaption: {
    color: colors.inkMuted,
    fontSize: 13,
    marginTop: spacing.xs,
  },
  sheetContent: {
    paddingBottom: spacing.lg * 2,
    paddingTop: spacing.md,
    gap: spacing.md,
  },
  pill: {
    minHeight: 52,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillPrimary: {
    backgroundColor: colors.accentPrimary,
  },
  pillGlass: {
    backgroundColor: colors.paperSunken,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  pillDisabled: {
    opacity: 0.4,
  },
  pillText: {
    fontSize: 15,
    fontWeight: '600',
  },
  pillTextPrimary: {
    color: colors.onCover,
  },
  pillTextGlass: {
    color: colors.inkPrimary,
  },
  notice: {
    backgroundColor: colors.paperSunken,
    borderRadius: radii.tag,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  noticeText: {
    color: colors.inkMuted,
    fontSize: 13,
    lineHeight: 20,
  },
  card: {
    backgroundColor: colors.paperRaised,
    borderRadius: radii.card,
    padding: spacing.md,
    gap: spacing.sm,
  },
});
