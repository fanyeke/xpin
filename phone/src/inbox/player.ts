/**
 * Evidence playback. The Kotlin side downloads the slice `{server}/v1/audio/{segmentId}` with a
 * `Range` header derived from `offsetMs` / `durationMs` and plays the local copy, so this layer only
 * hands over what to play and reports whether a card is currently playing.
 */

import {UnauthorizedError} from './api';

export type PlayRequest = {
  segmentId: string;
  offsetMs: number;
  durationMs: number;
};

export type AudioState = {
  state: 'idle' | 'playing' | 'stopped' | 'error';
  segmentId?: string;
  message?: string;
};

export interface AudioPlayer {
  play(request: PlayRequest): Promise<void>;
  stop(): Promise<void>;
  onState(listener: (state: AudioState) => void): () => void;
}

/** Native methods the recorder bridge exposes for playback. */
export interface AudioBridge {
  playEvidence(
    serverUrl: string,
    token: string,
    segmentId: string,
    offsetMs: number,
    durationMs: number,
  ): Promise<void>;
  stopAudio(): Promise<void>;
  onAudioState(listener: (state: AudioState) => void): () => void;
}

export function createNativePlayer(bridge: AudioBridge, serverUrl: string, token: string): AudioPlayer {
  return {
    play: async request => {
      try {
        await bridge.playEvidence(
          serverUrl,
          token,
          request.segmentId,
          request.offsetMs,
          request.durationMs,
        );
      } catch (error) {
        // The native slice client rejects with `E_UNAUTHORIZED` when the computer refused the
        // token; turn it into the same error the HTTP client throws so the screen re-pairs.
        if ((error as {code?: string} | null)?.code === 'E_UNAUTHORIZED') {
          throw new UnauthorizedError('需要重新配对');
        }
        throw error;
      }
    },
    stop: () => bridge.stopAudio(),
    onState: listener => bridge.onAudioState(listener),
  };
}

/** Player used when the native module is missing: every action reports that it cannot play. */
export function unavailablePlayer(reason = '这台手机不能播放音频'): AudioPlayer {
  return {
    play: async () => {
      throw new Error(reason);
    },
    stop: async () => {},
    onState: () => () => {},
  };
}
