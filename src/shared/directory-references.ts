/** A live folder on this computer. Never an attachment snapshot or an access grant. */
export interface DirectoryReference {
  id: string;
  name: string;
  path: string;
  origin: 'local';
}

/** Transient composer hint. Never stored on the reference or sent to the agent. */
export interface DirectorySummary {
  files: number;
  folders: number;
  truncated: boolean;
}

export const REMOTE_DIRECTORY_ERROR = 'A task on another Mac cannot read folders on this Mac. Attach individual files instead.';

export function mergeDirectoryReferences(refs: DirectoryReference[]): DirectoryReference[] {
  return [...new Map(refs.map(ref => [ref.path, ref])).values()];
}

/** Only add paths after the execution host has been resolved. Preserve the displayed prompt. */
export function withDirectoryReferences(prompt: string, refs?: DirectoryReference[]): string {
  if (!refs?.length) return prompt;
  const paths = mergeDirectoryReferences(refs).map(ref => ref.path);
  return [
    prompt,
    'Local folders referenced by the user (inspect as needed within existing permissions):\n' + JSON.stringify(paths),
  ].filter(Boolean).join('\n\n');
}
