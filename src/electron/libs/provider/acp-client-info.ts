/**
 * How Aegis introduces itself in an ACP `initialize`: its own name and the
 * version of the running app (npm's in tests and harnesses, which run outside
 * Electron).
 */
function resolveAppVersion(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { app } = require('electron') as typeof import('electron');
    const version = app?.getVersion?.();
    if (version) return version;
  } catch {
    // not running under electron
  }
  return process.env.npm_package_version || '0.0.0';
}

export function aegisAcpClientInfo(): { name: string; title: string; version: string } {
  return { name: 'aegis', title: 'Aegis', version: resolveAppVersion() };
}
