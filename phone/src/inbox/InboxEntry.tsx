import React, {useCallback, useEffect, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {Card, Notice, PillButton} from '../recorder/components';
import {colors, fonts, radii, spacing} from '../recorder/theme';
import {deliveredAt, UnauthorizedError, type InboxClient} from './api';
import {cardWhen, templateAccent, templateLabel} from './format';
import {themePalette, type ThemeManifest} from './themeVars';
import type {Card as InboxCard} from './types';

type Props = {
  /** `null` when no computer address is configured yet. */
  client: InboxClient | null;
  /** Yesterday, the day the morning inbox carries. */
  day: string;
  theme: ThemeManifest | null;
  onOpen: () => void;
  onUnauthorized: () => void;
};

type Phase = 'loading' | 'ready' | 'empty' | 'generating' | 'error';

/**
 * Fan preview geometry: each back card only exposes the strip above the card in front of it, and
 * that strip has to hold its padding plus the marker row so the cut never crosses a glyph. Only
 * the front card carries the title.
 */
const FAN_CARD_HEIGHT = 78;
const FAN_STEP = 26;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Home-screen entry for yesterday's inbox (design/index.html #p1): three cards fanned with only
 * their template marker and title, the count and arrival time, and a way in. With no cards it
 * offers to generate them and shows the stage the computer reports while it works.
 */
export function InboxEntry({client, day, theme, onOpen, onUnauthorized}: Props) {
  const [cards, setCards] = useState<InboxCard[]>([]);
  const [phase, setPhase] = useState<Phase>(client === null ? 'error' : 'loading');
  const [progress, setProgress] = useState<string>('正在生成…');
  const [error, setError] = useState<string | null>(null);
  const palette = themePalette(theme);

  useEffect(() => {
    let cancelled = false;
    if (client === null) return () => {
      cancelled = true;
    };
    setPhase('loading');
    client
      .fetchInbox(day)
      .then(next => {
        if (cancelled) return;
        setCards(next);
        setPhase(next.length === 0 ? 'empty' : 'ready');
      })
      .catch(failure => {
        if (cancelled) return;
        if (failure instanceof UnauthorizedError) {
          onUnauthorized();
          return;
        }
        setError(messageOf(failure));
        setPhase('error');
      });
    return () => {
      cancelled = true;
    };
  }, [client, day, onUnauthorized]);

  const generate = useCallback(async () => {
    if (client === null) return;
    setError(null);
    setProgress('正在生成…');
    setPhase('generating');
    try {
      const next = await client.generate(day, {
        onProgress: stage => setProgress(stage),
      });
      setCards(next);
      setPhase(next.length === 0 ? 'empty' : 'ready');
    } catch (failure) {
      if (failure instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setError(messageOf(failure));
      setPhase('error');
    }
  }, [client, day, onUnauthorized]);

  const fan = cards.slice(0, 3);
  const delivered = deliveredAt(cards);
  const subtitle =
    `昨天的复盘 · ${cards.length} 张` + (delivered === null ? '' : ` · ${delivered} 送到`);
  const fanHeight = FAN_STEP * Math.max(fan.length - 1, 0) + FAN_CARD_HEIGHT;

  return (
    <Card>
      <Text style={[styles.title, {color: palette?.ink ?? colors.inkPrimary}]}>今早的收件箱</Text>

      {client === null ? (
        <Text testID="inbox-entry-offline" style={[styles.hint, {color: palette?.muted ?? colors.inkMuted}]}>
          还没连上电脑，配好地址后这里会出现昨天的卡片
        </Text>
      ) : null}

      {phase === 'loading' ? (
        <Text style={[styles.hint, {color: palette?.muted ?? colors.inkMuted}]}>正在读昨天的卡片…</Text>
      ) : null}

      {phase === 'generating' ? (
        <Text testID="inbox-entry-progress" style={[styles.hint, {color: palette?.muted ?? colors.inkMuted}]}>
          {progress}
        </Text>
      ) : null}

      {phase === 'empty' ? (
        <>
          <Text style={[styles.empty, {color: palette?.ink ?? colors.inkPrimary}]}>还没生成</Text>
          <Text style={[styles.hint, {color: palette?.muted ?? colors.inkMuted}]}>
            昨天的卡片还没做过。生成会读昨天的转写，抽出事件写成卡片。
          </Text>
        </>
      ) : null}

      {error !== null ? (
        <Notice>
          <Text testID="inbox-entry-error">{error}</Text>
        </Notice>
      ) : null}

      {phase === 'ready' ? (
        <>
          <Text
            testID="inbox-entry-subtitle"
            style={[styles.sub, {color: palette?.muted ?? colors.inkMuted}]}>
            {subtitle}
          </Text>
          <View style={{height: fanHeight}}>
            {fan.map((card, index) => (
              <View
                key={card.id}
                testID={`fan-card-${index}`}
                style={[
                  styles.fanCard,
                  {
                    backgroundColor: palette?.paperRaised ?? colors.paperRaised,
                    top: FAN_STEP * (fan.length - 1 - index),
                  },
                  index === 0 ? styles.fanFront : index === 1 ? styles.fanMiddle : styles.fanBack,
                ]}>
                <View style={styles.fanHeader}>
                  <View
                    style={[
                      styles.marker,
                      {
                        backgroundColor:
                          templateAccent(card.template) === 'accent2'
                            ? palette?.accent2 ?? colors.accentSecondary
                            : templateAccent(card.template) === 'accent3'
                              ? palette?.accent3 ?? colors.accentTertiary
                              : palette?.accent ?? colors.accentPrimary,
                      },
                    ]}
                  />
                  <Text style={[styles.fanTemplate, {color: palette?.muted ?? colors.inkMuted}]}>
                    {templateLabel(card.template)}
                  </Text>
                  <Text style={[styles.fanWhen, {color: palette?.muted ?? colors.inkMuted}]}>
                    {cardWhen(card)}
                  </Text>
                </View>
                {index === 0 ? (
                  <Text
                    numberOfLines={1}
                    style={[styles.fanTitle, {color: palette?.ink ?? colors.inkPrimary}]}>
                    {card.title}
                  </Text>
                ) : null}
              </View>
            ))}
          </View>
        </>
      ) : null}

      {phase === 'ready' ? (
        <PillButton testID="inbox-entry-open" label="打开收件箱" variant="primary" onPress={onOpen} />
      ) : null}
      {client !== null && (phase === 'empty' || phase === 'error') ? (
        <PillButton
          testID="inbox-entry-generate"
          label="生成昨天的卡片"
          variant="primary"
          onPress={() => {
            generate();
          }}
        />
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  title: {
    fontFamily: fonts.serif,
    fontSize: 20,
    fontWeight: '600',
  },
  sub: {
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  hint: {
    fontSize: 12,
    lineHeight: 18,
  },
  empty: {
    fontSize: 15,
    fontWeight: '600',
  },
  fanCard: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 78,
    borderRadius: radii.tag,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: spacing.xs,
    overflow: 'hidden',
    elevation: 2,
  },
  fanFront: {
    zIndex: 3,
  },
  fanMiddle: {
    zIndex: 2,
    opacity: 0.94,
  },
  fanBack: {
    zIndex: 1,
    opacity: 0.88,
  },
  fanHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  marker: {
    width: 8,
    height: 8,
    borderRadius: radii.pill,
  },
  fanTemplate: {
    fontFamily: fonts.mono,
    fontSize: 11,
  },
  fanWhen: {
    marginLeft: 'auto',
    fontFamily: fonts.mono,
    fontSize: 11,
  },
  fanTitle: {
    fontFamily: fonts.serif,
    fontSize: 15,
    fontWeight: '600',
  },
});
