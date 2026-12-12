# Harness SDK 0.2.2-rc.5

Aegis pins its SDK client and bundled runtime to `0.2.2-rc.5` (upstream `next`
prerelease, published November 18, 2026):
https://github.com/deepseek-ai/deepseek-harness/releases

## 0.2.2-rc.5 upgrade

The wire gains `approval/request` (runtime to client), `user-question/ask` and
`session/query`. There is still no cancel, so stop is unchanged: close the
runtime, then resume natively.

### Tool approvals

A session with a permission card to answer on starts its runtime with the
profile's approval policy set to `ask` (`AEGIS_DSH_APPROVAL_POLICY`), enables
`approvalRequests` in the handshake and answers `approval/request` through
`client.onRequest`. The adapter sets the three together in one place. Anything
else, including the one-shot that names a task, keeps the `never` policy, under
which the runtime refuses every ask itself.

- What asks: a `bash`, `write`, `edit` or `run_code` call retried with
  `sandbox_permissions` and a `justification`, after the workspace-write sandbox
  denied it. Full Access has nothing wider to ask for, so it never asks.
- One ask is one card: the command or path from the call already in the
  transcript, the runtime's reason, and two choices. The wire takes
  `allowed-once`, `rejected` or `cancelled`, and a grant covers the call that
  asked, so the card offers no "don't ask again". The same command asks again.
- Nothing is granted without an answer. Only an explicit allow sends
  `allowed-once`. A decline sends `rejected`. A stop, a closed or replaced
  runtime and an ask the runtime closed itself send `cancelled` and drop the
  card; a request that names no tool or a session outside the thread is refused
  without a card. A request for any other method gets an error, which the
  runtime reads as no answer.
- The request names the asking session and the exact call (`callId`). The
  adapter matches it to the `tool/call` it already showed, and to the runtime's
  own `approval/asked` and `approval/decided` audit events. The wire has no
  message for an ask the runtime withdraws; `approval/decided` on an open card
  is the sign, and the card goes.
- Subagents: the runtime pins a delegated child to the `never` policy, so a
  child's ask is refused before it reaches the wire. Should one arrive, it lands
  on the thread's card with the subagent call it runs under.
- Stopping with a card open closes the runtime as before. The session resumes;
  the interrupted call is closed with a result and is not asked again.
- The runtime does not time out an open ask (a `run_code` deadline does not
  cover it), so a turn waits on its card until it is answered or stopped.

`verify:harness-approvals` runs all of this against the bundled runtime and its
real sandbox with a local mock model.

### Runtime changes

- The tool presentation mode left `dsh-tools`. The profile mounts
  `dsh-tool-executor-native`, or `dsh-tool-executor-ptc` for the `code` preset;
  both are new profile dependencies. The tool surfaces are unchanged.
- `session.run()` now goes through `session/query`, which can route `/compact`,
  `/plan`, `/goal` and permission commands natively when the `commands` service
  is composed. The profile does not compose it, so text that starts with a slash
  still reaches the model as a prompt. Empty input is now rejected instead of
  queued as an empty message.
- Upstream's base profile now ships `fs-observation-policy` disabled and adds
  `apply_patch`, an agent-team pair and an automatic search-provider choice.
  Aegis keeps its own composition: read-before-write stays on, `apply_patch`
  stays off (the plugin default), and search stays on `deepseek-official`.
- Subagents get names (`agent-1`, or the `name` argument). A session that
  starts a subagent after this upgrade writes catalog version 3, which an older
  Harness cannot open; as with the V4 log format, there is no way back.
- A failed tool call is marked on the tool message (`message.isError`), as it
  already was in 0.2.1. The adapter now reads it, so a refused or failed call
  shows as failed on its tool card.
- Cordis family pins move to `cordis` 4.1.0, `cordis-plugin-group` 1.1.0,
  `cosmokit` 1.9.0, `schemastery` 3.19.0 and `cordis-plugin-timer` 1.2.0.
- `dsh-error` is reachable only through SDK peer edges and is declared as a
  root dependency.
- The CLI's `dsh-llm-pi-ai` now needs `@earendil-works/pi-ai` `^1.3.0`. The
  lockfile keeps `pi-ai`, `pi-telemetry` and `@google/genai` at the versions the
  Pi provider already used and nests a newer copy under `dsh-llm-pi-ai`, which
  packaging excludes with the rest of the CLI. The Pi provider is unchanged.
- The resume and stream shims still wrap the server's private
  `createSession(sessionId, resume)`, whose signature is unchanged in 0.2.2
  (0.3.0-alpha.1 adds a third `permissionMode` argument). The project-roots
  extension still finds the three sandbox methods it wraps.

## 0.2.1-rc.5 upgrade

