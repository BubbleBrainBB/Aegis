import { performance } from 'node:perf_hooks';

// Launch timing marks, printed only with AEGIS_STARTUP_TRACE=1. Times are
// milliseconds since the process started (Node's performance time origin).
const enabled = process.env.AEGIS_STARTUP_TRACE === '1';

export function startupMark(label: string): void {
  if (enabled) console.log(`[startup] ${performance.now().toFixed(0)}ms ${label}`);
}
