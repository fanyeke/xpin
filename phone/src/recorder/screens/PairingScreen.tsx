import React from 'react';
import {StyleSheet, TextInput, View, useWindowDimensions} from 'react-native';
import Svg, {Rect} from 'react-native-svg';
import {GlassButton} from '../../ui/GlassButton';
import {Screen} from '../../ui/Screen';
import {Mono, Sans, Serif} from '../../ui/text';
import {tokensFor, useTheme} from '../../ui/theme';
import {ThemeProvider} from '../../ui/theme';
import {radii, shadows, shared, spacing} from '../../ui/tokens';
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

/**
 * Deterministic stand-in for the computer's QR code (design/index.html #p5 draws the same kind of
 * placeholder): three finder squares plus a fixed module grid, so the layout is what you check
 * here — the real code lives on the computer screen.
 */
const QR_MODULES: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [0, 1], [0, 2], [0, 4], [0, 5], [1, 0], [1, 2], [1, 4], [2, 0], [2, 1], [2, 2], [2, 5],
  [3, 3], [3, 5], [4, 0], [4, 1], [4, 4], [4, 5], [5, 0], [5, 2], [5, 5], [1, 1], [3, 1], [4, 2],
];
const QR_GRID = 6;

function QrPlaceholder({size}: {size: number}) {
  const theme = useTheme();
  const cell = size / QR_GRID;
  return (
    <Svg
      testID="pairing-qr"
      accessibilityLabel="二维码示意"
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}>
      {QR_MODULES.map(([row, col], index) => (
        <Rect
          key={index}
          x={col * cell}
          y={row * cell}
          width={cell * 0.82}
          height={cell * 0.82}
          rx={1}
          fill={theme.ink}
        />
      ))}
    </Svg>
  );
}

/**
 * Pairing screen (design/index.html #p5): the QR stand-in and the manual address on a glass card,
 * the six digit code, and the two actions at the bottom. Everything the app already did — test
 * the connection, then pair — is unchanged; only the presentation moved to the design language.
 */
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
  const {height} = useWindowDimensions();
  const tokens = tokensFor(null);
  const sheetTop = Math.round(height * 0.178);

  return (
    <ThemeProvider theme={tokens}>
      <Screen
        fade="dim"
        sheetTop={sheetTop}
        onBack={onBack}
        bottomBar={
          <View style={styles.actions}>
            <GlassButton
              testID="pairing-test"
              label="测试连通性"
              variant="primary"
              disabled={busy}
              onPress={() => {
                onTest();
              }}
            />
            <GlassButton
              testID="pairing-pair"
              label={busy ? '配对中…' : '开始配对'}
              disabled={busy}
              onPress={() => {
                onPair();
              }}
            />
          </View>
        }
        contentStyle={styles.sheet}>
        <PairingHeader />
        <PairingBody
          serverUrl={serverUrl}
          code={code}
          outcome={outcome}
          onChangeServerUrl={onChangeServerUrl}
          onChangeCode={onChangeCode}
        />
      </Screen>
    </ThemeProvider>
  );
}

function PairingHeader() {
  const theme = useTheme();
  return (
    <View style={styles.head}>
      <Serif role="title" color={theme.ink} style={styles.title}>
        扫电脑上的二维码
      </Serif>
      <Mono size={12} color={theme.muted}>
        连接电脑
      </Mono>
    </View>
  );
}

function PairingBody({
  serverUrl,
  code,
  outcome,
  onChangeServerUrl,
  onChangeCode,
}: {
  serverUrl: string;
  code: string;
  outcome: PairOutcome | null;
  onChangeServerUrl: (value: string) => void;
  onChangeCode: (value: string) => void;
}) {
  const theme = useTheme();
  return (
    <>
      <Sans role="caption" color={theme.muted}>
        电脑端服务启动后会显示二维码。地址和令牌只存在这台手机的加密存储里。
      </Sans>

      <View
        style={[
          styles.qrCard,
          {
            backgroundColor: theme.paper,
            borderColor: shared.glassLine,
            borderRadius: radii.card,
          },
          shadows.glass,
        ]}>
        <QrPlaceholder size={120} />
        <View style={styles.qrText}>
          <Sans role="caption" color={theme.muted}>
            对着电脑屏幕扫一扫。
          </Sans>
          <Sans role="caption" color={theme.muted}>
            同一个 Wi-Fi 下才能连上。
          </Sans>
        </View>
      </View>

      <View style={styles.field}>
        <Sans role="caption" color={theme.muted}>
          或者手动输入地址
        </Sans>
        <TextInput
          testID="pairing-server-url"
          style={[
            styles.input,
            {
              backgroundColor: theme.card,
              borderColor: theme.line,
              color: theme.ink,
              borderRadius: radii.input,
            },
          ]}
          value={serverUrl}
          onChangeText={onChangeServerUrl}
          placeholder="http://192.168.1.5:8787"
          placeholderTextColor={theme.muted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />
      </View>

      <View style={styles.field}>
        <Sans role="caption" color={theme.muted}>
          配对码
        </Sans>
        <TextInput
          testID="pairing-code"
          style={[
            styles.input,
            styles.codeInput,
            {
              backgroundColor: theme.card,
              borderColor: theme.line,
              color: theme.ink,
              borderRadius: radii.input,
            },
          ]}
          value={code}
          onChangeText={onChangeCode}
          placeholder="••••••"
          placeholderTextColor={theme.muted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="number-pad"
          maxLength={6}
        />
        <Mono size={11} color={theme.muted}>
          码是一次性的，过期就在电脑端刷新一个
        </Mono>
      </View>

      {outcome ? (
        <View
          style={[
            styles.outcome,
            {backgroundColor: theme.paper2, borderRadius: radii.tag},
          ]}>
          <Sans
            testID="pairing-message"
            role="caption"
            color={outcome.ok ? shared.successInk : theme.muted}>
            {outcome.message}
          </Sans>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  sheet: {
    paddingHorizontal: 20,
    paddingTop: spacing.lg,
    paddingBottom: 128,
    gap: spacing.md,
  },
  head: {
    gap: 2,
  },
  title: {
    marginBottom: 2,
  },
  qrCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: spacing.md,
    borderWidth: 1,
  },
  qrText: {
    flex: 1,
    gap: spacing.xs,
  },
  field: {
    gap: 6,
  },
  input: {
    height: 44,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 14,
    fontFamily: 'monospace',
  },
  codeInput: {
    fontSize: 20,
    letterSpacing: 6,
  },
  outcome: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  actions: {
    gap: spacing.sm,
  },
});
