// What a run that may only look is allowed to run in a shell: commands that
// read, by an allow-list. Decided here from the command's own words, never by
// asking the model. Anything not listed is refused, and so is anything that
// could write, run something else or send something on the way.

export const READ_ONLY_COMMAND_REFUSAL = 'This run can only read. Say what should be done as a next step instead.';

type Rule = {
  /** Subcommand words that must come first, each alternative a list of words; absent: the program alone is enough. */
  sub?: readonly (readonly string[])[];
  /** Words that turn a read into a write, a run or a send. */
  refuse?: (word: string, words: readonly string[]) => boolean;
  /** Global options that may stand before the subcommand, with how many values each takes. */
  before?: Record<string, number>;
};

const flag = (word: string, ...names: string[]) => names.some((name) => word === name || word.startsWith(`${name}=`));

const RULES: Record<string, Rule> = {
  git: {
    sub: [
      ['log'], ['show'], ['diff'], ['status'], ['branch'], ['rev-parse'], ['ls-files'], ['describe'], ['blame'],
      ['shortlog'], ['tag'], ['remote'], ['merge-base'], ['rev-list'], ['cat-file'], ['ls-tree'], ['name-rev'],
      ['worktree', 'list'], ['stash', 'list'], ['config', '--get'], ['config', '--list'], ['config', '-l'],
    ],
    before: { '-C': 1, '--no-pager': 0, '--git-dir': 1, '--work-tree': 1 },
    refuse: (word, words) => {
      // Output files, external programs and helpers.
      if (flag(word, '--output', '-o', '--ext-diff', '--textconv', '--exec', '--upload-pack', '--receive-pack')) return true;
      const sub = words.find((entry) => !entry.startsWith('-') && entry !== 'git');
      // Listing only: a word that names, moves or removes one is a write.
      if (sub === 'branch') {
        if (word === 'branch') return false;
        if (/^(-a|-r|-v|-vv|--all|--remotes|--list|-l|--show-current|--merged|--no-merged|--contains|--no-contains|--sort=.*|--format=.*)$/.test(word)) return false;
        // The commit a filter is about; with --list, the pattern.
        const before = words[words.lastIndexOf(word) - 1];
        return !(/^(--merged|--no-merged|--contains|--no-contains)$/.test(before ?? '') || words.includes('--list') || words.includes('-l')) || word.startsWith('-');
      }
      if (sub === 'tag') {
        if (word === 'tag') return false;
        if (/^(-l|--list|-n\d*|--sort=.*|--contains|--points-at|--format=.*)$/.test(word)) return false;
        return word.startsWith('-') || !(words.includes('-l') || words.includes('--list'));
      }
      if (sub === 'remote') return /^(add|remove|rm|rename|set-url|set-head|set-branches|prune|update)$/.test(word);
      return false;
    },
  },
  gh: {
    sub: [
      ['pr', 'view'], ['pr', 'list'], ['pr', 'checks'], ['pr', 'diff'], ['pr', 'status'],
      ['issue', 'view'], ['issue', 'list'], ['issue', 'status'],
      ['run', 'view'], ['run', 'list'],
      ['repo', 'view'], ['release', 'view'], ['release', 'list'],
      ['workflow', 'view'], ['workflow', 'list'],
      ['search', 'prs'], ['search', 'issues'],
      ['auth', 'status'], ['api'],
    ],
    // Opening a browser, and for `api` anything but a plain GET. Bundled short flags count (`-iXPOST`).
    refuse: (word, words) =>
      flag(word, '--web', '-w') ||
      (words.includes('api') && (flag(word, '--method', '--input', '--field', '--raw-field') || /^-[^-]*[XfF]/.test(word))),
  },
  ls: {}, pwd: {}, cat: {}, head: {}, tail: {}, wc: {}, stat: {}, file: {}, du: {}, df: {}, date: {}, which: {},
  tree: { refuse: (word) => flag(word, '-o') },
  sort: { refuse: (word) => flag(word, '-o', '--output') },
  uniq: {}, cut: {}, tr: {}, nl: {}, basename: {}, dirname: {}, realpath: {}, echo: {}, printf: {}, true: {}, cd: {},
  jq: {},
  grep: {},
  rg: { refuse: (word) => flag(word, '--pre', '--hostname-bin') },
  find: {
    refuse: (word) => /^-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/.test(word),
  },
};

