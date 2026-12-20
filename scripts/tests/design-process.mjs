import { once } from 'node:events';

// Wait for Electron to close before the caller removes its Chromium profile.
// The timeout still fails the test, even if the process then exits cleanly.
export async function waitForDesignExit(child, timeoutMs, label) {
  let escalation;
  const timer = setTimeout(() => {
    console.error(label + ' timed out');
    child.kill('SIGTERM');
    escalation = setTimeout(() => child.kill('SIGKILL'), 5000);
  }, timeoutMs);
  try {
    const [code, signal] = await once(child, 'close');
    if (escalation) throw new Error(label + ' timed out');
    if (code !== 0) throw new Error(label + ' exited with ' + (signal ?? code));
  } finally {
    clearTimeout(timer);
    clearTimeout(escalation);
  }
}
