import React, {useCallback, useEffect, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {GlassButton} from '../ui/GlassButton';
import {Mono, Sans, Serif} from '../ui/text';
import {useTheme} from '../ui/theme';
import {radii, shadows, spacing} from '../ui/tokens';
import {deliveredAt, UnauthorizedError, type InboxClient} from './api';
import {cardWhen, templateAccent, templateLabel} from './format';
import type {ThemeManifest} from './themeVars';
import type {Card as InboxCard} from './types';

type Props = {
  /** `null` when no computer address is configured yet. */
  client: InboxClient | null;
  /** Yesterday, the day the morning inbox carries. */
  day: string;
  theme: ThemeManifest | null;
  onOpen: () => void;
  onUnauthorized: () => void;
  /** Slot under the fan preview, before the action button (the home screen's metric strip). */
  metrics?: React.ReactNode;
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
 * Home-screen entry for yesterday's inbox (design/index.html #p1): the serif title, the mono
 * count and arrival time, three cards fanned with only their marker and title, then the way in.
 * With no cards it offers to generate them and shows the stage the computer reports while it works.
 */
export function InboxEntry({client, day, theme, onOpen, onUnauthorized, metrics}: Props) {
  const tokens = useTheme();
  const [cards, setCards] = useState<InboxCard[]>([]);
  const [phase, setPhase] = useState<Phase>(client === null ? 'error' : 'loading');
  const [progress, setProgress] = useState<string>('正在生成…');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (client === null) {
      return () => {
        cancelled = true;
      };
    }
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
    <View style={styles.root}>
      <Serif testID="inbox-entry-title" role="title" color={tokens.ink}>
        今早的收件箱
      </Serif>

      {client === null ? (
        <Mono testID="inbox-entry-offline" size={12} color={tokens.muted}>
          还没连上电脑，配好地址后这里会出现昨天的卡片
        </Mono>
      ) : null}

      {phase === 'loading' ? (
        <Mono size={12} color={tokens.muted}>
          正在读昨天的卡片…
        </Mono>
      ) : null}

      {phase === 'generating' ? (
        <Mono testID="inbox-entry-progress" size={12} color={tokens.muted}>
          {progress}
        </Mono>
      ) : null}

      {phase === 'empty' ? (
        <>
          <Sans bold color={tokens.ink}>
            还没生成
          </Sans>
          <Sans role="caption" color={tokens.muted}>
            昨天的卡片还没做过。生成会读昨天的转写，抽出事件写成卡片。
          </Sans>
        </>
      ) : null}

      {error !== null ? (
        <View style={[styles.notice, {backgroundColor: tokens.paper2, borderRadius: radii.tag}]}>
          <Sans testID="inbox-entry-error" role="caption" color={tokens.muted}>
            {error}
          </Sans>
        </View>
      ) : null}

      {phase === 'ready' ? (
        <>
          <Mono testID="inbox-entry-subtitle" size={12} color={tokens.muted}>
            {subtitle}
          </Mono>
          <View style={{height: fanHeight}}>
            {fan.map((card, index) => (
              <View
                key={card.id}
                testID={`fan-card-${index}`}
                style={[
                  styles.fanCard,
                  {
                    backgroundColor: tokens.card,
                    top: FAN_STEP * (fan.length - 1 - index),
                  },
                  shadows.card,
                  index === 0 ? styles.fanFront : index === 1 ? styles.fanMiddle : styles.fanBack,
                ]}>
                <View style={styles.fanHeader}>
                  <View
                    style={[
                      styles.marker,
                      {
                        backgroundColor:
                          templateAccent(card.template) === 'accent2'
                            ? tokens.accent2
                            : templateAccent(card.template) === 'accent3'
                              ? tokens.accent3
                              : tokens.accent,
                      },
                    ]}
                  />
                  <Mono size={11} color={tokens.muted}>
                    {templateLabel(card.template)}
                  </Mono>
                  <Mono size={11} color={tokens.muted} style={styles.fanWhen}>
                    {cardWhen(card)}
                  </Mono>
                </View>
                {index === 0 ? (
                  <Serif role="heading" size={15} color={tokens.ink} numberOfLines={1}>
                    {card.title}
                  </Serif>
                ) : null}
              </View>
            ))}
          </View>
        </>
      ) : null}

      {metrics ?? null}

      {phase === 'ready' ? (
        <GlassButton testID="inbox-entry-open" label="打开收件箱" onPress={onOpen} />
      ) : null}
      {client !== null && (phase === 'empty' || phase === 'error') ? (
        <GlassButton
          testID="inbox-entry-generate"
          label="生成昨天的卡片"
          variant="primary"
          onPress={() => {
            generate();
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: spacing.xs,
  },
  notice: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  fanCard: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: FAN_CARD_HEIGHT,
    borderRadius: radii.card,
    paddingHorizontal: 14,
    paddingVertical: spacing.sm,
    gap: spacing.xs,
    overflow: 'hidden',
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
  fanWhen: {
    marginLeft: 'auto',
  },
});
