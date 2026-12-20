// A live preview block is drawn in place; a reply that only names the tag
// (inline code, a table cell, a fenced block) stays the text it is.
import assert from 'node:assert/strict';
import { parseStructuredSegments as parse } from '../../src/ui/utils/live-widgets';
import { hasLiveWidgetBlock } from '../../src/shared/live-widget';

const types = (content: string) => parse(content).map((segment) => segment.type);
const block = '<aegis-widget title="Rates">\n<p>`a` and ```b```</p>\n</aegis-widget>';

// The block itself, finished and still streaming.
const drawn = parse(`Before\n${block}\nAfter`);
assert.deepEqual(drawn.map((segment) => segment.type), ['markdown', 'widget', 'markdown']);
assert.deepEqual(drawn[1].type === 'widget' && [drawn[1].title, drawn[1].complete], ['Rates', true]);
assert.equal(drawn[2].type === 'markdown' && drawn[2].content, '\nAfter', 'backticks inside the widget do not swallow what follows');
const streaming = parse('Before\n<aegis-widget>\n<p>half');
assert.deepEqual(streaming[1].type === 'widget' && [streaming[1].title, streaming[1].complete], ['Live Preview 1', false]);
assert.deepEqual(types(`${block}\n\n${block}`), ['widget', 'markdown', 'widget']);

// A reply about the feature: the tag is named in code, never opened.
const table = '| Feature | State |\n|---|---|\n| The older `<aegis-widget>` text protocol | shipped |\n\n## Next\n\nMore text.';
assert.deepEqual(parse(table), [{ type: 'markdown', content: table, key: 'markdown-0' }]);
assert.deepEqual(types('Use ``<aegis-widget title="x">`` with a ` inside.'), ['markdown']);
assert.deepEqual(types('```html\n<aegis-widget title="x">\n<p>hi</p>\n</aegis-widget>\n```\nDone.'), ['markdown']);
assert.deepEqual(types('~~~\n<aegis-widget>\n~~~'), ['markdown']);
assert.deepEqual(types('> ```\n> <aegis-widget>\n> ```'), ['markdown']);
assert.deepEqual(types('```\nstill open\n<aegis-widget>'), ['markdown'], 'a fence left open is code to the end');
assert.deepEqual(types('Named `<aegis-widget>'), ['markdown'], 'a span whose closing backtick has not arrived yet');

// Code before the block does not hide it.
assert.deepEqual(types(`Named \`<aegis-widget>\` above.\n\n${block}`), ['markdown', 'widget']);
assert.deepEqual(types(`\`\`\`js\nconst a = 1;\n\`\`\`\n${block}`), ['markdown', 'widget']);

// Preview history: a finished block, not the tag's name or its source code.
assert.equal(hasLiveWidgetBlock(block), true);
assert.equal(hasLiveWidgetBlock(table), false);
assert.equal(hasLiveWidgetBlock('Before\n<aegis-widget>\n<p>half'), false);
assert.equal(hasLiveWidgetBlock("const WIDGET_CLOSE_TAG = '</aegis-widget>';\nprompt.includes('<aegis-widget')"), false);
console.log('live-widgets: blocks drawn in place, tags named in code left as text');
