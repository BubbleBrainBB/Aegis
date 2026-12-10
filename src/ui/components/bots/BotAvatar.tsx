import type { CSSProperties } from 'react';
import { BOT_AVATAR_COLOR_VALUES, BOT_AVATAR_RADII, type BotAvatarColor, type BotAvatarShape } from '../../../shared/bots';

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
  const eye = { width: size * 0.15, height: size * 0.27 };
  return (
    <span
      aria-hidden="true"
      data-bot-avatar={`${shape}:${color}`}
      className={`inline-flex shrink-0 items-center justify-center ${className}`}
      style={{ width: size, height: size, gap: size * 0.14, borderRadius: BOT_AVATAR_RADII[shape], background: BOT_AVATAR_COLOR_VALUES[color], ...style }}
    >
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
