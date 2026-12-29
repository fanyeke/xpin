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
      }),
    ).toEqual({
      state: 'paused',
      pauseReason: 'call',
      todayRecordedMs: 1_000,
      pendingUploads: 2,
      uploadedCount: 1,
      batteryPct: null,
    });
  });

  test('未知状态或未知暂停原因降级为安全值', () => {
    const status = mapStatusPayload({
      state: 'weird',
      pauseReason: 'nope',
      todayRecordedMs: 0,
      pendingUploads: 0,
      uploadedCount: 0,
      batteryPct: 42,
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
    });

    expect(status.state).toBe('recording');
    expect(status.pauseReason).toBeNull();
  });
});
