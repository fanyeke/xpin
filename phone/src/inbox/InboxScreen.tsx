import React, {useCallback, useEffect, useMemo, useReducer, useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {UnauthorizedError, type InboxClient} from './api';
import {Deck} from '../ui/Deck';
import {evidenceDurationMs} from './format';
import {FeedList} from './FeedList';
import {Chip} from '../ui/Chip';
import {GlassButton} from '../ui/GlassButton';
import {Screen} from '../ui/Screen';
import {SegmentedControl} from '../ui/SegmentedControl';
import {Mono, Sans, Serif} from '../ui/text';
import {ThemeProvider, tokensFor, useTheme} from '../ui/theme';
import {UndoBar} from '../ui/UndoBar';
import {shared, spacing} from '../ui/tokens';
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

  return (
    <ThemeProvider theme={tokensFor(theme)}>
      <InboxView
        mode={state.mode}
        filter={state.filter}
        total={total}
        remaining={remaining}
        finished={finished}
        phase={state.phase}
        error={shownError}
        undo={state.undo !== null}
        coverUri={coverUri}
        onMode={mode => {
          dispatch({type: 'mode', mode});
        }}
        onFilter={filter => {
          dispatch({type: 'filter', filter});
        }}
        onUndo={handleUndo}
        onDislike={() => {
          if (topCards[0] !== undefined) swipe(topCards[0], 'left');
        }}
        onLike={() => {
          if (topCards[0] !== undefined) swipe(topCards[0], 'right');
        }}
        onBack={onBack}>
        {state.phase === 'loading' ? <Loading /> : null}

        {state.phase === 'ready' && total === 0 ? <Empty /> : null}

        {state.mode === 'deck' && state.phase === 'ready' && total > 0 ? (
          finished ? (
            <Finished total={total} />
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
          <FeedList
            entries={entries}
            theme={theme}
            playingId={playingId}
            onPlay={play}
            onFeedback={handleFeedbackLink}
          />
        ) : null}
      </InboxView>
    </ThemeProvider>
  );
}

type ViewProps = {
  mode: 'deck' | 'feed';
  filter: 'all' | 'answered';
  total: number;
  remaining: number;
  finished: boolean;
  phase: 'loading' | 'ready' | 'error';
  error: string | null;
  undo: boolean;
  coverUri: string | null;
  onMode: (mode: 'deck' | 'feed') => void;
  onFilter: (filter: 'all' | 'answered') => void;
  onUndo: () => void;
  onDislike: () => void;
  onLike: () => void;
  onBack: () => void;
  children: React.ReactNode;
};

/**
 * Chrome of the inbox screen (design/index.html #p2): the cover fills the screen and fades to
 * paper at the bottom, the title and the segmented control sit on the sky, the deck floats in
 * between, and the swipe verdicts are glass pills at the bottom. There is no paper sheet here —
 * the cards are the paper.
 */
function InboxView({
  mode,
  filter,
  total,
  remaining,
  finished,
  phase,
  error,
  undo,
  coverUri,
  onMode,
  onFilter,
  onUndo,
  onDislike,
  onLike,
  onBack,
  children,
}: ViewProps) {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const deckMode = mode === 'deck' && phase === 'ready' && total > 0 && !finished;
  const feedMode = mode === 'feed' && phase === 'ready' && total > 0;

  return (
    <Screen
      fade="top"
      coverUri={coverUri}
      coverTestID="inbox-cover"
      maskTestID="inbox-cover-mask"
      header={
        <View style={styles.head}>
          <Serif role="title" color={tokens.onCover} style={styles.headTitle}>
            收件箱
          </Serif>
          <Mono testID="inbox-subtitle" size={12} color={shared.coverText}>
            {`昨天 ${total} 张，还剩 ${remaining} 张`}
          </Mono>
          <SegmentedControl
            testID="inbox-segmented"
            value={mode}
            onChange={value => {
              onMode(value === 'feed' ? 'feed' : 'deck');
            }}
            options={[
              {value: 'deck', label: '卡片', testID: 'inbox-mode-deck'},
              {value: 'feed', label: '列表', testID: 'inbox-mode-feed'},
            ]}
          />
          {feedMode ? (
            <View style={styles.filterRow}>
              {(['all', 'answered'] as const).map(item => (
                <Chip
                  key={item}
                  testID={`inbox-filter-${item}`}
                  label={item === 'all' ? '全部' : '已反馈'}
                  selected={filter === item}
                  onPress={() => {
                    onFilter(item);
                  }}
                />
              ))}
            </View>
          ) : null}
        </View>
      }
      bottomBar={
        <View style={styles.bottom}>
          {undo ? <UndoBar onUndo={onUndo} /> : null}
          {deckMode ? (
            <View style={styles.swipeBar}>
              <GlassButton
                testID="inbox-dislike"
                label="没用"
                height={46}
                onPress={onDislike}
                style={styles.swipeButton}
              />
              <Mono size={11} color={tokens.muted} style={styles.swipeHint}>
                左滑没用，右滑有用
              </Mono>
              <GlassButton
                testID="inbox-like"
                label="有用"
                height={46}
                onPress={onLike}
                style={styles.swipeButton}
              />
            </View>
          ) : null}
          <GlassButton testID="inbox-back" label="返回" height={46} onPress={onBack} />
        </View>
      }
      contentStyle={[
        styles.body,
        {
          // 画上的标题区占掉 insets + 113；列表模式多一排「全部 / 已反馈」，再让出 26。
          paddingTop: insets.top + (feedMode ? 174 : 148),
          // The deck runs down to the top of the swipe row (design: `.deck-wrap` 从 190 到 120，
          // 盖住整块画，卡片下沿 44 的堆叠边正好落在按钮上方)。
          paddingBottom: insets.bottom + (deckMode ? 124 : 110),
        },
      ]}>
      {error !== null ? (
        <View style={[styles.notice, {backgroundColor: tokens.paper2}]}>
          <Sans testID="inbox-error" role="caption" color={tokens.muted}>
            {error}
          </Sans>
        </View>
      ) : null}
      {children}
    </Screen>
  );
}

function Loading() {
  const tokens = useTheme();
  return (
    <Mono size={12} color={tokens.muted}>
      正在读昨天的卡片…
    </Mono>
  );
}

function Empty() {
  const tokens = useTheme();
  return (
    <View style={styles.empty} testID="inbox-empty">
      <Serif role="heading" color={tokens.ink}>
        这一天没有卡片
      </Serif>
      <Sans role="caption" color={tokens.muted} align="center">
        昨晚没有录到值得复盘的内容，或者卡片还没生成。
      </Sans>
    </View>
  );
}

function Finished({total}: {total: number}) {
  const tokens = useTheme();
  return (
    <View style={styles.empty} testID="inbox-finished">
      <Serif role="heading" color={tokens.ink}>
        都看完了
      </Serif>
      <Sans role="caption" color={tokens.muted} align="center">
        {`昨天的 ${total} 张卡片都翻过一遍，反馈已送到电脑端。`}
      </Sans>
    </View>
  );
}

const styles = StyleSheet.create({
  head: {
    gap: spacing.xs,
  },
  headTitle: {
    // 画上的标题压一层文字阴影，保证不落在角色脸上读不出来
    textShadowColor: shared.scrimText,
    textShadowRadius: 18,
  },
  filterRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  body: {
    flex: 1,
    paddingHorizontal: 20,
    gap: spacing.sm,
  },
  notice: {
    borderRadius: 16,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  bottom: {
    gap: spacing.sm,
  },
  swipeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  swipeButton: {
    flex: 1,
  },
  swipeHint: {
    flex: 1,
    textAlign: 'center',
  },
});