The wire gains `session/resume`, `session/wait` and
`session/working-directory/{get,set}`; there is still no cancel or approval
request, so stop and sandbox behavior are unchanged. Runtime changes:

- The invariant plugins are gone: `dsh-invariants` and the `invariant` exports
  of `dsh-session`, `dsh-agent`, `dsh-scope` and `dsh-agent-loop` are removed
  from the profile. `dsh-subagent-in-process-driver` no longer exists.
- `dsh-working-directory` provides the new required `workingDirectory` service
  (SDK server, fs/bash/skill tools, agent instructions, subagents). It supplies
  the current directory to the model as context, and the loop no longer
  registers a `{{cwd}}` prompt variable, so the persona prefixes drop their
  "Your working directory is {{cwd}}." clause. The model-facing
  `dsh-tool-working-directory` is not composed: an Aegis session stays bound to
  its project directory.
- The resume shim keeps the stored-session lookup and same-cwd guard but hands
  creation to the server's own `createSession(id, resume)`, the path native
  `session/resume` uses, so the server builds its own session record. Native
  resume restores the stored directory without checking it; the guard applies
  to both entry points, and an explicit resume of a missing id fails instead of
  creating a session. The stream shim forwards the new `resume` argument.
- Cordis family pins move to `cordis` 4.0.5, `cordis-plugin-group` 1.0.5,
  `cosmokit` 1.8.6, `schemastery` 3.18.5 and `cordis-plugin-timer` 1.1.7.
- `dsh-mcp-client` now pulls `@modelcontextprotocol/client` 2.2.0, which clears
  GHSA-6qxp-vccf-f47h for that package. The CLI's `pi-ai` requirement moved to
  `^1.1.0`, so the root tree shares one `@earendil-works/pi-ai` with the Pi
  provider. The lockfile holds it and `pi-telemetry` at 1.2.0, the versions Pi
  already used, so this upgrade does not change the Pi provider.

## 0.2.0-rc.2 upgrade

The SDK client and JSON-RPC wire are unchanged from 0.1.5-rc.1, so the adapter,
runtime entry and native-resume shim are unchanged. The runtime changes are:

- `dsh-llm-deepseek` speaks only the Messages API. The official root is
  `https://api.deepseek.com/anthropic`; `$DEEPSEEK_BASE_URL` must be a
  Messages-compatible root (`/v1/messages` and `/v1/files` are appended). An
  OpenAI-style root inherited from the user's environment no longer works.
  Usage keeps the same meaning: `inputTokens` excludes cache reads. Messages
  streams carry no separate reasoning-token count; reasoning stays in output.
- PTC runs on `dsh-ptc-runtime-node` (replacing `dsh-code-runtime-worker-thread`):
  each `run_code` call starts a fresh Node process under the bash sandbox policy.
  It keeps `ELECTRON_RUN_AS_NODE`, so the packaged Electron binary runs as Node.
- Creator keeps only the read-only `cordis_inspect_list` and
  `cordis_inspect_query` tools; upstream removed define/run/stop/undefine.
- Sessions migrate to the V4 log format on continuation (see below).
- Five more packages are reachable only through SDK peer edges and are declared
  as root dependencies: `dsh-client-store`, `dsh-client-ui-primitives`,
  `dsh-client-ui-slots`, `dsh-deepseek-account` and `dsh-llm-deepseek`.
- `koffi` moves to 3.1.1. `@modelcontextprotocol/client` 2.0.0, pulled in by
  `dsh-mcp-client`, has an open high-severity advisory (GHSA-6qxp-vccf-f47h,
  OAuth credentials); it needs an upstream release.

Local mocks share `scripts/fixtures/deepseek-messages-mock.cjs`, which speaks
the Messages SSE stream and the Files API.

## Exit when the client goes away

Upstream's `dsh-sdk-app` binds stdin EOF to shutdown, but Aegis boots its own
composition through `runtime-bin.mjs` and does not mount that app. A client that
died without `shutdown` left the runtime alive once a session had kept its event
loop busy. `runtime-bin.mjs` now disposes the root context on EOF, which also
stops a running turn and its commands, and exits after 10 seconds at the latest.
`verify:deepseek-runtime-exit` covers an idle runtime and one in the middle of a
turn.

## Live streaming

The SDK wire carries only durable session events (no `assistant/chunk` since
before 0.1.5-rc.1), so text and reasoning would appear only when each step
commits. The agent loop still publishes every model chunk in-process as
`agent/assistant-stream`, which the Harness Web and headless hosts render from.
`runtime-stream-shim.mjs` (installed by `runtime-bin.mjs`, like the resume shim)
forwards the text and reasoning deltas of each attempt as
`aegis.assistant.stream` notifications on the same transport; the SDK client
delivers them to the adapter's session-tree subscription unchanged. Usage and
tool-call chunks are not forwarded: committed events carry them exactly once.
The adapter streams the top-level agent only, and clears a partial answer when
an attempt is abandoned or retried. `verify:deepseek-streaming` covers ordering,
per-step restart and a dropped stream that the runtime retries.

