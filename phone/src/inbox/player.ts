/**
 * Evidence playback. The Kotlin side downloads the slice `{server}/v1/audio/{segmentId}` with a
 * `Range` header derived from `offsetMs` / `durationMs` and plays the local copy, so this layer only
 * hands over what to play and reports whether a card is currently playing.
 */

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
    play: request =>
      bridge.playEvidence(
        serverUrl,
        token,
        request.segmentId,
        request.offsetMs,
        request.durationMs,
      ),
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
