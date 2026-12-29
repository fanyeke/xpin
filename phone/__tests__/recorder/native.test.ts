import {mapStatusPayload} from '../../src/recorder/native';

describe('原生状态映射', () => {
  test('把原生负载映射为领域状态，未知电量用 null', () => {
    expect(
      mapStatusPayload({
        state: 'paused',
        pauseReason: 'call',
        todayRecordedMs: 1_000,
        pendingUploads: 2,
        uploadedCount: 1,
        batteryPct: -1,
        needsPairing: false,
        recentGaps: [],
      }),
    ).toEqual({
      state: 'paused',
      pauseReason: 'call',
      todayRecordedMs: 1_000,
      pendingUploads: 2,
      uploadedCount: 1,
      batteryPct: null,
      needsPairing: false,
      recentGaps: [],
    });
  });

  test('缺口事件只接受已知原因，未知原因和坏数据会被丢掉', () => {
    const status = mapStatusPayload({
      state: 'recording',
      pauseReason: '',
      todayRecordedMs: 0,
      pendingUploads: 0,
      uploadedCount: 0,
      batteryPct: 50,
      needsPairing: true,
      recentGaps: [
        {startedAtMs: 1_000, endedAtMs: 5_000, reason: 'call'},
        {startedAtMs: 5_000, endedAtMs: 9_000, reason: 'nope'},
        {startedAtMs: Number.NaN, endedAtMs: 9_000, reason: 'silent'},
        {startedAtMs: 9_000, endedAtMs: 12_000, reason: 'silent'},
      ],
    });

    expect(status.needsPairing).toBe(true);
    expect(status.recentGaps).toEqual([
      {startedAtMs: 1_000, endedAtMs: 5_000, reason: 'call'},
      {startedAtMs: 9_000, endedAtMs: 12_000, reason: 'silent'},
    ]);
  });

  test('未知状态或未知暂停原因降级为安全值', () => {
    const status = mapStatusPayload({
      state: 'weird',
      pauseReason: 'nope',
      todayRecordedMs: 0,
      pendingUploads: 0,
      uploadedCount: 0,
      batteryPct: 42,
      needsPairing: false,
      recentGaps: [],
    });

    expect(status.state).toBe('idle');
    expect(status.pauseReason).toBeNull();
    expect(status.batteryPct).toBe(42);
  });

  test('停止状态丢弃暂停原因', () => {
    const status = mapStatusPayload({
      state: 'recording',
      pauseReason: 'pause',
      todayRecordedMs: 0,
      pendingUploads: 0,
      uploadedCount: 0,
      batteryPct: 100,
      needsPairing: false,
      recentGaps: [],
    });

    expect(status.state).toBe('recording');
    expect(status.pauseReason).toBeNull();
  });
});
