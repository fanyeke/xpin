/**
 * Native shell of a card (design/index.html `.card`): template marker top-left, time top-right,
 * the Agent's HTML in the middle, and the fixed footer with 听原音 plus the three feedbacks.
 *
 * Everything except the body is native: a card can never draw its own controls, and the shell
 * stays identical across the deck, the feed and the desktop grid.
 */

import React from 'react';
import {Pressable, StyleSheet, View} from 'react-native';
import {CardHtml} from '../inbox/CardHtml';
import {cardWhen, evidenceLabel, feedbackLabel, templateAccent, templateLabel} from '../inbox/format';
import type {ThemeManifest} from '../inbox/themeVars';
import type {Card, Evidence, FeedbackValue} from '../inbox/types';
import {Icon} from './Icon';
import {Mono, Sans, Serif} from './text';
import {useTheme} from './theme';
import {radii, shadows, spacing} from './tokens';

/** Short test ids for the three footer links: fb-useful-c-01, fb-not-useful-c-01, fb-dont-c-01. */
const FEEDBACK_TEST_IDS: Record<FeedbackValue, string> = {
  useful: 'useful',
  not_useful: 'not-useful',
  dont_show_again: 'dont',
};

type Props = {
  card: Card;
  /** Only used to style the WebView body; the native chrome reads the theme context. */
  theme: ThemeManifest | null;
  feedback: FeedbackValue | null;
  playing: boolean;
  onPlay: (evidence: Evidence) => void;
  onFeedback: (value: FeedbackValue) => void;
  /** Back cards of the deck only show the template marker and the title. */
  compact?: boolean;
  /** Fill the height of a parent that has one (the deck's top card); without it the card hugs its content. */
  fill?: boolean;
  testID?: string;
};

export function CardShell({
  card,
  theme,
  feedback,
  playing,
  onPlay,
  onFeedback,
  compact = false,
  fill = false,
  testID,
}: Props) {
  const tokens = useTheme();
  const accentKey = templateAccent(card.template);
  const accent =
    accentKey === 'accent2'
      ? tokens.accent2
      : accentKey === 'accent3'
        ? tokens.accent3
        : tokens.accent;
  const firstEvidence = card.evidence[0];

  return (
    <View
      testID={testID}
      style={[
        styles.card,
        {backgroundColor: tokens.card, borderRadius: radii.card},
        shadows.card,
        fill && styles.fill,
      ]}>
      <View style={styles.header}>
        <View style={[styles.marker, {backgroundColor: accent}]} />
        <Mono size={11} color={tokens.muted}>
          {templateLabel(card.template)}
        </Mono>
        <Mono size={11} color={tokens.muted} style={styles.when}>
          {cardWhen(card)}
        </Mono>
      </View>

      {compact ? (
        <Serif
          role="heading"
          size={15}
          color={tokens.ink}
          numberOfLines={1}
          style={styles.compactTitle}>
          {card.title}
        </Serif>
      ) : (
        <>
          <View testID={`body-${card.id}`} style={styles.body}>
            <CardHtml card={card} theme={theme} testID={`html-${card.id}`} />
          </View>

          <View style={[styles.footer, {borderTopColor: tokens.line}]}>
            <Pressable
              testID={`play-${card.id}`}
              accessibilityRole="button"
              accessibilityLabel={playing ? '停止' : '听原音'}
              disabled={firstEvidence === undefined}
              onPress={() => {
                if (firstEvidence !== undefined) onPlay(firstEvidence);
              }}
              style={[
                styles.play,
                {backgroundColor: playing ? tokens.muted : accent, borderRadius: radii.pill},
              ]}>
              <Icon
                name={playing ? 'square' : 'play'}
                size={10}
                color={tokens.paper}
                strokeWidth={2}
              />
              <Sans size={11} bold color={tokens.paper}>
                {playing ? '停止' : '听原音'}
              </Sans>
            </Pressable>
            <Mono size={11} color={tokens.muted} numberOfLines={1} style={styles.evidence}>
              {evidenceLabel(card)}
            </Mono>
            <View style={styles.feedbackRow}>
              {(['useful', 'not_useful', 'dont_show_again'] as FeedbackValue[]).map(value => {
                const active = feedback === value;
                return (
                  <Pressable
                    key={value}
                    testID={`fb-${FEEDBACK_TEST_IDS[value]}-${card.id}`}
                    accessibilityRole="button"
                    accessibilityState={{selected: active}}
                    onPress={() => {
                      onFeedback(value);
                    }}>
                    <Sans
                      role="caption"
                      bold
                      color={active ? tokens.muted : accent}
                      style={active ? styles.feedbackLinkDone : styles.feedbackLink}>
                      {feedbackLabel(value)}
                    </Sans>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    paddingHorizontal: 18,
    paddingTop: spacing.md,
    paddingBottom: 14,
    gap: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  marker: {
    width: 8,
    height: 8,
    borderRadius: radii.pill,
  },
  when: {
    marginLeft: 'auto',
  },
  compactTitle: {
    // The back cards of the deck only show one line under the marker row.
    paddingBottom: 2,
  },
  fill: {
    flex: 1,
  },
  // `flex: 1` puts the basis at 0, which collapses the body inside a card that hugs its content
  // (the feed); growing from the measured WebView height keeps both layouts intact.
  body: {
    flexGrow: 1,
    flexShrink: 1,
    overflow: 'hidden',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 'auto',
    paddingTop: 10,
    borderTopWidth: 1,
  },
  play: {
    height: 28,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  evidence: {
    flexShrink: 1,
  },
  feedbackRow: {
    marginLeft: 'auto',
    flexDirection: 'row',
    gap: 12,
  },
  feedbackLink: {
    textDecorationLine: 'underline',
  },
  feedbackLinkDone: {
    textDecorationLine: 'none',
  },
});
