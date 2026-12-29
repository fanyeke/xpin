import type {RecorderStatus} from './types';

export type ControlEnabled = {
  start: boolean;
  pause: boolean;
  resume: boolean;
  stop: boolean;
};

export function controlEnabled(
  status: RecorderStatus,
  microphoneGranted: boolean,
): ControlEnabled {
  switch (status.state) {
    case 'recording':
      return {start: false, pause: true, resume: false, stop: true};
    case 'paused':
      return {start: false, pause: false, resume: true, stop: true};
    case 'stopped':
    case 'idle':
    default:
      return {
        start: microphoneGranted,
        pause: false,
        resume: false,
        stop: false,
      };
  }
}
