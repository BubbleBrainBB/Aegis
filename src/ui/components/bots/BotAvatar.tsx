import type { CSSProperties } from 'react';
import { BOT_AVATAR_COLOR_VALUES, type BotAvatarColor, type BotAvatarShape } from '../../../shared/bots';

// A CSS radius for the original faces, or a path and the top of the eyes in a 100 × 100 viewBox.
const OUTLINES: Record<BotAvatarShape, string | { path: string; eyeY: number }> = {
  circle: '50%',
  squircle: '34%',
  blob: '58% 42% 52% 48% / 46% 56% 44% 54%',
  egg: '50% 50% 50% 50% / 62% 62% 38% 38%',
  diamond: {
    path: 'M39 6 Q50 -3 61 6 L94 39 Q103 50 94 61 L61 94 Q50 103 39 94 L6 61 Q-3 50 6 39Z',
    eyeY: 36.5,
  },
  ghost: {
    path: 'M8 47 C8 -10 92 -10 92 47 L92 89 Q92 101 82 95 L71 86 Q68 83 65 86 L56 95 Q50 100 44 95 L35 86 Q32 83 29 86 L18 95 Q8 101 8 89Z',
    eyeY: 33.5,
  },
  petal: {
    path: 'M29 17 C32 -4 68 -4 71 17 C93 10 108 38 92 52 C107 70 89 96 70 86 C61 105 34 104 29 86 C6 94 -6 66 9 52 C-8 35 9 9 29 17Z',
    eyeY: 37.5,
  },
  cat: {
    path: 'M5 51 Q5 27 9 9 Q10 3 16 6 L35 20 Q49 16 65 20 L84 6 Q90 3 91 9 Q95 27 95 51 C99 80 80 94 50 94 C20 94 1 80 5 51Z',
    eyeY: 41.5,
  },
};

/** The picker shows the same silhouette in one ink, without the eyes. */
export function BotShapeIcon({ shape }: { shape: BotAvatarShape }) {
  const outline = OUTLINES[shape];
  return typeof outline === 'string' ? (
    <span className="block h-full w-full bg-current" style={{ borderRadius: outline }} />
  ) : (
    <svg className="block h-full w-full" viewBox="0 0 100 100" aria-hidden="true">
      <path fill="currentColor" d={outline.path} />
    </svg>
  );
}

/** A bot's face: one solid shape in one color, with two eyes. */
export function BotAvatar({ shape, color, size = 16, className = '' }: {
  shape: BotAvatarShape;
  color: BotAvatarColor;
  size?: number;
  className?: string;
}) {
  return <BotHead shape={shape} color={color} size={size} className={className} />;
}

function BotHead({ shape, color, size, className = '', style }: {
  shape: BotAvatarShape;
  color: BotAvatarColor;
  size: number;
  className?: string;
  style?: CSSProperties;
}) {
  const outline = OUTLINES[shape];
  const ink = BOT_AVATAR_COLOR_VALUES[color];
  // Keep both eyes in the same flex layout and move them together from the centered position.
  const eye: CSSProperties = { width: size * 0.15, height: size * 0.27 };
  if (typeof outline !== 'string') {
    eye.position = 'relative';
    eye.top = `${outline.eyeY - 36.5}%`;
  }
  return (
    <span
      aria-hidden="true"
      data-bot-avatar={`${shape}:${color}`}
      className={`inline-flex shrink-0 items-center justify-center ${className}`}
      style={{
        width: size,
        height: size,
        gap: size * 0.14,
        ...(typeof outline === 'string' ? { borderRadius: outline, background: ink } : { position: 'relative', color: ink }),
        ...style,
      }}
    >
      {typeof outline !== 'string' && (
        <span className="absolute inset-0">
          <BotShapeIcon shape={shape} />
        </span>
      )}
      <i className="rounded-full bg-white" style={eye} />
      <i className="rounded-full bg-white" style={eye} />
    </span>
  );
}

const TILT_SECONDS = 3;
const GOLDEN_STEP = 0.6180339887;

/**
 * How far into the 3s tilt a bot starts, by its place in the list, so no two
 * heads lean together however many bots there are: each place steps on by the
 * golden ratio of the cycle, which never comes back to a point it has used
 * and keeps neighbours well apart (places 0-3 start at 0s, 1.85s, 0.71s, 2.56s).
 */
export function botTiltDelay(order: number): string {
  const into = ((Math.max(0, Math.floor(order)) * GOLDEN_STEP) % 1) * TILT_SECONDS;
  return into === 0 ? '0s' : `-${into.toFixed(3)}s`;
}

/**
 * A bot's face in the sidebar, saying what the bot is doing without a word:
 * the head tilts every three seconds while work of its runs, and an amber
 * dot hangs at its lower right while something waits on you. With motion
 * reduced the head keeps still and a ring stands for the tilt (bot-face.css).
 * Hidden from screen readers: the row it is on names the state.
 */
export function BotFace({ shape, color, size = 24, working = false, waiting = false, order = 0 }: {
  shape: BotAvatarShape;
  color: BotAvatarColor;
  /** 24 on a bot's row, 20 beside the folded Bots heading. */
  size?: 24 | 20;
  working?: boolean;
  waiting?: boolean;
  /** Where the bot stands among the others; staggers the tilt. */
  order?: number;
}) {
  return (
    <span
      aria-hidden="true"
      className="bot-face"
      data-bot-face
      data-size={size === 20 ? 'sm' : undefined}
      data-working={working ? '' : undefined}
      data-waiting={waiting ? '' : undefined}
      style={{ width: size, height: size }}
    >
      <span className="bot-face-cut">
        <BotHead
          shape={shape}
          color={color}
          size={size}
          className={working ? 'bot-head-working' : ''}
          style={working ? ({ '--bot-head-delay': botTiltDelay(order) } as CSSProperties) : undefined}
        />
      </span>
      {waiting ? <b className="bot-face-mark bot-face-waiting" data-bot-face-waiting /> : null}
      {working ? <b className="bot-face-mark bot-face-working" data-bot-face-working /> : null}
    </span>
  );
}
