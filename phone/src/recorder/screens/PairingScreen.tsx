import React from 'react';
import {StyleSheet, Text, TextInput, View} from 'react-native';
import {Card, Notice, PillButton, Screen} from '../components';
import {colors, spacing} from '../theme';
import type {PairOutcome} from '../types';

type Props = {
  serverUrl: string;
  code: string;
  busy: boolean;
  outcome: PairOutcome | null;
  onChangeServerUrl: (value: string) => void;
  onChangeCode: (value: string) => void;
  onTest: () => Promise<void>;
  onPair: () => Promise<void>;
  onBack: () => void;
};

export function PairingScreen({
  serverUrl,
  code,
  busy,
  outcome,
  onChangeServerUrl,
  onChangeCode,
  onTest,
  onPair,
  onBack,
}: Props) {
  return (
    <Screen
      title="配对"
      caption="电脑端首页有 6 位配对码，5 分钟内有效"
      onBack={onBack}>
      <Card>
        <Text style={styles.label}>电脑地址</Text>
        <TextInput
          testID="pairing-server-url"
          style={styles.input}
          value={serverUrl}
          onChangeText={onChangeServerUrl}
          placeholder="http://192.168.1.5:8787"
          placeholderTextColor={colors.inkMuted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />
        <Text style={styles.label}>配对码</Text>
        <TextInput
          testID="pairing-code"
          style={[styles.input, styles.codeInput]}
          value={code}
          onChangeText={onChangeCode}
          placeholder="••••••"
          placeholderTextColor={colors.inkMuted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="number-pad"
          maxLength={6}
        />
        <Text style={styles.hint}>码是一次性的，过期就在电脑端刷新一个</Text>
      </Card>

      {outcome ? (
        <Notice>
          <Text testID="pairing-message">{outcome.message}</Text>
        </Notice>
      ) : null}

      <View style={styles.actions}>
        <PillButton
          testID="pairing-test"
          label="测试连通性"
          variant="glass"
          enabled={!busy}
          onPress={() => {
            onTest();
          }}
        />
        <PillButton
          testID="pairing-pair"
          label={busy ? '配对中…' : '开始配对'}
          variant="primary"
          enabled={!busy}
          onPress={() => {
            onPair();
          }}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  label: {
    color: colors.inkMuted,
    fontSize: 12,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: 16,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: colors.inkPrimary,
    backgroundColor: colors.paper,
    fontSize: 15,
  },
  codeInput: {
    fontSize: 22,
    letterSpacing: 6,
  },
  hint: {
    color: colors.inkMuted,
    fontSize: 12,
  },
  actions: {
    gap: spacing.sm,
  },
});
