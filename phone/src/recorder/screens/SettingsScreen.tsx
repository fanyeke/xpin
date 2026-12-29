import React, {useState} from 'react';
import {StyleSheet, Text, TextInput, View} from 'react-native';
import {Card, Notice, PillButton, Screen} from '../components';
import {colors, spacing} from '../theme';
import type {RecorderSettings} from '../types';

type Props = {
  settings: RecorderSettings | null;
  serverUrl: string;
  token: string;
  onChangeServerUrl: (value: string) => void;
  onChangeToken: (value: string) => void;
  onSave: () => Promise<void>;
  onBack: () => void;
};

export function SettingsScreen({
  settings,
  serverUrl,
  token,
  onChangeServerUrl,
  onChangeToken,
  onSave,
  onBack,
}: Props) {
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async () => {
    setError(null);
    setSaved(false);
    try {
      await onSave();
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Screen title="设置" caption="手机端手动填写电脑地址与配对 token" onBack={onBack}>
      <Card>
        <Text style={styles.label}>服务器地址</Text>
        <TextInput
          testID="settings-server-url"
          style={styles.input}
          value={serverUrl}
          onChangeText={onChangeServerUrl}
          placeholder="http://10.0.2.2:8790"
          placeholderTextColor={colors.inkMuted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />
        <Text style={styles.label}>Token</Text>
        <TextInput
          testID="settings-token"
          style={styles.input}
          value={token}
          onChangeText={onChangeToken}
          placeholder="配对 token"
          placeholderTextColor={colors.inkMuted}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
        />
        <View style={styles.deviceRow}>
          <Text style={styles.label}>设备 ID</Text>
          <Text testID="settings-device-id" style={styles.deviceId}>
            {settings?.deviceId || '—'}
          </Text>
        </View>
      </Card>
      {saved ? <Notice>已保存</Notice> : null}
      {error ? <Notice>保存失败：{error}</Notice> : null}
      <PillButton
        testID="settings-save"
        label="保存"
        variant="primary"
        onPress={() => {
          handleSave();
        }}
      />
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
  deviceRow: {
    gap: 2,
  },
  deviceId: {
    color: colors.inkPrimary,
    fontSize: 13,
  },
});
