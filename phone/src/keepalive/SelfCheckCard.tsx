import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {Card, PillButton} from '../recorder/components';
import {colors, fonts} from '../recorder/theme';
import type {KeepAliveStatus} from '../recorder/types';
import {eventLine, failedChecks, selfCheckSummary} from './format';

type Props = {
  keepAlive: KeepAliveStatus;
  onRunSelfCheck: () => void;
};

/** Status page block: the last self-check, the recent health events and the manual check button. */
export function SelfCheckCard({keepAlive, onRunSelfCheck}: Props) {
  const {selfCheck, events, pendingReports} = keepAlive;
  const failures = failedChecks(selfCheck.checks);
  return (
    <Card>
      <Text testID="selfcheck-summary" style={styles.summary}>
        {selfCheckSummary(selfCheck)}
      </Text>
      {selfCheck.hasResult && failures.length > 0 ? (
        <Text testID="selfcheck-failures" style={styles.failures}>
          {`未通过：${failures.join('；')}`}
        </Text>
      ) : null}
      {events.length > 0 ? (
        <View style={styles.events}>
          <Text style={styles.eventsTitle}>最近事件</Text>
          {events.map((event, index) => (
            <Text
              key={`${event.ts}-${index}`}
              testID={`keepalive-event-${index}`}
              style={styles.eventRow}>
              {eventLine(event)}
            </Text>
          ))}
        </View>
      ) : null}
      {pendingReports > 0 ? (
        <Text testID="selfcheck-pending" style={styles.pending}>
          {`待上报 ${pendingReports} 条`}
        </Text>
      ) : null}
      <PillButton testID="selfcheck-run" label="立即自查" onPress={onRunSelfCheck} />
    </Card>
  );
}

const styles = StyleSheet.create({
  summary: {
    color: colors.inkPrimary,
    fontFamily: fonts.mono,
    fontSize: 13,
  },
  failures: {
    color: colors.accentPrimary,
    fontSize: 12,
    lineHeight: 18,
  },
  events: {
    gap: 2,
  },
  eventsTitle: {
    color: colors.inkMuted,
    fontSize: 12,
  },
  eventRow: {
    color: colors.inkPrimary,
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  pending: {
    color: colors.inkMuted,
    fontSize: 12,
  },
});