/** The output ends of a command that go nowhere: they change nothing. */
const HARMLESS_REDIRECT = /^(2>\/dev\/null|2>&1|>\/dev\/null|1>\/dev\/null|&>\/dev\/null)$/;
/** Marks a word that the shell reads as a redirect or `&`, not as an argument. */
const REDIRECT = '\u0000';

type Split = { parts: string[][] } | { error: string };

/**
 * A command line as its simple commands, each a list of words, split at `&&`,
 * `||`, `;`, `|` and line ends. Quotes keep words together; anything that
 * would run a second program inside a word is an error.
 */
function split(command: string): Split {
  const parts: string[][] = [];
  let words: string[] = [];
  let word = '';
  let started = false;
  let quote: '"' | "'" | null = null;
  const endWord = () => {
    if (started) words.push(word);
    word = '';
    started = false;
  };
  const endPart = () => {
    endWord();
    if (words.length) parts.push(words);
    words = [];
  };
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    const next = command[index + 1];
    if (quote === "'") {
      if (char === "'") quote = null;
      else word += char;
      continue;
    }
    if (char === '`' || (char === '$' && next === '(')) return { error: 'It runs another command inside this one.' };
    if (quote === '"') {
      if (char === '"') quote = null;
      else if (char === '\\' && next !== undefined) {
        word += next;
        index += 1;
      } else word += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      started = true;
      continue;
    }
    if (char === '\\' && next !== undefined) {
      word += next;
      started = true;
      index += 1;
      continue;
    }
    if (char === '\n' || char === ';') {
      endPart();
      continue;
    }
    if (char === '&' && next === '&') {
      endPart();
      index += 1;
      continue;
    }
    if (char === '|') {
      endPart();
      if (next === '|') index += 1;
      continue;
    }
    if (char === ' ' || char === '\t' || char === '\r') {
      endWord();
      continue;
    }
    if (char === '<' || char === '>' || char === '&') {
      // A redirect, or `&`: one word up to the next blank, with the number in
      // front of it, marked so that a quoted ">" is never taken for one.
      const lead = /^[12]$/.test(word) ? word : '';
      if (lead) {
        word = '';
        started = false;
      } else endWord();
      let end = index;
      while (end < command.length && !/[\s;|]/.test(command[end])) end += 1;
      words.push(`${REDIRECT}${lead}${command.slice(index, end)}`);
      index = end - 1;
      continue;
    }
    word += char;
    started = true;
  }
  if (quote) return { error: 'A quote is not closed.' };
  endPart();
  return { parts };
}

function partRefusal(input: readonly string[]): string | null {
  const redirects = input.filter((word) => word.startsWith(REDIRECT)).map((word) => word.slice(1));
  if (redirects.some((word) => !HARMLESS_REDIRECT.test(word))) return 'It writes to a file or runs in the background.';
  const words = input.filter((word) => !word.startsWith(REDIRECT));
  if (!words.length) return null;
  // `NAME=value command` hands the command an environment: some read commands run what it names.
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) return 'It sets an environment variable for the command.';
  const program = words[0].includes('/') ? words[0].slice(words[0].lastIndexOf('/') + 1) : words[0];
  const rule = RULES[program];
  if (!rule) return `${program} is not one of the commands that only read.`;
  let rest = words.slice(1);
  if (rule.before) {
    while (rest.length && rest[0] in rule.before) rest = rest.slice(1 + rule.before[rest[0]]);
  }
  if (rule.sub && !rule.sub.some((sub) => sub.every((entry, index) => rest[index] === entry))) {
    return `${program} ${rest.slice(0, 2).join(' ')}`.trim() + ' is not one of the commands that only read.';
  }
  const refused = rule.refuse ? rest.find((word) => rule.refuse!(word, words)) : undefined;
  return refused ? `${refused} makes ${program} do more than read.` : null;
}

