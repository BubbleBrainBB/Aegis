// Errors from the remote companion's startup go to the main-process log, which
// users attach to bug reports. Enough to find the cause (type, code, message,
// where it was thrown), nothing that can carry a credential.

/** Long runs of token characters with a digit in them: keys, tokens, ciphertext. Paths and identifiers keep. */
const SECRET_RUN = /[A-Za-z0-9+/=_-]{24,}/g;
const mask = (text: string) => text.replace(SECRET_RUN, (run) => (/\d/.test(run) ? "[redacted]" : run));

/** One line describing `error` for the log. */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return `non-Error value (${typeof error})`;
  const code = (error as NodeJS.ErrnoException).code;
  // JSON.parse quotes the text it read, which here is decrypted key store content.
  const message =
    error instanceof SyntaxError && /JSON/.test(error.message) ? "invalid JSON" : mask(error.message).slice(0, 200);
  const frames = (error.stack ?? "")
    .split("\n")
    .filter((line) => /^\s+at /.test(line))
    .slice(0, 3)
    .map((line) => mask(line.trim()));
  return `${error.name}${typeof code === "string" ? ` [${code}]` : ""}: ${message}${frames.length ? ` (${frames.join(" <- ")})` : ""}`;
}
