#!/usr/bin/env node
// Bottom composers open their menus upward; New Task's mid-page composer opens
// them downward. Reusable controls still accept either direction and portal
// their menus outside the composer surface.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

// 1. The unified permission picker (one component, per-provider mode maps)
//    supports menuSide and positions its portal accordingly.
{
  const file = 'src/ui/components/PermissionModePicker.tsx';
  const src = read(file);
  assert.ok(/menuSide\??:\s*'top'\s*\|\s*'bottom'/.test(src), `${file}: missing menuSide prop`);
  assert.ok(src.includes("menuSide = 'top'"), `${file}: menuSide should default to 'top'`);
  assert.ok(src.includes('side={menuSide}') && src.includes('<DropdownMenu.Portal>'), `${file}: menus must be portaled and honor their requested side`);
  assert.ok(!src.includes('Chevron'), `${file}: permission trigger should not show a dropdown arrow`);
  assert.ok(
    src.includes('text-[var(--text-muted)] hover:text-[var(--text-secondary)]'),
    `${file}: non-full-access modes should use muted trigger text`
  );
  assert.ok(
    src.includes('hover:bg-[var(--bg-tertiary)]') &&
      src.includes('data-[popup-open]:bg-[var(--bg-tertiary)]'),
    `${file}: permission trigger should show a subtle hover/open background`
  );
  assert.ok(src.includes('rounded-full'), `${file}: permission trigger should use a pill capsule shape`);
}

// 2. The merged agent/model picker uses the prop instead of a hardcoded side.
const controls = read('src/ui/components/ComposerAgentControls.tsx');
assert.ok(
  /menuSide\??:\s*'top'\s*\|\s*'bottom'/.test(controls),
  'ComposerAgentControls: ComposerAgentModelPicker missing menuSide prop'
);
assert.ok(controls.includes('side={menuSide}'), 'ComposerAgentControls: should pass side={menuSide}');

// 3. PromptInput threads menuSide through to the model, preset and permission
//    pickers, and defaults to top.
const prompt = read('src/ui/components/PromptInput.tsx');
assert.ok(prompt.includes("menuSide = 'top'"), 'PromptInput: menuSide should default to top');
assert.equal(
  (prompt.match(/menuSide=\{menuSide\}/g) || []).length,
  13,
  'PromptInput: model, preset and permission pickers should receive menuSide={menuSide}'
);
// PromptInput supports a 'landing' surface that keeps the context-pill footer with
// the input.
assert.ok(
  /composerSurface\??:\s*'chat'\s*\|\s*'landing'/.test(prompt),
  'PromptInput: must support a composerSurface prop'
);
assert.ok(
  prompt.includes('className="aegis-composer-surface"') && read('src/ui/components/NewSessionView.tsx').includes('className="aegis-composer-surface"'),
  'New Task and a conversation must share one composer surface'
);
assert.ok(
  prompt.includes('footer && isLandingSurface'),
  'PromptInput: the footer (context pills) must render inside the landing tray'
);

// 4. The mid-page new-thread landing (NewSessionView) opens every picker downward.
const newSession = read('src/ui/components/NewSessionView.tsx');
assert.equal(
  (newSession.match(/menuSide="bottom"/g) || []).length,
  13,
  'NewSessionView: model, preset and permission pickers should pass menuSide="bottom"'
);

// 5. The empty-draft landing in ChatPane opens downward (a bot's, at the
//    bottom, upward), while the bottom chat composers keep the default (no menuSide).
const chatPane = read('src/ui/components/ChatPane.tsx');
assert.ok(
  /composerSurface="landing"/.test(chatPane) && chatPane.includes("menuSide={isBotPane ? 'top' : 'bottom'}"),
  'ChatPane: the landing composer should open away from the edge it sits on'
);
assert.ok(
  /<PromptInput sessionId=\{sessionId\}(?:(?!menuSide)[\s\S])*?\/>/.test(chatPane),
  'ChatPane: the bottom chat composer should keep the default upward direction'
);

console.log('picker-menu-side: all checks passed');
