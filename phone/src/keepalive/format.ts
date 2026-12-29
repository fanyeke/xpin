import type {
  HealthEventType,
  HealthEventView,
  SelfCheckCheck,
  SelfCheckSnapshot,
} from '../recorder/types';

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Local wall clock `HH:MM` for a timestamp; invalid input shows a dash instead of a wrong time. */
export function formatClock(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) {
    return '—';
  }
  const date = new Date(ts);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** `上次自查 07:12 · 4/5 正常`, or `还没自查过` before the first check. */
export function selfCheckSummary(snapshot: SelfCheckSnapshot): string {
  if (!snapshot.hasResult) {
    return '还没自查过';
  }
  return `上次自查 ${formatClock(snapshot.ts)} · ${snapshot.passed}/${snapshot.total} 正常`;
}

export function healthEventLabel(type: HealthEventType): string {
  switch (type) {
    case 'killed':
      return '进程被杀';
    case 'booted':
      return '开机';
    case 'gap':
      return '缺口';
    case 'selfcheck':
    default:
      return '自查';
  }
}

/** One status page line: `07:03 进程被杀`, `07:12 自查正常`. */
export function eventLine(event: HealthEventView): string {
  if (event.type === 'selfcheck') {
    return `${formatClock(event.ts)} ${event.ok ? '自查正常' : '自查异常'}`;
  }
  return `${formatClock(event.ts)} ${healthEventLabel(event.type)}`;
}

/** Chinese wording for a failing check, matching `SelfCheckNotifier.failureLabel` on Android. */
export function checkLabel(check: string): string {
  switch (check) {
    case 'service':
      return '前台服务没在运行';
    case 'notification':
      return '常驻通知不在通知栏';
    case 'battery_optimization':
      return '未加入电池优化白名单';
    case 'recent_segment':
      return '20 分钟没有写新分段';
    case 'battery':
      return '电量偏低';
    default:
      return check;
  }
}

export function failedChecks(checks: SelfCheckCheck[]): string[] {
  return checks.filter(check => !check.passed).map(check => checkLabel(check.name));
}
