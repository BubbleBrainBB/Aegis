// The theme accent on the phone: the desktop window reports its theme's accent
// for light and dark (src/ui/components/RemoteAccent.tsx), and the main process
// sends it with the session list.
import type { RemoteAccent } from "./protocol";

const HEX = /^#[0-9a-f]{6}$/i;

/** What the window reported, or null when it is not two `#rrggbb` colors. */
export function parseAccent(value: unknown): RemoteAccent | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { light, dark } = value as Record<string, unknown>;
  if (typeof light !== "string" || typeof dark !== "string" || !HEX.test(light) || !HEX.test(dark)) return null;
  return { light: light.toLowerCase(), dark: dark.toLowerCase() };
}

export function sameAccent(left: RemoteAccent | null, right: RemoteAccent | null): boolean {
  return left?.light === right?.light && left?.dark === right?.dark;
}
