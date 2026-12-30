import React from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {CardShell} from '../ui/CardShell';
import {Sans} from '../ui/text';
import {useTheme} from '../ui/theme';
import {spacing} from '../ui/tokens';
import {feedbackLabel} from './format';
import type {ThemeManifest} from './themeVars';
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
  const tokens = useTheme();

  return (
    <ScrollView
      testID="inbox-feed"
      contentContainerStyle={styles.list}
      showsVerticalScrollIndicator={false}>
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
              <Sans role="label" size={11} color={tokens.muted} align="right">
                {`已记下 · ${feedbackLabel(feedback)}`}
              </Sans>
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
});
