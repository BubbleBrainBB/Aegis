// Errors from the remote companion's startup go to the main-process log, which
// users attach to bug reports. Enough to find the cause (type, code, message,
// where it was thrown), nothing that can carry a credential.

/** Long runs of token characters with a digit in them: keys, tokens, ciphertext. Paths and identifiers keep. */
const SECRET_RUN = /[A-Za-z0-9+/=_-]{24,}/g;
const mask = (text: string) => text.replace(SECRET_RUN, (run) => (/\d/.test(run) ? "[redacted]" : run));

/**
 * The "at ..." lines of the stack, read only after the message: the stack
 * starts with the message, which can span lines that look like frames (a JSON
 * parse error quotes the text it read). A stack whose first line is not the
 * whole message gives no frames.
 */
function stackFrames(error: Error): string[] {
  const stack = error.stack ?? "";
  let rest: string;
  if (!error.message) {
    const newline = stack.indexOf("\n");
    rest = newline < 0 ? "" : stack.slice(newline + 1);
  } else {
    const at = stack.indexOf(error.message);
    const end = at + error.message.length;
    // The whole message, ending the header: a message shortened after the
    // stack was made would otherwise leave the rest of the old one in `rest`.
    if (at < 0 || stack.slice(0, at).includes("\n") || (end < stack.length && stack[end] !== "\n")) return [];
    rest = stack.slice(end);
  }
  return rest.split("\n").filter((line) => /^\s+at /.test(line));
}

/** One line describing `error` for the log. */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return `non-Error value (${typeof error})`;
  const code = (error as NodeJS.ErrnoException).code;
  // JSON.parse quotes the text it read, which here is decrypted key store content.
  const message =
    error instanceof SyntaxError && /JSON/.test(error.message) ? "invalid JSON" : mask(error.message).slice(0, 200);
  const frames = stackFrames(error)
    .slice(0, 3)
    .map((line) => mask(line.trim()));
  return `${error.name}${typeof code === "string" ? ` [${code}]` : ""}: ${message}${frames.length ? ` (${frames.join(" <- ")})` : ""}`;
}
