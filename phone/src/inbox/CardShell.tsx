import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {colors, fonts, radii, spacing} from '../recorder/theme';
import {CardHtml} from './CardHtml';
import {cardWhen, evidenceLabel, feedbackLabel, templateAccent, templateLabel} from './format';
import {themePalette, type ThemeManifest} from './themeVars';
import type {Card, Evidence, FeedbackValue} from './types';

/** Short test ids for the three footer links: fb-useful-c-01, fb-not-useful-c-01, fb-dont-c-01. */
const FEEDBACK_TEST_IDS: Record<FeedbackValue, string> = {
  useful: 'useful',
  not_useful: 'not-useful',
  dont_show_again: 'dont',
};

type Props = {
  card: Card;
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

/**
 * Native shell of a card (design/index.html `.card`): template marker top-left, time top-right,
 * the Agent's HTML in the middle, and the fixed footer with 听原音 plus the three feedbacks.
 */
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
  const palette = themePalette(theme);
  const accent =
    templateAccent(card.template) === 'accent2'
      ? palette?.accent2 ?? colors.accentSecondary
      : templateAccent(card.template) === 'accent3'
        ? palette?.accent3 ?? colors.accentTertiary
        : palette?.accent ?? colors.accentPrimary;
  const paper = palette?.paperRaised ?? colors.paperRaised;
  const ink = palette?.ink ?? colors.inkPrimary;
  const muted = palette?.muted ?? colors.inkMuted;
  const line = palette?.line ?? colors.borderSubtle;
  const firstEvidence = card.evidence[0];

  return (
    <View testID={testID} style={[styles.card, {backgroundColor: paper}, fill && styles.fill]}>
      <View style={styles.header}>
        <View style={[styles.marker, {backgroundColor: accent}]} />
        <Text style={[styles.templateName, {color: muted}]}>{templateLabel(card.template)}</Text>
        <Text style={[styles.when, {color: muted}]}>{cardWhen(card)}</Text>
      </View>

      {compact ? (
        <Text numberOfLines={2} style={[styles.compactTitle, {color: ink}]}>
          {card.title}
        </Text>
      ) : (
        <>
          <View testID={`body-${card.id}`} style={styles.body}>
            <CardHtml card={card} theme={theme} testID={`html-${card.id}`} />
          </View>

          <View style={[styles.footer, {borderTopColor: line}]}>
            <Pressable
              testID={`play-${card.id}`}
              accessibilityRole="button"
              disabled={firstEvidence === undefined}
              onPress={() => {
                if (firstEvidence !== undefined) onPlay(firstEvidence);
              }}
              style={[styles.play, {backgroundColor: playing ? muted : accent}]}>
              <Text style={[styles.playText, {color: paper}]}>{playing ? '停止' : '听原音'}</Text>
            </Pressable>
            <Text style={[styles.evidence, {color: muted}]}>{evidenceLabel(card)}</Text>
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
                    <Text
                      style={[
                        styles.feedbackLink,
                        {color: active ? muted : accent},
                        active && styles.feedbackLinkDone,
                      ]}>
                      {feedbackLabel(value)}
                    </Text>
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
    borderRadius: radii.card,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    gap: spacing.sm,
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
  templateName: {
    fontFamily: fonts.mono,
    fontSize: 11,
  },
  when: {
    marginLeft: 'auto',
    fontFamily: fonts.mono,
    fontSize: 11,
  },
  compactTitle: {
    fontFamily: fonts.serif,
    fontSize: 16,
    fontWeight: '600',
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
    gap: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
  },
  play: {
    height: 30,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playText: {
    fontSize: 12,
    fontWeight: '600',
  },
  evidence: {
    fontFamily: fonts.mono,
    fontSize: 11,
  },
  feedbackRow: {
    marginLeft: 'auto',
    flexDirection: 'row',
    gap: spacing.sm,
  },
  feedbackLink: {
    fontSize: 12,
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
  feedbackLinkDone: {
    textDecorationLine: 'none',
  },
});
