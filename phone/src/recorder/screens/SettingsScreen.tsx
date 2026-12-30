import React, {useState} from 'react';
import {Pressable, StyleSheet, Switch, Text, TextInput, View} from 'react-native';
import {Card, Notice, PillButton, Screen} from '../components';
import {colors, fonts, radii, spacing} from '../theme';
import type {ThemeManifest} from '../../inbox/themeVars';
import type {RecorderSettings} from '../types';

type Props = {
  settings: RecorderSettings | null;
  serverUrl: string;
  token: string;
  onChangeServerUrl: (value: string) => void;
  onChangeToken: (value: string) => void;
  onSave: () => Promise<void>;
  onUnpair: () => Promise<void>;
  onToggleVad: (enabled: boolean) => Promise<void>;
  onOpenPairing: () => void;
  /** Theme packs from `{server}/themes/themes.json`; empty until the computer answers. */
  themes: ThemeManifest[];
  themeId: string;
  onSelectTheme: (themeId: string) => void;
  onBack: () => void;
};

export function SettingsScreen({
  settings,
  serverUrl,
  token,
  onChangeServerUrl,
  onChangeToken,
  onSave,
  onUnpair,
  onToggleVad,
  onOpenPairing,
  themes,
  themeId,
  onSelectTheme,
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

  const vadEnabled = settings?.vadEnabled !== false;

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
        <View style={styles.switchRow}>
          <Text style={styles.label}>VAD 门控（安静时不录）</Text>
          <Switch
            testID="settings-vad"
            value={vadEnabled}
            onValueChange={value => {
              onToggleVad(value);
            }}
          />
        </View>
        <Text style={styles.hint}>
          {`已上传的 WAV 在电脑确认后保留 ${settings?.cleanupAfterHours ?? 24} 小时`}
        </Text>
      </Card>
      <Card>
        <Text style={styles.label}>主题</Text>
        {themes.length === 0 ? (
          <Text testID="settings-themes-empty" style={styles.hint}>
            连上电脑后可以选主题包
          </Text>
        ) : (
          <View style={styles.themeRow}>
            {themes.map(theme => {
              const on = theme.id === themeId;
              return (
                <Pressable
                  key={theme.id}
                  testID={`theme-${theme.id}`}
                  accessibilityRole="button"
                  accessibilityState={{selected: on}}
                  onPress={() => {
                    onSelectTheme(theme.id);
                  }}
                  style={[styles.themePill, on && styles.themePillOn]}>
                  <Text style={[styles.themeName, on && styles.themeNameOn]}>{theme.name}</Text>
                </Pressable>
              );
            })}
          </View>
        )}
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
      <PillButton
        testID="settings-pair"
        label={settings?.paired ? '重新配对' : '配对'}
        variant="glass"
        onPress={onOpenPairing}
      />
      <PillButton
        testID="settings-unpair"
        label="解除配对"
        variant="glass"
        onPress={() => {
          onUnpair();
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
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  hint: {
    color: colors.inkMuted,
    fontSize: 12,
  },
  deviceId: {
    color: colors.inkPrimary,
    fontSize: 13,
  },
  themeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  themePill: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.paper,
  },
  themePillOn: {
    borderColor: colors.accentPrimary,
    backgroundColor: colors.paperSunken,
  },
  themeName: {
    color: colors.inkPrimary,
    fontFamily: fonts.serif,
    fontSize: 13,
  },
  themeNameOn: {
    fontWeight: '600',
    color: colors.accentPrimary,
  },
});
