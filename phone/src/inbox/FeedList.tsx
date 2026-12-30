import React from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';
import {colors, spacing} from '../recorder/theme';
import {CardShell} from '../ui/CardShell';
import {feedbackLabel} from './format';
import {themePalette, type ThemeManifest} from './themeVars';
import type {Card, Evidence, FeedbackValue} from './types';

type Props = {
  entries: Array<{card: Card; feedback: FeedbackValue | null}>;
  theme: ThemeManifest | null;
  playingId: string | null;
  onPlay: (card: Card, evidence: Evidence) => void;
  onFeedback: (card: Card, value: FeedbackValue) => void;
};

/** Feed view (design/index.html #p3): the same cards in one column, answered ones greyed out. */
export function FeedList({entries, theme, playingId, onPlay, onFeedback}: Props) {
  const palette = themePalette(theme);

  return (
    <ScrollView testID="inbox-feed" contentContainerStyle={styles.list}>
      {entries.map(({card, feedback}) => {
        const answered = feedback !== null;
        return (
          <View
            key={card.id}
            testID={`feed-card-${card.id}`}
            style={[styles.row, answered && styles.answered]}>
            <CardShell
              card={card}
              theme={theme}
              feedback={feedback}
              playing={playingId === card.id}
              onPlay={evidence => {
                onPlay(card, evidence);
              }}
              onFeedback={value => {
                onFeedback(card, value);
              }}
            />
            {answered ? (
              <Text style={[styles.answeredLabel, {color: palette?.muted ?? colors.inkMuted}]}>
                {`已记下 · ${feedbackLabel(feedback)}`}
              </Text>
            ) : null}
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  list: {
    gap: spacing.md,
    paddingBottom: spacing.lg,
  },
  row: {
    gap: spacing.xs,
  },
  answered: {
    opacity: 0.55,
  },
  answeredLabel: {
    fontSize: 11,
    textAlign: 'right',
  },
});
