import React, {useCallback, useEffect, useMemo, useReducer, useState} from 'react';
import {Image, Pressable, StyleSheet, Text, View} from 'react-native';
import {Notice, PillButton} from '../recorder/components';
import {colors, fonts, radii, spacing} from '../recorder/theme';
import {UnauthorizedError, type InboxClient} from './api';
import {Deck} from '../ui/Deck';
import {evidenceDurationMs} from './format';
import {FeedList} from './FeedList';
import {
  deckCards,
  effectiveFeedback,
  feedCards,
  inboxReducer,
  initialInboxState,
  isFinished,
  remainingCount,
  SWIPE_FEEDBACK,
} from './inboxReducer';
import type {AudioPlayer} from './player';
import {themePalette, type ThemeManifest} from './themeVars';
import type {Card, Evidence, FeedbackValue, SwipeDirection} from './types';

/** How long the "已记下 · 撤销" bar stays after a card flies out. */
export const UNDO_WINDOW_MS = 5000;

type Props = {
  client: InboxClient | null;
  day: string;
  theme: ThemeManifest | null;
  player: AudioPlayer;
  onBack: () => void;
  onUnauthorized: () => void;
};

/** What a failed verdict has to undo: the card's earlier feedback, and whether it came from the deck. */
type Rollback = {prevFeedback: FeedbackValue | null; requeue: boolean};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Inbox screen (docs/04 §1.7–1.9): card stack and feed over the same cards. Swipes and the footer
 * feedback links write to `POST /v1/cards/{id}/feedback`; a card that just flew out can be put back
 * on top within five seconds, which sends `feedback: null`.
 */