/** Why a shell command may not run in a run that only looks; null when it may. */
export function readOnlyCommandRefusal(command: unknown): string | null {
  if (typeof command !== 'string' || !command.trim()) return 'There is no command to check.';
  if (command.length > 4_000) return 'The command is too long to check.';
  const parsed = split(command);
  if ('error' in parsed) return parsed.error;
  if (!parsed.parts.length) return 'There is no command to check.';
  for (const part of parsed.parts) {
    const refusal = partRefusal(part);
    if (refusal) return refusal;
  }
  return null;
}

/** The shell command a tool call carries, whichever agent made it; null when it carries none. */
export function shellCommandOf(input: unknown): string | null {
  if (!input || typeof input !== 'object') return null;
  // Agents name the field their own way: `command` (Claude, Codex), `CommandLine` (Antigravity), `cmd`, `script`.
  const fields = new Map(Object.entries(input as Record<string, unknown>).map(([key, value]) => [key.toLowerCase().replace(/_/g, ''), value]));
  for (const key of ['command', 'commandline', 'cmd', 'script']) {
    const found = fields.get(key);
    if (typeof found === 'string' && found.trim()) return found;
    // An argv: `["bash", "-lc", "gh pr list"]` is that script; any other is its words.
    if (Array.isArray(found) && found.length && found.every((entry) => typeof entry === 'string')) {
      const argv = found as string[];
      const shell = /(^|\/)(ba|z|da)?sh$/.test(argv[0]);
      if (shell && argv.length === 3 && /^-[a-z]*c$/.test(argv[1])) return argv[2];
      if (shell) return null;
      return argv.map((word) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`)).join(' ');
    }
  }
  return null;
}

/** Names agents give the tools that read a file, list a folder or search text. */
const READ_TOOL_NAMES = new Set([
  'read', 'read_file', 'readfile', 'view', 'view_file', 'cat', 'open_file',
  'ls', 'list', 'list_dir', 'list_directory', 'listdir', 'list_files',
  'glob', 'find', 'find_files', 'file_search',
  'grep', 'search', 'search_files', 'search_text', 'ripgrep',
]);

/**
 * Whether a tool call that carries no shell command is one that only reads, by
 * its name. Agents that ask before reading outside their folder ask here; the
 * name is all that tells such a call from one that writes.
 */
export function isReadToolName(toolName: string): boolean {
  const bare = toolName.replace(/^mcp__.+?__/, '').toLowerCase();
  return READ_TOOL_NAMES.has(bare);
}

/**
 * The tool's own arguments in a permission request. Agents that speak ACP
 * (Antigravity, Kimi, Grok, Devin and others) ask with a card that wraps the
 * call: its arguments are the call's `rawInput`.
 */
function toolArguments(input: unknown): unknown {
  if (!input || typeof input !== 'object' || (input as { kind?: unknown }).kind !== 'acp-permission') return input;
  const call = (input as { toolCall?: unknown }).toolCall;
  if (!call || typeof call !== 'object') return {};
  const wrapped = call as { rawInput?: unknown; input?: unknown };
  return wrapped.rawInput ?? wrapped.input ?? {};
}

/**
 * Why a look-only run may not make a tool call it asked permission for; null
 * when it may. A call with a shell command is judged by that command, any
 * other by its name.
 */
export function readOnlyToolRefusal(toolName: string, input: unknown): string | null {
  const command = shellCommandOf(toolArguments(input));
  if (command !== null) return readOnlyCommandRefusal(command);
  return isReadToolName(toolName) ? null : `${toolName} does more than read.`;
}
