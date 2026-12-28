import { opensTurn } from '../../shared/turn-boundary';
import type { StreamMessage } from '../../shared/types';
import { pictureKey, type TaskPicture } from '../../shared/remote/pictures';

/** A main-bot reply can reuse a prior report without calling a tool. Only
 * explicit references can supply a route. Never guess from a basename. */
export function pictureScopes(messages: StreamMessage[], mainBot = false) {
  const scopes = new Map<number, TaskPicture[]>();
  const identities = new Map<string, string>();
  let inherited: TaskPicture[] | undefined;
  let report: TaskPicture[] | undefined;
  messages.forEach((message, index) => {
    if (index === 0 || opensTurn(message)) {
      const direct = message.reportPictures ?? (message.reportSources?.length ? [] : undefined);
      if (mainBot && direct) {
        inherited ??= [];
        if (direct.length) {
          const recent = new Map(inherited.map(p => [p.path, p]));
          for (const p of direct) {
            if (!p.path) continue;
            const key = pictureKey(p);
            const prior = identities.get(p.path);
            recent.delete(p.path);
            if (prior === undefined || prior === key) {
              recent.set(p.path, p);
              identities.set(p.path, key);
            } else {
              identities.set(p.path, ''); // ambiguous, even if one entry ages out
            }
          }
          inherited = [...recent.values()].slice(-40);
        }
      }
      // Never inherit into an explicit delivery. A bound get_task result
      // takes precedence over the prior context for its own turn.
      const delivery = message.type === 'user_prompt' && message.workflowPrompt;
      report = delivery || message.reportPictures === null || direct?.length ? direct : inherited ?? direct;
    }
    const pictures = report ?? message.remotePictures;
    if (pictures) scopes.set(index, pictures);
  });
  return scopes;
}
