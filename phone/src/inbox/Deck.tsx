import React, {useEffect, useMemo, useRef} from 'react';
import {Animated, StyleSheet, useWindowDimensions, View} from 'react-native';
import {radii} from '../recorder/theme';
import {CardShell} from '../ui/CardShell';
import {swipeDecision} from './swipe';
import type {ThemeManifest} from './themeVars';
import type {Card, Evidence, FeedbackValue, SwipeDirection} from './types';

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

const FLY_OUT_MS = 220;

type TouchEvent = {nativeEvent: {pageX: number; pageY: number; timestamp?: number}};

/**
 * Card stack (design/index.html #p2): the top card is complete and follows the finger, the next two
 * peek out below with a small rotation and a slight dim. Release past the threshold and the card
 * flies out to that side; otherwise it springs back.
 *
 * The touch handling is a plain responder instead of a PanResponder so the flight lock is explicit:
 * while a card flies out, the next touch is not taken (it would fight the same `pan` value), and
 * the verdict is dispatched when the flight lands.
 */
export function Deck({cards, theme, feedbackOf, playingId, onPlay, onFeedback, onSwipe}: Props) {
  const {width} = useWindowDimensions();
  const pan = useRef(new Animated.ValueXY({x: 0, y: 0})).current;
  const top = cards[0];
  const topId = top?.id ?? '';

  const latest = useRef({onSwipe, top});
  latest.current = {onSwipe, top};

  /** True from release on a committing drag until the fly-out animation settles. */
  const flying = useRef(false);
  const drag = useRef({startX: 0, startY: 0, lastX: 0, lastTime: 0, vx: 0});

  useEffect(() => {
    pan.setValue({x: 0, y: 0});
    flying.current = false;
  }, [pan, topId]);

  const handlers = useMemo(() => {
    const stampOf = (event: TouchEvent): number => {
      const stamp = event.nativeEvent.timestamp;
      return typeof stamp === 'number' && Number.isFinite(stamp) ? stamp : Date.now();
    };
    const springBack = () => {
      Animated.spring(pan, {
        toValue: {x: 0, y: 0},
        useNativeDriver: false,
        friction: 7,
        tension: 60,
      }).start();
    };
    const release = (dx: number, dy: number) => {
      const card = latest.current.top;
      const dir = swipeDecision(dx, drag.current.vx, dy);
      if (dir === null || card === undefined) {
        springBack();
        return;
      }
      flying.current = true;
      const target = dir === 'left' ? -width * 1.3 : width * 1.3;
      Animated.timing(pan, {
        toValue: {x: target, y: dy},
        duration: FLY_OUT_MS,
        useNativeDriver: false,
      }).start(({finished}) => {
        flying.current = false;
        if (!finished) {
          springBack();
          return;
        }
        latest.current.onSwipe(card, dir);
      });
    };

    return {
      onStartShouldSetResponder: () => !flying.current && latest.current.top !== undefined,
      onMoveShouldSetResponder: () => !flying.current,
      onResponderGrant: (event: TouchEvent) => {
        const stamp = stampOf(event);
        const {pageX, pageY} = event.nativeEvent;
        drag.current = {startX: pageX, startY: pageY, lastX: pageX, lastTime: stamp, vx: 0};
        pan.setValue({x: 0, y: 0});
      },
      onResponderMove: (event: TouchEvent) => {
        if (flying.current) return;
        const {pageX, pageY} = event.nativeEvent;
        const stamp = stampOf(event);
        const elapsed = stamp - drag.current.lastTime;
        if (elapsed > 0) {
          drag.current.vx = (pageX - drag.current.lastX) / elapsed;
          drag.current.lastX = pageX;
          drag.current.lastTime = stamp;
        }
        pan.setValue({x: pageX - drag.current.startX, y: pageY - drag.current.startY});
      },
      onResponderRelease: (event: TouchEvent) => {
        if (flying.current) return;
        const {pageX, pageY} = event.nativeEvent;
        release(pageX - drag.current.startX, pageY - drag.current.startY);
      },
      onResponderTerminate: () => {
        flying.current = false;
        springBack();
      },
    };
  }, [pan, width]);

  const rotate = pan.x.interpolate({
    inputRange: [-width, 0, width],
    outputRange: ['-14deg', '0deg', '14deg'],
    extrapolate: 'clamp',
  });
  const opacity = pan.x.interpolate({
    inputRange: [-width * 0.9, -width * 0.5, 0, width * 0.5, width * 0.9],
    outputRange: [0, 1, 1, 1, 0],
    extrapolate: 'clamp',
  });

  const edges = cards.slice(1, 3);
  if (top === undefined) return null;

  return (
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
            />
          </View>
        ))
        .reverse()}

      <Animated.View
        testID="deck-top"
        style={[
          styles.top,
          {
            opacity,
            transform: [{translateX: pan.x}, {translateY: pan.y}, {rotate}],
          },
        ]}
        {...handlers}>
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
    </View>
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
  },
  edgeOne: {
    top: 22,
    bottom: 22,
    opacity: 0.97,
    transform: [{rotate: '1.6deg'}],
  },
  edgeTwo: {
    top: 44,
    bottom: 0,
    opacity: 0.94,
    transform: [{rotate: '-1.4deg'}],
  },
});
