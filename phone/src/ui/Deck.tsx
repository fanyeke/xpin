/**
 * Card stack (design/index.html #p2): the top card is complete and follows the finger 1:1, the
 * next two peek out below with a small rotation and a slight dim. Release past the threshold and
 * the card flies out to that side; otherwise it springs back.
 *
 * Tracking is done on the UI thread (shared values + a gesture-handler pan), so no React render
 * happens per frame; only the release decision and the verdict cross back to JS.
 */

import React, {useCallback, useEffect, useRef} from 'react';
import {StyleSheet, useWindowDimensions, View} from 'react-native';
import {GestureDetector, usePanGesture} from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import {DeckDrag} from './deckDrag';
import {absoluteFill} from './layout';
import {CardShell} from './CardShell';
import {DURATIONS, EASE_OUT, returnAnimation, useReducedMotionPref} from './motion';
import {ThemeProvider, tokensFor} from './theme';
import {radii, shadows} from './tokens';
import {SWIPE_VERTICAL_PX} from '../inbox/swipe';
import type {ThemeManifest} from '../inbox/themeVars';
import type {Card, Evidence, FeedbackValue, SwipeDirection} from '../inbox/types';

type Props = {
  /** Cards still in the deck, top first. */
  cards: Card[];
  theme: ThemeManifest | null;
  feedbackOf: (cardId: string) => FeedbackValue | null;
  playingId: string | null;
  onPlay: (card: Card, evidence: Evidence) => void;
  onFeedback: (card: Card, value: FeedbackValue) => void;
  onSwipe: (card: Card, dir: SwipeDirection) => void;
};

/** Rotation the top card reaches at the edge of the screen (design: `rotate(14deg)`). */
const MAX_ROTATION_DEG = 14;
/** How far past the screen edge a card flies out (design: `translateX(130%)`). */
const FLY_OUT_FACTOR = 1.3;

