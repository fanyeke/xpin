import React, {useState} from 'react';
import {StyleSheet, Switch, TextInput, View} from 'react-native';
import {Notice, PillButton, Screen} from '../components';
import {Chip} from '../../ui/Chip';
import {Mono, Sans} from '../../ui/text';
import {useTheme} from '../../ui/theme';
import {radii, spacing} from '../../ui/tokens';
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
  /** Cover art of the current pack; `null` falls back to the bundled 星夜列车 cover. */
  coverUri?: string | null;
  onBack: () => void;
};

/**
 * Settings (design/DESIGN.md「Layout」: 设置类纸面从 130 到 150px 起). Groups are told apart by
 * white space and one step of paper tone (`paper2` block on `paper`), never by stacked bordered
 * boxes; the switch is the shared one so every screen toggles the same way.
 */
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
  coverUri = null,
  onBack,
}: Props) {
  const tokens = useTheme();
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
    <Screen
      title="设置"
      caption="手机端手动填写电脑地址与配对 token"
      coverUri={coverUri}
      onBack={onBack}>
      <View style={[styles.group, {backgroundColor: tokens.paper2, borderRadius: radii.card}]}>
        <View style={styles.field}>
          <Mono size={11} color={tokens.muted}>
            服务器地址
          </Mono>
          <TextInput
            testID="settings-server-url"
            style={[
              styles.input,
              {
                backgroundColor: tokens.card,
                borderColor: tokens.line,
                color: tokens.ink,
                borderRadius: radii.input,
              },
            ]}
            value={serverUrl}
            onChangeText={onChangeServerUrl}
            placeholder="http://10.0.2.2:8790"
            placeholderTextColor={tokens.muted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
          />
        </View>
        <View style={styles.field}>
          <Mono size={11} color={tokens.muted}>
            Token
          </Mono>
          <TextInput
            testID="settings-token"
            style={[
              styles.input,
              {
                backgroundColor: tokens.card,
                borderColor: tokens.line,
                color: tokens.ink,
                borderRadius: radii.input,
              },
            ]}
            value={token}
            onChangeText={onChangeToken}
            placeholder="配对 token"
            placeholderTextColor={tokens.muted}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
          />
        </View>
        <View style={styles.row}>
          <Mono size={11} color={tokens.muted}>
            设备 ID
          </Mono>
          <Mono testID="settings-device-id" size={12} color={tokens.ink} numberOfLines={1}>
            {settings?.deviceId || '—'}
          </Mono>
        </View>
        <View style={styles.row}>
          <Sans role="caption" color={tokens.ink} style={styles.rowLabel}>
            VAD 门控（安静时不录）
          </Sans>
          <Switch
            testID="settings-vad"
            value={vadEnabled}
            onValueChange={value => {
              onToggleVad(value);
            }}
            trackColor={{false: tokens.line, true: tokens.accent}}
            thumbColor={tokens.card}
          />
        </View>
        <Sans role="label" color={tokens.muted}>
          {`已上传的 WAV 在电脑确认后保留 ${settings?.cleanupAfterHours ?? 24} 小时`}
        </Sans>
      </View>

      <View style={[styles.group, {backgroundColor: tokens.paper2, borderRadius: radii.card}]}>
        <Mono size={11} color={tokens.muted}>
          主题
        </Mono>
        {themes.length === 0 ? (
          <Sans testID="settings-themes-empty" role="caption" color={tokens.muted}>
            连上电脑后可以选主题包
          </Sans>
        ) : (
          <View style={styles.chipRow}>
            {themes.map(theme => (
              <Chip
                key={theme.id}
                testID={`theme-${theme.id}`}
                label={theme.name}
                selected={theme.id === themeId}
                onPress={() => {
                  onSelectTheme(theme.id);
                }}
              />
            ))}
          </View>
        )}
      </View>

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
  group: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  field: {
    gap: 6,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  rowLabel: {
    flex: 1,
  },
  input: {
    height: 44,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 14,
    fontFamily: 'monospace',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
});
