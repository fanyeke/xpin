import type {GapReason, RecorderStatus} from './types';

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
}

export function statusLabel(status: RecorderStatus): string {
  switch (status.state) {
    case 'recording':
      return '录音中';
    case 'paused':
      return status.pauseReason === 'call' ? '来电暂停' : '已暂停';
    case 'stopped':
      return '已停止';
    default:
      return '未录音';
  }
}

export function gapReasonLabel(reason: GapReason): string {
  switch (reason) {
    case 'pause':
      return '手动暂停';
    case 'call':
      return '来电';
    case 'focus-loss':
      return '焦点丢失';
    case 'app-killed':
      return '进程被杀';
    case 'silent':
      return '安静无语音';
    default:
      return '缺口';
  }
}