export function Deck({cards, theme, feedbackOf, playingId, onPlay, onFeedback, onSwipe}: Props) {
  const {width} = useWindowDimensions();
  const reduced = useReducedMotionPref();
  const top = cards[0];
  const topId = top?.id ?? '';

  const x = useSharedValue(0);
  const y = useSharedValue(0);
  /** Mirrors `drag.flying` for the UI thread so a second touch cannot steer a flying card. */
  const flying = useSharedValue(false);
  // 工作线程要读的宽度与减少动效都走 shared value。ref.current 一旦被 worklet 捕获，
  // 之后每次渲染改它都会触发 worklets 的 "modifying key current" 警告，开发包上还会弹出
  // LogBox 提示条盖住界面。
  const widthSV = useSharedValue(width);
  const reducedSV = useSharedValue(reduced);

  /** JS 线程自己要用的回调，不进 worklet。 */
  const callbacks = useRef({top, onSwipe});
  callbacks.current = {top, onSwipe};

  const drag = useRef<DeckDrag | null>(null);

  const land = useCallback(
    (dir: SwipeDirection, finished: boolean) => {
      flying.value = false;
      drag.current?.landed(dir, finished);
    },
    [flying],
  );

  useEffect(() => {
    widthSV.value = width;
    reducedSV.value = reduced;
  }, [reduced, reducedSV, width, widthSV]);

  if (drag.current === null) {
    drag.current = new DeckDrag({
      track: (dx, dy) => {
        x.value = dx;
        y.value = dy;
      },
      flyOut: (dir, dy) => {
        flying.value = true;
        const travel = widthSV.value * FLY_OUT_FACTOR;
        const target = dir === 'left' ? -travel : travel;
        const duration = reducedSV.value ? DURATIONS.reduced : DURATIONS.flyOut;
        x.value = withTiming(target, {duration, easing: EASE_OUT}, finished => {
          'worklet';
          runOnJS(land)(dir, finished === true);
        });
        y.value = returnAnimation(dy, reducedSV.value);
      },
      springBack: () => {
        x.value = returnAnimation(0, reducedSV.value);
        y.value = returnAnimation(0, reducedSV.value);
      },
      commit: dir => {
        const card = callbacks.current.top;
        if (card !== undefined) callbacks.current.onSwipe(card, dir);
      },
    });
  }

  useEffect(() => {
    // A new card is on top: everything the last gesture touched goes back to rest.
    x.value = 0;
    y.value = 0;
    flying.value = false;
  }, [flying, topId, x, y]);

  useEffect(
    () => () => {
      cancelAnimation(x);
      cancelAnimation(y);
    },
    [x, y],
  );

  const release = useCallback((dx: number, dy: number, vx: number) => {
    drag.current?.end(dx, dy, vx);
  }, []);

  const cancelDrag = useCallback(() => {
    drag.current?.cancel();
  }, []);

  const pan = usePanGesture({
    // Horizontal intent only: past the X threshold it activates, past the Y threshold it yields,
    // so a mostly vertical drag never turns into a verdict (see swipe.ts).
    activeOffsetX: [-16, 16],
    failOffsetY: [-SWIPE_VERTICAL_PX, SWIPE_VERTICAL_PX],
    onUpdate: event => {
      'worklet';
      if (flying.value) return;
      x.value = event.translationX;
      y.value = event.translationY;
    },
    onDeactivate: event => {
      'worklet';
      if (flying.value) return;
      // RNGH reports velocity in points per second; the swipe rule is written in px/ms.
      runOnJS(release)(event.translationX, event.translationY, event.velocityX / 1000);
    },
    onFinalize: event => {
      'worklet';
      if (event.canceled) runOnJS(cancelDrag)();
    },
  });

  const topStyle = useAnimatedStyle(() => {
    const ratio = widthSV.value === 0 ? 0 : x.value / widthSV.value;
    const clamped = Math.max(-1, Math.min(1, ratio));
    const opacity = reducedSV.value ? 1 : 1 - Math.min(1, Math.abs(ratio) / 1.1);
    return {
      opacity,
      transform: [
        {translateX: x.value},
        {translateY: y.value},
        {rotate: `${clamped * MAX_ROTATION_DEG}deg`},
      ],
    };
  });

  if (top === undefined) return null;
  const edges = cards.slice(1, 3);

  return (
    <ThemeProvider theme={tokensFor(theme)}>
      <View style={styles.deck}>
        {edges
          .map((card, index) => (
            <View
              key={card.id}
              testID={`deck-edge-${index + 1}`}
              style={[styles.edge, index === 0 ? styles.edgeOne : styles.edgeTwo]}>
              <CardShell
                card={card}
                theme={theme}
                feedback={feedbackOf(card.id)}
                playing={false}
                onPlay={() => {}}
                onFeedback={() => {}}
                compact
                testID={`deck-edge-card-${index + 1}`}
              />
              <View
                pointerEvents="none"
                style={[styles.dim, index === 0 ? styles.dimOne : styles.dimTwo]}
              />
            </View>
          ))
          .reverse()}

        <GestureDetector gesture={pan}>
          <Animated.View testID="deck-top" style={[styles.top, topStyle]}>
            <CardShell
              card={top}
              theme={theme}
              feedback={feedbackOf(top.id)}
              playing={playingId === top.id}
              fill
              onPlay={evidence => {
                onPlay(top, evidence);
              }}
              onFeedback={value => {
                onFeedback(top, value);
              }}
              testID={`card-${top.id}`}
            />
          </Animated.View>
        </GestureDetector>
      </View>
    </ThemeProvider>
  );
}

const styles = StyleSheet.create({
  deck: {
    flex: 1,
  },
  top: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 44,
  },
  edge: {
    position: 'absolute',
    left: 0,
    right: 0,
    borderRadius: radii.card,
    ...shadows.card,
  },
  edgeOne: {
    top: 22,
    bottom: 22,
    transform: [{rotate: '1.6deg'}],
  },
  edgeTwo: {
    top: 44,
    bottom: 0,
    transform: [{rotate: '-1.4deg'}],
  },
  dim: {
    ...absoluteFill,
    borderRadius: radii.card,
    backgroundColor: '#0b0f1a',
  },
  dimOne: {
    opacity: 0.03,
  },
  dimTwo: {
    opacity: 0.06,
  },
});
