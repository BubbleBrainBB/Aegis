import { BOT_AVATAR_COLOR_VALUES, BOT_AVATAR_RADII, type BotAvatarColor, type BotAvatarShape } from '../../../shared/bots';

/** A bot's face: one solid shape in one color, with two eyes. */
export function BotAvatar({ shape, color, size = 16, className = '' }: {
  shape: BotAvatarShape;
  color: BotAvatarColor;
  size?: number;
  className?: string;
}) {
  const eye = { width: size * 0.15, height: size * 0.27 };
  return (
    <span
      aria-hidden="true"
      data-bot-avatar={`${shape}:${color}`}
      className={`inline-flex shrink-0 items-center justify-center ${className}`}
      style={{ width: size, height: size, gap: size * 0.14, borderRadius: BOT_AVATAR_RADII[shape], background: BOT_AVATAR_COLOR_VALUES[color] }}
    >
      <i className="rounded-full bg-white" style={eye} />
      <i className="rounded-full bg-white" style={eye} />
    </span>
  );
}