## Packaging without the dsh CLI

`@deepseek-ai/dsh-sdk-client` depends on the whole dsh CLI (`@deepseek-ai/dsh`)
only to find a default launch binary. Aegis always passes the bundled profile's
`runtime-bin.mjs` as `dshBin`, so the CLI, its Web UI, LibreOffice (about 160 MB
per platform) and the SenseVoice speech runtime are never loaded. Packaging runs
through `electron-builder.config.cjs`, which extends `electron-builder.json` with
exclusions computed from `package-lock.json`:

- A package name is excluded only when every lockfile copy of it is reachable
  solely through the CLI (dependency and peer edges of everything else count).
  electron-builder re-hoists the production tree, so a path-based exclusion can
  remove a kept nested copy, such as the Pi provider's own `pi-ai`.
- `verify:deepseek-packaging` checks that nothing the SDK client resolves is
  excluded. afterPack checks that the CLI is absent and that every required
  dependency edge of the packaged production graph resolves in the archive.

The arm64 macOS DMG went from 274 MB (0.1.5-rc.1, CLI included) to 243 MB.
Runtime plugins come from the profile in `dev-fixtures/deepseek-harness`, not from
the root packages, so the exclusions do not limit which plugins it can compose.

The SDK now launches with `dshBin`, `profile`, `patches` and `processCwd`.
Aegis supplies its own runtime entry and complete Cordis composition. Temporary
MCP configs resolve plugin packages from the bundled runtime via app-boot's
`bareModuleBaseUrl`; they do not load the user's global CLI profile.
The removed `agent-spine-demo` bundle is replaced by explicit plugin entries.
Standard, PTC, Minimal and Creator retain their existing tool surfaces. The
stored Aegis `code` preset maps to the upstream tool presentation value `ptc`.
`deepseek-flash` (DeepSeek-V41-Flash) is the default for new sessions. The picker
hides the duplicate `deepseek-v4-flash` alias when the current Flash id is configured;
saved selections retain the alias and its runtime capabilities. Its new price schedule is not inferred
from the older V4 pricing table. Goal UI capabilities remain controlled by
Aegis's provider adapter, independently of the SDK version.

Image understanding is enabled for `deepseek-flash` and `deepseek-v4-flash`.
The official API now serves the legacy Flash id using V4.1 Flash; both declare
`inputModalities: [text, image]`. Pro retains its text-only runtime declaration. Both composers
show a model-switch hint and retain the draft/attachments when the selected
model cannot accept images. Aegis never changes the selected model silently.

PNG, JPEG, WebP and GIF can be picked, dropped or pasted. The SDK receives encoded
image blocks, and `dsh-attachment-local` validates, normalizes and stores them
before admitting the prompt. Aegis limits uploads to 10 MB per image and 20 images
per message; native pixel/dimension limits also apply. The upstream image pipeline
handles raster normalization and Files API/inline serialization. Animated GIFs
are interpreted through that native image pipeline, not as video input.

Native image objects and Aegis preview copies live in `~/.aegis/deepseek` (or the
explicit `AEGIS_DSH_ATTACHMENT_HOME`). This does not change the user's CLI config
or DSH_HOME. Tool results keep image metadata and durable preview paths in chat
history, rather than base64. `read_image` works in Standard and Creator; PTC/Code
nested image results also reach the workstream preview. Minimal accepts uploaded
images but keeps its original two-tool surface. Native session recovery retains
uploaded image references after the original attachment file is removed.

The upstream JSON-RPC server still creates a new agent for an unknown process-local
session ID on `session/prompt`. Aegis checks `sessionPersistence.stat(id).header` and
resumes an existing same-directory session through the server's resume path
(`agents.resume()`). Missing logs or a different
directory fail explicitly instead of silently starting an empty conversation.
Native persistence owns migration and write locks. Existing logs remain immutable;
continuation writes a V4 successor. An old Harness cannot resume the newer successor.
The upgrade does not bulk-migrate or modify user sessions during installation.

The SDK now depends on the CLI's larger package graph. Electron packaging checks
both peer-only dependencies and nested package versions at their actual paths,
and excludes optional native binaries for other target platforms.

Verification:

