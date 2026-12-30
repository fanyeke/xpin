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
 * Deterministic stand-in for the computer's QR code (design/index.html #p5 uses the same kind of
 * placeholder): three finder squares, the timing rows and a fixed data pattern, so the block reads
 * as a code instead of a handful of floating squares. The real code lives on the computer screen.
 */
const QR_GRID = 21;

function qrModules(): Array<[number, number]> {
  const dark = new Set<string>();
  const add = (row: number, col: number) => {
    dark.add(`${row}:${col}`);
  };
  const finder = (row0: number, col0: number) => {
    for (let row = 0; row < 7; row += 1) {
      for (let col = 0; col < 7; col += 1) {
        const edge = row === 0 || row === 6 || col === 0 || col === 6;
        const core = row >= 2 && row <= 4 && col >= 2 && col <= 4;
        // 外圈与中心方块之间留一圈空白，才是二维码的定位点。
        if (edge || core) add(row0 + row, col0 + col);
      }
    }
  };
  finder(0, 0);
  finder(0, QR_GRID - 7);
  finder(QR_GRID - 7, 0);
  for (let index = 8; index < QR_GRID - 8; index += 2) {
    add(6, index);
    add(index, 6);
  }
  // 固定种子，同一个占位码每次画出来一模一样，不会在重渲染时抖。
  let seed = 20261229;
  for (let row = 0; row < QR_GRID; row += 1) {
    for (let col = 0; col < QR_GRID; col += 1) {
      const reserved =
        (row < 8 && col < 8) ||
        (row < 8 && col >= QR_GRID - 8) ||
        (row >= QR_GRID - 8 && col < 8) ||
        row === 6 ||
        col === 6;
      if (reserved) continue;
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      if (Math.floor(seed / 65536) % 2 === 0) add(row, col);
    }
  }
  return [...dark].map(entry => {
    const [row, col] = entry.split(':');
    return [Number(row), Number(col)] as [number, number];
  });
}

const QR_MODULES = qrModules();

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
          width={cell}
          height={cell}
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