export function InboxScreen({client, day, theme, player, onBack, onUnauthorized}: Props) {
  const [state, dispatch] = useReducer(inboxReducer, day, initialInboxState);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const palette = themePalette(theme);

  const handleFailure = useCallback(
    (failure: unknown, prefix: string) => {
      if (failure instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setError(`${prefix}：${messageOf(failure)}`);
    },
    [onUnauthorized],
  );

  useEffect(() => {
    let cancelled = false;
    if (client === null) {
      dispatch({type: 'load/failure', error: '还没配置电脑地址，先在设置里填'});
      return () => {
        cancelled = true;
      };
    }
    client
      .fetchInbox(day)
      .then(cards => {
        if (!cancelled) dispatch({type: 'load/success', cards});
      })
      .catch(failure => {
        if (cancelled) return;
        if (failure instanceof UnauthorizedError) onUnauthorized();
        else dispatch({type: 'load/failure', error: messageOf(failure)});
      });
    return () => {
      cancelled = true;
    };
  }, [client, day, onUnauthorized]);

  useEffect(() => {
    if (state.undo === null) return;
    const timer = setTimeout(() => {
      dispatch({type: 'undo/expire'});
    }, UNDO_WINDOW_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [state.undo]);

  useEffect(
    () =>
      player.onState(next => {
        if (next.state === 'playing') return;
        setPlayingId(null);
        if (next.state === 'error') setError(next.message ?? '播放失败');
      }),
    [player],
  );

  // The native player lives on the module, so leaving this screen would otherwise keep the
  // evidence window talking: stop it on the way out.
  useEffect(
    () => () => {
      player.stop().catch(() => {});
    },
    [player],
  );

  const cards = state.cards;
  const topCards = useMemo(() => deckCards(state), [state]);
  const entries = useMemo(() => feedCards(state, state.filter), [state]);

  const sendFeedback = useCallback(
    async (cardId: string, value: FeedbackValue | null, rollback?: Rollback) => {
      if (client === null) return;
      try {
        await client.sendFeedback(cardId, value);
      } catch (failure) {
        if (rollback !== undefined) {
          dispatch({
            type: 'swipe/failed',
            id: cardId,
            prevFeedback: rollback.prevFeedback,
            requeue: rollback.requeue,
          });
        }
        handleFailure(failure, '反馈没送到');
      }
    },
    [client, handleFailure],
  );

  const swipe = useCallback(
    (card: Card, dir: SwipeDirection) => {
      const prevFeedback = effectiveFeedback(state, card.id);
      dispatch({type: 'swipe', id: card.id, dir});
      setError(null);
      sendFeedback(card.id, SWIPE_FEEDBACK[dir], {prevFeedback, requeue: true});
    },
    [sendFeedback, state],
  );

  const handleFeedbackLink = useCallback(
    (card: Card, value: FeedbackValue) => {
      const previous = effectiveFeedback(state, card.id);
      if (previous === value) return;
      const inDeck = state.deck.includes(card.id);
      dispatch({type: 'decide', id: card.id, feedback: value});
      setError(null);
      sendFeedback(card.id, value, {prevFeedback: previous, requeue: inDeck});
    },
    [sendFeedback, state],
  );

  const handleUndo = useCallback(() => {
    if (state.undo === null) return;
    const {cardId} = state.undo;
    dispatch({type: 'undo', cardId});
    sendFeedback(cardId, null);
  }, [state.undo, sendFeedback]);

  const play = useCallback(
    async (card: Card, evidence: Evidence) => {
      setError(null);
      if (playingId === card.id) {
        try {
          await player.stop();
        } catch (failure) {
          setError(messageOf(failure));
        }
        setPlayingId(null);
        return;
      }
      try {
        await player.play({
          segmentId: evidence.segmentId,
          offsetMs: evidence.offsetMs,
          durationMs: evidenceDurationMs(evidence),
        });
        setPlayingId(card.id);
      } catch (failure) {
        handleFailure(failure, '播放失败');
      }
    },
    [handleFailure, player, playingId],
  );

  const total = cards.length;
  const remaining = remainingCount(state);
  const finished = isFinished(state);
  // One notice for both kinds of failure: rendering the action error and the load error side by
  // side used to put two nodes with the same testID in the tree.
  const shownError = error ?? (state.phase === 'error' ? state.error ?? '收件箱读不出来' : null);
  const coverUri = client !== null && theme !== null ? client.coverUrl(theme) : null;
  const sheetColor = palette?.paper ?? colors.paper;
  const ink = palette?.ink ?? colors.inkPrimary;
  const muted = palette?.muted ?? colors.inkMuted;
  const line = palette?.line ?? colors.borderSubtle;
  const accent = palette?.accent ?? colors.accentPrimary;

  return (
    <View style={[styles.root, {backgroundColor: ink}]}>
      <View style={styles.cover}>
        {coverUri !== null ? (
          <Image
            testID="inbox-cover"
            source={{uri: coverUri}}
            style={styles.coverImage}
            resizeMode="cover"
          />
        ) : null}
        {coverUri !== null ? (
          <View testID="inbox-cover-mask" style={[styles.coverMask, {backgroundColor: ink}]} />
        ) : null}
        <Text style={[styles.coverTitle, {color: palette?.onCover ?? colors.onCover}]}>收件箱</Text>
        <Text
          testID="inbox-subtitle"
          style={[styles.coverSub, {color: palette?.onCover ?? colors.onCover}]}>
          {`昨天 ${total} 张，还剩 ${remaining} 张`}
        </Text>
        <View style={styles.seg} testID="inbox-segmented">
          {(['deck', 'feed'] as const).map(mode => {
            const on = state.mode === mode;
            return (
              <Pressable
                key={mode}
                testID={`inbox-mode-${mode}`}
                accessibilityRole="button"
                accessibilityState={{selected: on}}
                onPress={() => {
                  dispatch({type: 'mode', mode});
                }}
                style={[styles.segItem, on && {backgroundColor: sheetColor}]}>
                <Text style={[styles.segText, {color: on ? ink : muted}]}>
                  {mode === 'deck' ? '卡片' : '列表'}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={[styles.sheet, {backgroundColor: sheetColor}]}>
        {shownError !== null ? (
          <Notice>
            <Text testID="inbox-error">{shownError}</Text>
          </Notice>
        ) : null}

        <View style={styles.body}>
          {state.phase === 'loading' ? (
            <Text style={[styles.hint, {color: muted}]}>正在读昨天的卡片…</Text>
          ) : null}

          {state.phase === 'ready' && total === 0 ? (
            <View style={styles.empty} testID="inbox-empty">
              <Text style={[styles.emptyTitle, {color: ink}]}>这一天没有卡片</Text>
              <Text style={[styles.hint, {color: muted}]}>昨晚没有录到值得复盘的内容，或者卡片还没生成。</Text>
            </View>
          ) : null}

          {state.mode === 'deck' && state.phase === 'ready' && total > 0 ? (
            finished ? (
              <View style={styles.empty} testID="inbox-finished">
                <Text style={[styles.emptyTitle, {color: ink}]}>都看完了</Text>
                <Text style={[styles.hint, {color: muted}]}>
                  {`昨天的 ${total} 张卡片都翻过一遍，反馈已送到电脑端。`}
                </Text>
              </View>
            ) : (
              <Deck
                cards={topCards}
                theme={theme}
                feedbackOf={cardId => effectiveFeedback(state, cardId)}
                playingId={playingId}
                onPlay={play}
                onFeedback={handleFeedbackLink}
                onSwipe={swipe}
              />
            )
          ) : null}

          {state.mode === 'feed' && state.phase === 'ready' && total > 0 ? (
            <>
              <View style={styles.filterRow}>
                {(['all', 'answered'] as const).map(filter => {
                  const on = state.filter === filter;
                  return (
                    <Pressable
                      key={filter}
                      testID={`inbox-filter-${filter}`}
                      accessibilityRole="button"
                      accessibilityState={{selected: on}}
                      onPress={() => {
                        dispatch({type: 'filter', filter});
                      }}>
                      <Text style={[styles.filterText, {color: on ? accent : muted}]}>
                        {filter === 'all' ? '全部' : '已反馈'}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <FeedList
                entries={entries}
                theme={theme}
                playingId={playingId}
                onPlay={play}
                onFeedback={handleFeedbackLink}
              />
            </>
          ) : null}
        </View>

        {state.undo !== null ? (
          <View testID="inbox-undo" style={[styles.undoBar, {borderTopColor: line}]}>
            <Text style={[styles.undoText, {color: muted}]}>已记下</Text>
            <Pressable testID="inbox-undo-button" accessibilityRole="button" onPress={handleUndo}>
              <Text style={[styles.undoAction, {color: accent}]}>撤销</Text>
            </Pressable>
          </View>
        ) : null}

        {state.mode === 'deck' && !finished && total > 0 ? (
          <View style={styles.swipeBar}>
            <PillButton
              testID="inbox-dislike"
              label="没用"
              onPress={() => {
                if (topCards[0] !== undefined) swipe(topCards[0]!, 'left');
              }}
            />
            <Text style={[styles.swipeHint, {color: muted}]}>左滑没用，右滑有用</Text>
            <PillButton
              testID="inbox-like"
              label="有用"
              variant="primary"
              onPress={() => {
                if (topCards[0] !== undefined) swipe(topCards[0]!, 'right');
              }}
            />
          </View>
        ) : null}

        <PillButton testID="inbox-back" label="返回" onPress={onBack} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  cover: {
    paddingTop: 56,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.lg,
    gap: spacing.xs,
  },
  coverImage: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  coverMask: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    opacity: 0.28,
  },
  coverTitle: {
    fontFamily: fonts.serif,
    fontSize: 30,
    fontWeight: '600',
  },
  coverSub: {
    fontSize: 13,
    opacity: 0.8,
  },
  seg: {
    flexDirection: 'row',
    gap: spacing.xs,
    marginTop: spacing.sm,
    backgroundColor: colors.paperSunken,
    borderRadius: radii.pill,
    padding: spacing.xs,
  },
  segItem: {
    flex: 1,
    paddingVertical: spacing.sm,
    borderRadius: radii.pill,
    alignItems: 'center',
  },
  segText: {
    fontSize: 13,
    fontWeight: '600',
  },
  sheet: {
    flex: 1,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    gap: spacing.sm,
  },
  body: {
    flex: 1,
    gap: spacing.sm,
  },
  hint: {
    fontSize: 12,
  },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  emptyTitle: {
    fontFamily: fonts.serif,
    fontSize: 22,
    fontWeight: '600',
  },
  filterRow: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  filterText: {
    fontSize: 13,
    fontWeight: '600',
  },
  undoBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderTopWidth: 1,
    paddingTop: spacing.sm,
  },
  undoText: {
    fontSize: 13,
  },
  undoAction: {
    fontSize: 13,
    fontWeight: '600',
  },
  swipeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  swipeHint: {
    flex: 1,
    fontFamily: fonts.mono,
    fontSize: 11,
    textAlign: 'center',
  },
});