```sh
npm run prepare:deepseek-runtime
npm run verify:deepseek-sdk-adapter
npm run verify:deepseek-packaging
npm run verify:deepseek-runtime-upgrade
npm run verify:deepseek-streaming
npm run verify:harness-approvals
npm run verify:deepseek-runtime-exit
npm run verify:deepseek-images
npm run verify:deepseek-images-ui
npm run probe:deepseek-presets
npm run probe:deepseek-mcp
node scripts/tests/browser-use-deepseek-electron.test.mjs
```

The upgrade test uses `scripts/fixtures/deepseek-session-rc8.jsonl`, captured from
the actual 0.1.0-rc.8 runtime against a local mock API. Workspace paths and the
developer's skill catalog are redacted; turn, tool-call and tool-result identities
are retained. It verifies migration, two process lifetimes, historical tool results,
reasoning effort, write-lock exclusion/release and unsafe-resume guards. Other
probes exercise real Harness/MCP/Electron code against local mock model responses;
they do not require credentials or verify live model quality.

Image regression tests run the actual Aegis adapter and bundled Harness against a
local HTTP server implementing the Messages API and the Files API. They verify
all four formats, image-only turns, text-only-model rejection, native and PTC
`read_image`, malformed data and native image history after a process restart.
The isolated Electron test exercises picker/drop/paste, preserved drafts, model
selection, image results, the lightbox and renderer history reload. These tests
verify integration and byte delivery, not the live model's recognition accuracy.


## Model capabilities and cost estimates

Model names, descriptions, input modalities, context limits and effective output
caps come from the runtime profile. The picker exposes these without evaluating
`!!js`. Custom per-model limits override plugin defaults; disabled thinking offers
only `off` and the adapter passes `off` to the runtime. Bundled models use a 1M
context and 256K request output cap (the Harness default), even though the API
supports a maximum of 384K. Saved ids and the configured default are retained.

The context ring's hover/focus panel shows `Cost`, the cumulative USD cost of
completed turns in the current conversation, without an explanatory subtitle;
Usage shows estimated, unavailable or partial costs. The Usage page's cost cell tooltip
explains the source and exclusions. Positive tiny amounts are never rounded down
to free. Unknown/custom model names do not inherit a price through prefix matching.

Prices verified September 10, 2026:
https://api-docs.deepseek.com/quick_start/pricing
https://api-docs.deepseek.com/updates

Per million tokens (cache hit / uncached input / output):
- V4.1 Flash, including the legacy Flash aliases: $0.003 / $0.15 / $0.60 off-peak;
  $0.006 / $0.30 / $1.20 peak.
- V4 Pro: $0.022 / $0.66 / $1.98 off-peak; $0.044 / $1.32 / $3.96 peak.
- From September 14, 2026 at 04:00 UTC, Pro billing uses Flash prices, matching
  the announced server reroute. This does not broaden Pro's local image policy.
- Peak hours are Monday-Friday 01:00-04:00 and 06:00-10:00 UTC, end-exclusive.
  Weekends are off-peak. Earlier V4 pricing schedules remain available for history.
- The V4.1 release gives a date, not an exact activation time. Historical estimates
  use September 10 at 00:00 UTC as a date-level boundary; it is not an official
  minute-level billing cutoff. Unverified pre-release Flash prices stay unknown.

Usage chunks and committed messages are deduplicated per request. Each request
retains its first observed usage timestamp for pricing, so a multi-step turn can
cross a price boundary. Estimates cover reported main-agent usage; unreported
background/title/compaction requests and child-agent usage are excluded. Native
image tokens are already part of input; reasoning tokens are already part of
output. Neither is billed twice. Interrupted request usage absent from the SDK
cannot be reconstructed; completed request samples survive subsequent failures.

New estimates persist with an accounting version. Reports preserve those values,
repair legacy doubled usage and previously unpriced Flash rows, include cache reads
in total tokens, and identify results with no verified price. Context occupancy
uses the latest request rather than the cumulative turn's billable tokens.

Adapter verification covers catalog overrides, disabled thinking, schedule edges,
weekends, aliases, unknown models, usage deduplication, multiple requests and error
retention. Image Electron QA also checks the real model picker, live cost tooltip,
SQLite history/reload and Usage's unavailable/partial states with a local mock API.


The adapter seeds context limits from the selected model's effective profile on
startup, then accepts any runtime `request/context` override. Native resumed
sessions only re-emit this event when context changes; waiting for it on every
restart would leave the ring stuck on an older turn. Electron QA exercises a
warm follow-up, a process restart with the same native session id, and history
reload, verifying both context occupancy and the latest turn's cost.


The ring reads its cumulative cost from all persisted result rows for that
conversation, independently of the renderer's history page. It refreshes after
each turn result, retains the completed total during the next turn, and survives
session switching, process restarts and loading only the latest page. Per-turn
result accounting is unchanged; live usage chunks are never added a second time.
