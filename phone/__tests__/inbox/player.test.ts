import {UnauthorizedError} from '../../src/inbox/api';
import {createNativePlayer, unavailablePlayer} from '../../src/inbox/player';
import {makeFakeBridge} from '../../test-utils/fakeBridge';

/** A rejection shaped like the one React Native hands JS from `promise.reject("E_…", "…")`. */
function nativeError(code: string, message: string): Error {
  const error = new Error(message);
  (error as Error & {code?: string}).code = code;
  return error;
}

describe('原生播放器接缝', () => {
  const URL = 'http://10.0.2.2:8790';

  test('播原音把电脑地址、token 与证据窗口原样交给桥', async () => {
    const bridge = makeFakeBridge();
    const player = createNativePlayer(bridge, URL, 'token-a');

    await player.play({segmentId: 'seg-01', offsetMs: 2_000, durationMs: 15_000});

    expect(bridge.playEvidence).toHaveBeenCalledWith(URL, 'token-a', 'seg-01', 2_000, 15_000);
  });

  test('原生报 E_UNAUTHORIZED 时换成 UnauthorizedError，界面才能回首页重新配对', async () => {
    const bridge = makeFakeBridge();
    bridge.playEvidence.mockRejectedValueOnce(nativeError('E_UNAUTHORIZED', '需要重新配对'));
    const player = createNativePlayer(bridge, URL, 'token-a');

    await expect(
      player.play({segmentId: 'seg-01', offsetMs: 0, durationMs: 15_000}),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  test('其他原生错误原样抛出，不冒充未配对', async () => {
    const bridge = makeFakeBridge();
    bridge.playEvidence.mockRejectedValueOnce(nativeError('E_MISSING', '电脑端没有这段音频'));
    const player = createNativePlayer(bridge, URL, 'token-a');

    await expect(
      player.play({segmentId: 'seg-01', offsetMs: 0, durationMs: 15_000}),
    ).rejects.toThrow('电脑端没有这段音频');
  });

  test('没有原生模块时播放直接说明原因，停止是空操作', async () => {
    const player = unavailablePlayer('这台手机不能播放音频');
    await expect(
      player.play({segmentId: 'seg-01', offsetMs: 0, durationMs: 15_000}),
    ).rejects.toThrow('这台手机不能播放音频');
    await expect(player.stop()).resolves.toBeUndefined();
  });
});
