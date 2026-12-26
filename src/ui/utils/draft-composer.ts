import type { DirectoryReference } from '../../shared/directory-references';
import type { Attachment } from '../types';

/**
 * What a conversation's composer holds and has not sent. Every conversation
 * (a task, the main bot's, a named bot's own, a draft not started yet) keeps
 * its own, by its session id, so switching to another one and back keeps what
 * was typed (and attached) there without it showing up anywhere else. Two
 * tasks of one bot, or on one agent, are two conversations.
 *
 * Kept in memory only, for as long as the window lives: nothing is written to
 * disk, and a reload starts with empty composers.
 */
export interface DraftComposerContent {
  prompt: string;
  attachments: Attachment[];
  directoryReferences?: DirectoryReference[];
}

/** The New Task page: one composer with no conversation behind it yet. */
export const NEW_TASK_DRAFT = '__new-task__';

const saved = new Map<string, DraftComposerContent>();

function isEmpty(content: DraftComposerContent): boolean {
  return !content.prompt && content.attachments.length === 0 && !content.directoryReferences?.length;
}

export function saveDraftComposer(draftId: string, content: DraftComposerContent) {
  if (isEmpty(content)) saved.delete(draftId);
  else saved.set(draftId, { ...content, attachments: [...content.attachments] });
}

/** The conversation's unsent content; it stays kept until saved over or cleared. */
export function readDraftComposer(draftId: string | null | undefined): DraftComposerContent | undefined {
  return draftId ? saved.get(draftId) : undefined;
}

export function clearDraftComposer(draftId: string) {
  saved.delete(draftId);
}

function sameItems<T>(a: readonly T[] = [], b: readonly T[] = []): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

/** The same text, the same files and the same folders. */
export function sameDraftComposer(a: DraftComposerContent, b: DraftComposerContent): boolean {
  return a.prompt === b.prompt
    && sameItems(a.attachments, b.attachments)
    && sameItems(a.directoryReferences, b.directoryReferences);
}

const showing = new Map<string, Set<(sent: DraftComposerContent) => void>>();

/** A composer on screen for this conversation hears when a message of it went out from elsewhere. */
export function watchSentDraftComposer(draftId: string, onSent: (sent: DraftComposerContent) => void): () => void {
  const watchers = showing.get(draftId) ?? new Set();
  watchers.add(onSent);
  showing.set(draftId, watchers);
  return () => {
    watchers.delete(onSent);
    if (watchers.size === 0 && showing.get(draftId) === watchers) showing.delete(draftId);
  };
}

/**
 * A message went out after the composer it was sent from had moved on to
 * another conversation (or was gone). Only the sending conversation's copy
 * goes, and only while it is still the message that was sent: anything typed
 * there since stays, and no other conversation is touched.
 */
export function draftComposerSent(draftId: string, sent: DraftComposerContent) {
  const kept = saved.get(draftId);
  if (kept && sameDraftComposer(kept, sent)) saved.delete(draftId);
  for (const onSent of [...(showing.get(draftId) ?? [])]) onSent(sent);
}

/** The conversation's unsent content, handed over once. */
export function takeDraftComposer(draftId: string): DraftComposerContent | undefined {
  const content = saved.get(draftId);
  saved.delete(draftId);
  return content;
}
