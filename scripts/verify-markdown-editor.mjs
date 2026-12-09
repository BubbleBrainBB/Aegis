import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '..');
const electronBin = path.join(
  projectRoot,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'electron.cmd' : 'electron'
);

const localSvgDataUrl = `data:image/svg+xml;base64,${Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="420"><rect width="720" height="420" fill="#f97316"/><text x="36" y="220" font-size="44" fill="#111827">local</text></svg>'
).toString('base64')}`;

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function runElectron(mainPath, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(electronBin, [mainPath], {
      cwd: projectRoot,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timeout = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`Electron verification timed out\n${stdout}\n${stderr}`));
    }, 45_000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      clearTimeout(timeout);
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new Error(`Electron exited with code ${code}\n${stdout}\n${stderr}`));
      }
    });
  });
}

async function writeHarnessFiles(tmpDir) {
  const remoteImagePath = `/${path.basename(tmpDir)}/remote.svg`;
  const harness = `
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { ProjectMarkdownEditor } from '/src/ui/components/ProjectMarkdownEditor.tsx';
import '/src/ui/index.css';

const remoteImage = window.location.origin + ${JSON.stringify(remoteImagePath)};
const filler = Array.from({ length: 48 }, (_, index) => \`Filler paragraph \${index + 1}: keep the outline target below the first viewport.\`).join('\\n\\n');
const tailFiller = Array.from({ length: 32 }, (_, index) => \`Tail paragraph \${index + 1}: leave enough room after the outline target.\`).join('\\n\\n');
const initialMarkdown = \`---
title: Harness
tags:
  - markdown
draft: false
---

# Heading One

This line has [Baidu](www.baidu.com), [GitHub](https://github.com/DylanDDeng), and https://example.com/plain.

## Reverse Selection Heading

### Reverse Selection Subheading

Reverse selection paragraph below heading.

Inline probe: anchor

Inline \\\`code\\\`, **bold**, *italic*, and ~~strike~~.

---

- [ ] todo item

\\\`\\\`\\\`ts
const value = 1;
\\\`\\\`\\\`

Paragraph immediately after code preview.

![Remote](\${remoteImage})

![Local](./local-image.svg)

| Name | Value |
| --- | --- |
| A | 1 |

Paragraph immediately after table preview.

\${filler}

## Deep Target

Target paragraph after the outline jump.

\${tailFiller}
\`;

function findView() {
  const editor = document.querySelector('.cm-editor');
  return editor ? EditorView.findFromDOM(editor) : null;
}

function findFirstTextNode(node) {
  if (!node) return null;
  if (node.nodeType === Node.TEXT_NODE && node.nodeValue) return node;
  for (const child of node.childNodes) {
    const found = findFirstTextNode(child);
    if (found) return found;
  }
  return null;
}

function Harness() {
  const [value, setValue] = useState(initialMarkdown);
  const valueRef = useRef(value);
  const bridgeRef = useRef(null);
  const saveCountRef = useRef(0);

  valueRef.current = value;

  useEffect(() => {
    const measureLineViewportPosition = (needle) => {
      const line = Array.from(document.querySelectorAll('.cm-line'))
        .find((node) => (node.textContent || '').includes(needle));
      const main = document.querySelector('.aegis-md-main');
      if (!line || !main) return null;
      const lineRect = line.getBoundingClientRect();
      const mainRect = main.getBoundingClientRect();
      return {
        lineTop: lineRect.top,
        mainTop: mainRect.top,
        offset: lineRect.top - mainRect.top,
        height: lineRect.height,
        scrollTop: main.scrollTop,
        className: line.className,
        text: line.textContent || '',
      };
    };

    window.__AegisMarkdownVerify = {
      ready: true,
      getValue: () => valueRef.current,
      getViewText: () => findView()?.state.doc.toString() || '',
      focusEnd: () => {
        const view = findView();
        if (!view) return false;
        view.dispatch({ selection: EditorSelection.cursor(view.state.doc.length), scrollIntoView: true });
        view.focus();
        return true;
      },
      focusAboveLastFence: () => {
        const view = findView();
        if (!view) return null;
        const text = view.state.doc.toString();
        const idx = text.lastIndexOf('\`\`\`');
        if (idx < 0) return null;
        const fenceLine = view.state.doc.lineAt(idx);
        const caretLineNumber = Math.max(1, fenceLine.number - 1);
        const pos = view.state.doc.line(caretLineNumber).from;
        // Caret strictly above the fence (so an unterminated fence block is inactive
        // and would collapse if buggy), while scrolling the fence region into the
        // viewport so the rendered DOM actually contains the lines below it.
        view.dispatch({
          selection: EditorSelection.cursor(pos),
          effects: EditorView.scrollIntoView(fenceLine.from, { y: 'start' }),
        });
        view.focus();
        return { fenceLine: fenceLine.number, caretLine: caretLineNumber };
      },
      // The caret on the horizontal rule's line (the one after the inline probe, not the front matter).
      focusRuleLine: () => {
        const view = findView();
        if (!view) return false;
        const text = view.state.doc.toString();
        const at = text.indexOf('\\n---\\n', text.indexOf('Inline probe'));
        if (at < 0) return false;
        view.dispatch({ selection: EditorSelection.cursor(at + 4), scrollIntoView: true });
        view.focus();
        return true;
      },
      ruleLine: () => {
        const line = [...document.querySelectorAll('.cm-content > .cm-line')].find((node) => node.classList.contains('bubble-md-horizontal-rule') || node.textContent.trim() === '---');
        if (!line) return null;
        const source = line.querySelector('.bubble-md-horizontal-rule-source');
        return { rule: line.classList.contains('bubble-md-horizontal-rule'), text: line.textContent, sourceShown: Boolean(source && source.getBoundingClientRect().width > 0), background: getComputedStyle(line).backgroundImage };
      },
      focusAfterInlineProbe: () => {
        const view = findView();
        if (!view) return false;
        const marker = 'Inline probe: ';
        const text = view.state.doc.toString();
        const pos = text.indexOf(marker) + marker.length;
        view.dispatch({ selection: EditorSelection.cursor(pos), scrollIntoView: true });
        view.focus();
        return true;
      },
      flush: () => bridgeRef.current?.flush(),
      getSaveCount: () => saveCountRef.current,
      getMainScrollTop: () => document.querySelector('.aegis-md-main')?.scrollTop || 0,
      focusBeforeLocalImage: () => {
        const view = findView();
        const pos = view.state.doc.toString().indexOf('![Local](./local-image.svg)');
        const before = view.state.doc.line(view.state.doc.lineAt(pos).number - 1).from;
        view.dispatch({ selection: EditorSelection.cursor(before), scrollIntoView: true });
        view.focus();
      },
      verifyLocalImageSourceSelection: async () => {
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const view = findView();
        if (!view) return null;
        const needle = '![Local](./local-image.svg)';
        const pos = view.state.doc.toString().indexOf(needle);
        if (pos < 0) return null;
        const imgLine = view.state.doc.lineAt(pos);
        const editBtn = document.querySelector('img[alt=Local]')?.closest('.aegis-cm-image-widget')?.querySelector('.bubble-md-image-edit');
        if (!editBtn) return { error: 'missing-edit-btn' };
        editBtn.click();
        await wait(80);
        const revealedLine = Array.from(document.querySelectorAll('.cm-line')).find((n) => (n.textContent || '').includes(needle));
        if (!revealedLine) return { error: 'source-not-revealed' };
        // Simulate pointer drag-selecting the entire revealed image link and releasing mouse.
        const rect = revealedLine.getBoundingClientRect();
        view.contentDOM.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: rect.right - 2, clientY: rect.top + 4, button: 0, buttons: 1 }));
        view.dispatch({ selection: EditorSelection.range(imgLine.to, imgLine.from) });
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: rect.left, clientY: rect.top + 4, button: 0, buttons: 0 }));
        await wait(100);
        const afterSelectLine = Array.from(document.querySelectorAll('.cm-line')).find((n) => (n.textContent || '').includes(needle));
        const selectedText = view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to);
        // Move caret outside to collapse, then ensure a non-empty drag over collapsed image does not expand it.
        const nextLine = view.state.doc.line(Math.min(view.state.doc.lines, imgLine.number + 1));
        view.dispatch({ selection: EditorSelection.cursor(nextLine.from) });
        await wait(80);
        const collapsedLine = Array.from(document.querySelectorAll('.cm-line')).find((n) => (n.textContent || '').includes(needle));
        view.contentDOM.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: rect.right, clientY: rect.top + 4, button: 0, buttons: 1 }));
        view.dispatch({ selection: EditorSelection.range(imgLine.from, imgLine.to) });
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: rect.left, clientY: rect.top + 4, button: 0, buttons: 0 }));
        await wait(100);
        const expandedAfterCollapsedDrag = Boolean(Array.from(document.querySelectorAll('.cm-line')).find((n) => (n.textContent || '').includes(needle)));
        return {
          keptSourceOnSelect: Boolean(afterSelectLine && afterSelectLine.getBoundingClientRect().height > 0),
          selectedText,
          collapsedOnExit: !collapsedLine,
          expandedAfterCollapsedDrag,
        };
      },
      scrollLineIntoView: async (needle) => {
        const view = findView();
        const main = document.querySelector('.aegis-md-main');
        if (!view || !main) return null;
        const text = view.state.doc.toString();
        const pos = text.indexOf(needle);
        if (pos < 0) return null;
        // Let CodeMirror materialize the target before using its measured geometry.
        view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const coords = view.coordsAtPos(pos, 1) || view.coordsAtPos(pos, -1);
        const lineBlock = view.lineBlockAt(pos);
        const mainRect = main.getBoundingClientRect();
        const contentRect = view.contentDOM.getBoundingClientRect();
        const targetTop = coords?.top ?? contentRect.top + lineBlock.top;
        const maxScrollTop = Math.max(0, main.scrollHeight - main.clientHeight);
        main.scrollTop = Math.min(
          maxScrollTop,
          Math.max(0, main.scrollTop + targetTop - mainRect.top - (main.clientHeight * 0.45))
        );
        return { pos, line: view.state.doc.lineAt(pos).text };
      },
      rebuildLocalImageWidget: async () => {
        const view = findView();
        if (!view) return null;
        const text = view.state.doc.toString();
        const pos = text.indexOf('![Local](./local-image.svg)');
        if (pos < 0) return null;
        const beforeUrlResolveCount = window.electron.__getMarkdownImageUrlResolves().length;
        const beforeReadCount = window.electron.__getMarkdownImageReads().length;
        view.dispatch({ selection: EditorSelection.cursor(pos + 2) });
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        view.dispatch({ selection: EditorSelection.cursor(0) });
        await Promise.race([
          Promise.all(Array.from(document.images).map((img) => img.complete
            ? true
            : new Promise((resolve) => {
              img.addEventListener('load', resolve, { once: true });
              img.addEventListener('error', resolve, { once: true });
            }))),
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ]);
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return {
          beforeUrlResolveCount,
          afterUrlResolveCount: window.electron.__getMarkdownImageUrlResolves().length,
          beforeReadCount,
          afterReadCount: window.electron.__getMarkdownImageReads().length,
        };
      },
      clickFrontmatterWidget: async () => {
        // Earlier steps scroll down to the image; CodeMirror only renders
        // the viewport, so bring the front matter back before querying it.
        const scroller = document.querySelector('.aegis-md-main');
        if (scroller) scroller.scrollTop = 0;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const widget = document.querySelector('.aegis-cm-frontmatter-widget');
        if (!widget) return null;
        const rect = widget.getBoundingClientRect();
        widget.dispatchEvent(new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + Math.min(rect.height / 2, 40),
        }));
        return { text: widget.textContent || '' };
      },
      clickOutlineItem: (text) => {
        const main = document.querySelector('.aegis-md-main');
        const button = Array.from(document.querySelectorAll('[aria-label="Document outline"] [data-outline-tick]'))
          .find((node) => node.getAttribute('aria-label') === text);
        if (!main || !button) return null;
        main.scrollTop = 0;
        const before = main.scrollTop;
        button.click();
        return { before, text: button.getAttribute('aria-label') || '' };
      },
      getLineViewportPosition: measureLineViewportPosition,
      getSelectionLineText: () => {
        const view = findView();
        if (!view) return '';
        return view.state.doc.lineAt(view.state.selection.main.from).text;
      },
      getSelectionText: () => {
        const view = findView();
        if (!view) return '';
        const selection = view.state.selection.main;
        return view.state.sliceDoc(selection.from, selection.to);
      },
      simulateReverseSelection: (startNeedle, endNeedle, sampleNeedle) => {
        const view = findView();
        if (!view) return null;
        const text = view.state.doc.toString();
        const startIndex = text.indexOf(startNeedle);
        const endIndex = text.indexOf(endNeedle);
        if (startIndex < 0 || endIndex < 0) return null;

        const start = startIndex + startNeedle.length;
        const end = endIndex;
        const steps = 8;
        const samples = [measureLineViewportPosition(sampleNeedle)];
        view.focus();
        for (let index = 1; index <= steps; index += 1) {
          const ratio = index / steps;
          const pos = Math.round(start + ((end - start) * ratio));
          view.dispatch({ selection: EditorSelection.range(start, pos) });
          samples.push(measureLineViewportPosition(sampleNeedle));
        }
        const selection = view.state.selection.main;
        return {
          start,
          end,
          sampleNeedle,
          samples,
          selectionFrom: selection.from,
          selectionTo: selection.to,
          selectionText: view.state.sliceDoc(selection.from, selection.to),
        };
      },
      simulateUpwardAutoscrollSelection: async (startNeedle) => {
        const view = findView();
        const main = document.querySelector('.aegis-md-main');
        if (!view || !main) return null;
        const startLine = Array.from(document.querySelectorAll('.cm-line'))
          .find((node) => (node.textContent || '').includes(startNeedle));
        if (!startLine) return null;

        const lineRect = startLine.getBoundingClientRect();
        const mainRect = main.getBoundingClientRect();
        const startX = lineRect.left + Math.min(Math.max(lineRect.width * 0.45, 12), Math.max(12, lineRect.width - 12));
        const startY = lineRect.top + (lineRect.height / 2);
        const dragY = mainRect.top - 32;
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const moveEvent = () => new MouseEvent('mousemove', {
          bubbles: true,
          cancelable: true,
          clientX: startX,
          clientY: dragY,
          button: 0,
          buttons: 1,
        });

        const beforeScrollTop = main.scrollTop;
        startLine.dispatchEvent(new MouseEvent('mousedown', {
          bubbles: true,
          cancelable: true,
          clientX: startX,
          clientY: startY,
          button: 0,
          buttons: 1,
        }));
        document.dispatchEvent(moveEvent());

        const samples = [];
        for (let index = 0; index < 18; index += 1) {
          await wait(60);
          document.dispatchEvent(moveEvent());
          samples.push({
            index,
            scrollTop: main.scrollTop,
            selectionText: view.state.sliceDoc(
              view.state.selection.main.from,
              view.state.selection.main.to
            ),
          });
        }

        document.dispatchEvent(new MouseEvent('mouseup', {
          bubbles: true,
          cancelable: true,
          clientX: startX,
          clientY: dragY,
          button: 0,
          buttons: 0,
        }));
        await wait(120);

        const selection = view.state.selection.main;
        return {
          beforeScrollTop,
          afterScrollTop: main.scrollTop,
          startNeedle,
          selectionFrom: selection.from,
          selectionTo: selection.to,
          selectionText: view.state.sliceDoc(selection.from, selection.to),
          samples,
        };
      },
      measureBacktickPairCaret: () => {
        const view = findView();
        if (!view) return null;
        const selection = view.state.selection.main;
        const line = view.state.doc.lineAt(selection.from);
        const lineDom = Array.from(document.querySelectorAll('.cm-line'))
          .find((node) => node.textContent === '\`\`');
        const textNode = findFirstTextNode(lineDom);
        const firstRange = document.createRange();
        const secondRange = document.createRange();
        if (textNode) {
          firstRange.setStart(textNode, 0);
          firstRange.setEnd(textNode, 1);
          secondRange.setStart(textNode, 1);
          secondRange.setEnd(textNode, 2);
        }
        const firstRect = textNode ? firstRange.getBoundingClientRect() : null;
        const secondRect = textNode ? secondRange.getBoundingClientRect() : null;
        const cursorRect = document.querySelector('.cm-cursor-primary')?.getBoundingClientRect() || null;
        const posBetween = view.coordsAtPos(line.from + 1, 1);
        return {
          lineText: line.text,
          lineFrom: line.from,
          lineTo: line.to,
          selectionFrom: selection.from,
          selectionTo: selection.to,
          cursorLeft: cursorRect?.left ?? null,
          cursorRight: cursorRect?.right ?? null,
          firstLeft: firstRect?.left ?? null,
          firstRight: firstRect?.right ?? null,
          secondLeft: secondRect?.left ?? null,
          secondRight: secondRect?.right ?? null,
          posBetweenLeft: posBetween?.left ?? null,
        };
      },
      findLineClickPoint: (needle) => {
        const line = Array.from(document.querySelectorAll('.cm-line'))
          .find((node) => (node.textContent || '').includes(needle));
        if (!line) return null;
        const rect = line.getBoundingClientRect();
        return {
          x: rect.left + Math.min(Math.max(rect.width * 0.45, 12), Math.max(12, rect.width - 12)),
          y: rect.top + (rect.height / 2),
          text: line.textContent || '',
          height: rect.height,
        };
      },
      snapshot: () => {
        const view = findView();
        const links = Array.from(document.querySelectorAll('.aegis-cm-link')).map((node) => ({
          text: node.textContent,
          url: node.getAttribute('data-aegis-url'),
        }));
        const inlineCodeTexts = Array.from(document.querySelectorAll('.aegis-cm-inline-code')).map((node) => node.textContent || '');
        const headingTextDecorations = Array.from(
          document.querySelectorAll('.aegis-cm-heading-line, .aegis-cm-heading-line *')
        ).map((node) => window.getComputedStyle(node).textDecorationLine);
        const images = Array.from(document.querySelectorAll('.aegis-cm-image-widget img')).map((node) => ({
          alt: node.getAttribute('alt'),
          src: node.getAttribute('src'),
          complete: node.complete,
          naturalWidth: node.naturalWidth,
        }));
        const blockWidgetMetrics = Array.from(document.querySelectorAll('.aegis-cm-block-widget')).map((node) => {
          const style = window.getComputedStyle(node);
          const rect = node.getBoundingClientRect();
          const sourcePos = Number(node.getAttribute('data-source-pos'));
          let lineBlockHeight = null;
          if (view && Number.isFinite(sourcePos)) {
            try {
              lineBlockHeight = view.lineBlockAt(sourcePos).height;
            } catch {
              lineBlockHeight = null;
            }
          }
          return {
            className: node.className,
            marginTop: style.marginTop,
            marginBottom: style.marginBottom,
            height: rect.height,
            sourcePos: Number.isFinite(sourcePos) ? sourcePos : null,
            lineBlockHeight,
            heightDelta: lineBlockHeight === null ? null : Math.abs(lineBlockHeight - rect.height),
          };
        });
        const main = document.querySelector('.aegis-md-main');
        const editor = document.querySelector('.aegis-md-editor');
        const backgroundProbe = document.createElement('span');
        backgroundProbe.style.backgroundColor = 'var(--bg-primary)';
        document.body.appendChild(backgroundProbe);
        const primaryBackground = window.getComputedStyle(backgroundProbe).backgroundColor;
        backgroundProbe.remove();
        const cmScroller = document.querySelector('.aegis-md-codemirror-root .cm-scroller');
        const scrollState = {
          mainOverflowY: main ? window.getComputedStyle(main).overflowY : '',
          mainScrollTop: main?.scrollTop || 0,
          cmScrollerOverflowY: cmScroller ? window.getComputedStyle(cmScroller).overflowY : '',
          cmScrollerScrollTop: cmScroller?.scrollTop || 0,
        };
        return {
          tableHTML: document.querySelector('.aegis-cm-table-widget')?.outerHTML,
          hasEditor: Boolean(document.querySelector('.aegis-md-codemirror-root .cm-editor')),
          oldRoots: document.querySelectorAll('.aegis-md-milkdown-root, .ProseMirror').length,
          editorText: view?.state.doc.toString() || '',
          frontmatterWidgetCount: document.querySelectorAll('.aegis-cm-frontmatter-widget').length,
          frontmatterWidgetText: document.querySelector('.aegis-cm-frontmatter-widget')?.textContent || '',
          links,
          inlineCodeTexts,
          headingTextDecorations,
          bodyText: document.body.innerText,
          codeHeader: document.querySelector('.bubble-md-code-line.is-first')?.getAttribute('data-language') || '',
          codeLineText: Array.from(document.querySelectorAll('.bubble-md-code-line')).map((node) => node.textContent).join('\\n'),
          codeSourceLineTexts: Array.from(document.querySelectorAll('.aegis-cm-code-source-line')).map((node) => node.textContent || ''),
          codeWidgetCount: document.querySelectorAll('.bubble-md-code-line').length,
          horizontalRuleCount: document.querySelectorAll('.bubble-md-horizontal-rule').length,
          tableHeader: document.querySelector('.aegis-cm-table-widget th')?.textContent || '',
          taskCount: document.querySelectorAll('.aegis-cm-task-checkbox').length,
          outlineTriggerTexts: Array.from(document.querySelectorAll('[aria-label="Document outline"] .chat-outline-tick')).map((node) => node.textContent || ''),
          images,
          blockWidgetMetrics,
          scrollState,
          editorBackground: editor ? window.getComputedStyle(editor).backgroundColor : '',
          mainBackground: main ? window.getComputedStyle(main).backgroundColor : '',
          primaryBackground,
        };
      },
    };
  });

  return (
    <ProjectMarkdownEditor
      value={value}
      cwd="/tmp/aegis-md-verify"
      filePath="note.md"
      fileName="note.md"
      saveState="idle"
      saveError={null}
      onChange={setValue}
      onSave={() => {
        saveCountRef.current += 1;
      }}
      onRegisterBridge={(bridge) => {
        bridgeRef.current = bridge;
      }}
    />
  );
}

createRoot(document.getElementById('root')).render(<Harness />);
`;

  const preload = `
const { contextBridge } = require('electron');
const localSvgDataUrl = ${JSON.stringify(localSvgDataUrl)};
const imageReads = [];
const imageUrlResolves = [];

contextBridge.exposeInMainWorld('electron', {
  resolveMarkdownImageAssetUrl: async (cwd, markdownFilePath, imageSrc) => {
    imageUrlResolves.push({ cwd, markdownFilePath, imageSrc });
    return { ok: true, url: localSvgDataUrl, size: 128, mtimeMs: 1234 };
  },
  readMarkdownImageAsset: async (cwd, markdownFilePath, imageSrc) => {
    imageReads.push({ cwd, markdownFilePath, imageSrc });
    return { ok: true, dataUrl: localSvgDataUrl };
  },
  createMarkdownImageAsset: async () => ({
    ok: true,
    relativePath: './created-image.svg',
    name: 'created-image.svg',
  }),
  selectMarkdownImageAsset: async () => ({
    ok: true,
    relativePath: './selected-image.svg',
    name: 'selected-image.svg',
  }),
  __getMarkdownImageReads: () => imageReads.slice(),
  __getMarkdownImageUrlResolves: () => imageUrlResolves.slice(),
});
`;

  const main = `
const { app, BrowserWindow } = require('electron');
// CI runners have Reduce Motion on; tests expect the default motion preference.
app.commandLine.appendSwitch('force-prefers-no-reduced-motion');
app.setPath('userData', process.env.AEGIS_MD_QA_PROFILE);

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForReady(win) {
  for (let index = 0; index < 120; index += 1) {
    const ready = await win.webContents.executeJavaScript('Boolean(window.__AegisMarkdownVerify?.ready)', true);
    if (ready) return;
    await delay(100);
  }
  throw new Error('Markdown harness did not become ready.');
}

async function pressEnter(win) {
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
  await delay(100);
}

async function pressBackquote(win) {
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: '\`' });
  win.webContents.sendInputEvent({ type: 'char', keyCode: '\`' });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: '\`' });
  await delay(30);
}

async function pressBackquotes(win, count) {
  for (let index = 0; index < count; index += 1) {
    await pressBackquote(win);
  }
}

async function insertTextSequence(win, text) {
  for (const char of text) {
    await win.webContents.insertText(char);
    await delay(30);
  }
}

async function clickPoint(win, point) {
  const x = Math.round(point.x);
  const y = Math.round(point.y);
  win.webContents.sendInputEvent({ type: 'mouseMove', x, y });
  win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
  await delay(160);
}

async function findVisibleLineClickPoint(win, needle) {
  const scrollResult = await win.webContents.executeJavaScript(
    \`window.__AegisMarkdownVerify.scrollLineIntoView(\${JSON.stringify(needle)})\`,
    true
  );
  if (!scrollResult) return null;
  await delay(350);
  return win.webContents.executeJavaScript(
    \`window.__AegisMarkdownVerify.findLineClickPoint(\${JSON.stringify(needle)})\`,
    true
  );
}

function withTimeout(promise, ms, message) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms)),
  ]);
}

app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-software-rasterizer');

app.whenReady().then(async () => {
  const logs = [];
  const hardTimeout = setTimeout(() => {
    console.error(JSON.stringify({ ok: false, reason: 'electron-main-timeout', logs }));
    app.exit(2);
  }, 35_000);
  const win = new BrowserWindow({
    width: 1240,
    height: 920,
    show: true,
    webPreferences: {
      backgroundThrottling: false,
      preload: process.env.AEGIS_MD_VERIFY_PRELOAD,
      contextIsolation: true,
      sandbox: false,
    },
  });

  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    logs.push({ level, message, line, sourceId });
  });
  if (process.env.QA_MARKDOWN_DEBUG) {
    const execute = win.webContents.executeJavaScript.bind(win.webContents);
    win.webContents.executeJavaScript = (code, ...args) => {
      console.error('STEP', code.slice(0, 120));
      return execute(code, ...args);
    };
  }

  try {
    await withTimeout(win.loadURL(process.env.AEGIS_MD_VERIFY_URL), 15_000, 'Timed out loading Markdown harness URL.');
    // Keep browser focus deterministic while the user works in another app.
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    win.show();app.focus({steal:true});win.focus();win.webContents.focus();
    await waitForReady(win);
    await delay(300);
    await withTimeout(
      win.webContents.executeJavaScript(
        "Promise.race([Promise.all(Array.from(document.images).map((img) => img.complete ? true : new Promise((resolve) => { img.addEventListener('load', resolve, { once: true }); img.addEventListener('error', resolve, { once: true }); }))), new Promise((resolve) => setTimeout(resolve, 5000))])",
        true
      ),
      7_000,
      'Timed out waiting for Markdown images.'
    );
    await delay(100);

    const initialSnapshot = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.snapshot()', true);
    // The horizontal rule with the caret on its line, then with the caret elsewhere.
    await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.focusRuleLine()', true);
    await delay(150);
    const ruleUnderCaret = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.ruleLine()', true);
    await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.focusAfterInlineProbe()', true);
    await delay(150);
    const ruleAfterCaret = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.ruleLine()', true);
    const imageCacheRebuild = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.rebuildLocalImageWidget()', true);
    if (!imageCacheRebuild) throw new Error('Unable to rebuild local image widget.');
    await delay(100);
    await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.scrollLineIntoView("![Local](./local-image.svg)")', true);
    await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.focusBeforeLocalImage()', true);
    await delay(150);
    await win.webContents.executeJavaScript('window.__mediaNavigationImage=document.querySelector("img[alt=Local]")', true);
    for (const [key, sourceExpected] of [['Down',true],['Down',false],['Up',true],['Up',false]]) {
      win.webContents.sendInputEvent({type:'keyDown',keyCode:key});
      win.webContents.sendInputEvent({type:'keyUp',keyCode:key});
      await delay(120);
      const line=await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.getSelectionLineText()',true);
      if (line.includes('![Local]') !== sourceExpected) throw new Error('Arrow navigation skipped or trapped the image source: '+key+' '+line);
      const stable=await win.webContents.executeJavaScript('!!window.__mediaNavigationImage && window.__mediaNavigationImage===document.querySelector("img[alt=Local]")',true);
      if (!stable) throw new Error('Arrow navigation replaced the image preview.');
    }
    const mediaSourceSelection = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.verifyLocalImageSourceSelection()', true);
    if (!mediaSourceSelection || !mediaSourceSelection.keptSourceOnSelect || mediaSourceSelection.selectedText !== '![Local](./local-image.svg)' || !mediaSourceSelection.collapsedOnExit || mediaSourceSelection.expandedAfterCollapsedDrag) {
      throw new Error('Media source selection check failed: ' + JSON.stringify(mediaSourceSelection));
    }
    const frontmatterClickResult = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.clickFrontmatterWidget()', true);
    if (!frontmatterClickResult) throw new Error('Unable to click front matter widget.');
    await delay(120);
    const frontmatterSelectionLine = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.getSelectionLineText()', true);
    const frontmatterEditSnapshot = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.snapshot()', true);

    const headingClickPoint = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.findLineClickPoint("Heading One")', true);
    if (!headingClickPoint) throw new Error('Unable to find heading line click point.');
    await clickPoint(win, headingClickPoint);
    const headingSelectionLine = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.getSelectionLineText()', true);

    const paragraphClickPoint = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.findLineClickPoint("This line has")', true);
    if (!paragraphClickPoint) throw new Error('Unable to find paragraph line click point.');
    await clickPoint(win, paragraphClickPoint);
    const paragraphSelectionLine = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.getSelectionLineText()', true);

    await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.scrollLineIntoView("Reverse Selection Heading")', true);
    await delay(180);
    const reverseHeadingSelection = await win.webContents.executeJavaScript(
      'window.__AegisMarkdownVerify.simulateReverseSelection("Reverse selection paragraph below heading.", "Reverse Selection Heading", "Reverse Selection Subheading")',
      true
    );
    if (!reverseHeadingSelection) throw new Error('Unable to simulate reverse heading selection.');
    const reverseHeadingBefore = reverseHeadingSelection.samples?.[0] || null;
    const reverseSelectionText = reverseHeadingSelection.selectionText || '';

    const afterCodeClickPoint = await findVisibleLineClickPoint(win, 'Paragraph immediately after code preview.');
    if (!afterCodeClickPoint) throw new Error('Unable to find after-code paragraph line click point.');
    await clickPoint(win, afterCodeClickPoint);
    const afterCodeSelectionLine = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.getSelectionLineText()', true);

    const afterTableClickPoint = await findVisibleLineClickPoint(win, 'Paragraph immediately after table preview.');
    if (!afterTableClickPoint) throw new Error('Unable to find after-table paragraph line click point.');
    await clickPoint(win, afterTableClickPoint);
    const afterTableSelectionLine = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.getSelectionLineText()', true);

    await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.focusAfterInlineProbe()', true);
    await pressBackquote(win);
    await insertTextSequence(win, 'hello');
    await pressBackquote(win);
    await delay(80);
    const afterInlineClosingSnapshot = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.snapshot()', true);
    await insertTextSequence(win, ' ');
    await delay(100);
    const afterInline = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.getViewText()', true);
    const afterInlineSpaceSnapshot = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.snapshot()', true);

    await win.webContents.executeJavaScript('document.querySelector(".aegis-cm-task-checkbox").click()', true);
    await delay(100);
    const afterTask = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.getViewText()', true);

    await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.focusEnd()', true);
    await win.webContents.insertText('\\n\\n');
    await pressBackquote(win);
    await delay(100);
    const backtickPairCaret = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.measureBacktickPairCaret()', true);

    await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.focusEnd()', true);
    await win.webContents.insertText('\\n');
    await pressBackquotes(win, 3);
    await delay(100);
    const afterFence = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.getViewText()', true);
    const afterFenceSelectionLine = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.getSelectionLineText()', true);
    const afterFenceSnapshot = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.snapshot()', true);

    const outlineJumpStart = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.clickOutlineItem("Deep Target")', true);
    if (!outlineJumpStart) throw new Error('Unable to click Deep Target outline item.');
    await delay(900);
    const outlineScrollTop = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.getMainScrollTop()', true);
    const outlineTargetPosition = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.getLineViewportPosition("Deep Target")', true);
    const deepParagraphClickPoint = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.findLineClickPoint("Target paragraph after the outline jump.")', true);
    if (!deepParagraphClickPoint) throw new Error('Unable to find deep paragraph line click point.');
    await clickPoint(win, deepParagraphClickPoint);
    const deepParagraphSelectionLine = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.getSelectionLineText()', true);

    await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.scrollLineIntoView("Tail paragraph 10")', true);
    await delay(180);
    const upwardAutoscrollSelection = await win.webContents.executeJavaScript(
      'window.__AegisMarkdownVerify.simulateUpwardAutoscrollSelection("Tail paragraph 10")',
      true
    );
    if (!upwardAutoscrollSelection) throw new Error('Unable to simulate upward autoscroll selection.');

    // Regression: an unterminated triple-backtick fence already present in a
    // document must NOT swallow the content below it into a code block.
    await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.focusEnd()', true);
    await win.webContents.insertText('\\n\\n\`\`\`\\n\\nSWALLOW_PROBE_BELOW_FENCE\\n\\nSWALLOW_PROBE_TAIL_LINE');
    await delay(80);
    const midFenceFocus = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.focusAboveLastFence()', true);
    if (!midFenceFocus) throw new Error('Unable to position caret above the mid-document fence.');
    await delay(200);
    const midFenceSnapshot = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.snapshot()', true);

    const imageReads = await win.webContents.executeJavaScript('window.electron.__getMarkdownImageReads()', true);
    const imageUrlResolves = await win.webContents.executeJavaScript('window.electron.__getMarkdownImageUrlResolves()', true);
    const finalFullValue = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.getValue()', true);
    const finalSnapshot = await win.webContents.executeJavaScript('window.__AegisMarkdownVerify.snapshot()', true);

    console.log(JSON.stringify({
      ok: true,
      initialSnapshot,
      ruleUnderCaret,
      ruleAfterCaret,
      imageCacheRebuild,
      frontmatterClickResult,
      frontmatterSelectionLine,
      frontmatterEditSnapshot,
      finalSnapshot,
      afterInline,
      afterInlineClosingSnapshot,
      afterInlineSpaceSnapshot,
      backtickPairCaret,
      afterFence,
      afterFenceSelectionLine,
      afterFenceSnapshot,
      afterTask,
      headingClickPoint,
      headingSelectionLine,
      paragraphClickPoint,
      paragraphSelectionLine,
      reverseHeadingBefore,
      reverseHeadingSelection,
      reverseSelectionText,
      afterCodeClickPoint,
      afterCodeSelectionLine,
      afterTableClickPoint,
      afterTableSelectionLine,
      outlineJumpStart,
      outlineScrollTop,
      outlineTargetPosition,
      deepParagraphClickPoint,
      deepParagraphSelectionLine,
      upwardAutoscrollSelection,
      midFenceSnapshot,
      finalFullValue,
      imageReads,
      imageUrlResolves,
      logs,
    }));
    clearTimeout(hardTimeout);
    app.exit(0);
  } catch (error) {
    console.error(error instanceof Error ? error.stack : String(error));
    console.error(JSON.stringify({ ok: false, logs }));
    clearTimeout(hardTimeout);
    app.exit(1);
  }
});
`;

  await writeFile(path.join(tmpDir, 'index.html'), '<!doctype html><html><head><meta charset="UTF-8" /><title>Markdown Editor Verify</title></head><body><div id="root"></div><script type="module" src="./harness.tsx"></script></body></html>');
  await writeFile(path.join(tmpDir, 'harness.tsx'), harness);
  await writeFile(path.join(tmpDir, 'preload.cjs'), preload);
  await writeFile(path.join(tmpDir, 'electron-main.cjs'), main);
  await writeFile(path.join(tmpDir, 'remote.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="420"><rect width="720" height="420" fill="#2563eb"/><text x="36" y="220" font-size="44" fill="white">remote</text></svg>');
}

async function main() {
  const tmpDir = await mkdtemp(path.join(projectRoot, 'aegis-md-verify-'));
  let server;
  try {
    await writeHarnessFiles(tmpDir);
    server = await createServer({
      cacheDir: path.join(os.tmpdir(), path.basename(tmpDir), 'vite-cache'),
      root: projectRoot,
      configFile: path.join(projectRoot, 'vite.config.ts'),
      server: {
        hmr: false,
        host: '127.0.0.1',
        port: 0,
        strictPort: false,
      },
    });
    await server.listen();
    const baseUrl = server.resolvedUrls?.local?.[0];
    assert(baseUrl, 'Vite did not report a local URL.');
    const harnessUrl = new URL(`${path.basename(tmpDir)}/index.html`, baseUrl).href;
    const { stdout } = await runElectron(path.join(tmpDir, 'electron-main.cjs'), {
      AEGIS_MD_VERIFY_URL: harnessUrl,
      AEGIS_MD_QA_PROFILE: path.join(tmpDir, 'user-data'),
      BUBBLE_HOME: path.join(tmpDir, 'agent-data'),
      AEGIS_MD_VERIFY_PRELOAD: path.join(tmpDir, 'preload.cjs'),
    });
    const resultLine = stdout.trim().split('\n').filter(Boolean).pop();
    assert(resultLine, 'Electron did not return verification JSON.');
    const result = JSON.parse(resultLine);
    assert(result.ok, 'Electron verification returned ok=false.');

    const {
      initialSnapshot,
      ruleUnderCaret,
      ruleAfterCaret,
      imageCacheRebuild,
      frontmatterClickResult,
      frontmatterSelectionLine,
      frontmatterEditSnapshot,
      finalSnapshot,
      afterInline,
      afterInlineClosingSnapshot,
      afterInlineSpaceSnapshot,
      backtickPairCaret,
      afterFence,
      afterFenceSelectionLine,
      afterFenceSnapshot,
      afterTask,
      headingClickPoint,
      headingSelectionLine,
      paragraphClickPoint,
      paragraphSelectionLine,
      reverseHeadingBefore,
      reverseHeadingSelection,
      reverseSelectionText,
      afterCodeClickPoint,
      afterCodeSelectionLine,
      afterTableClickPoint,
      afterTableSelectionLine,
      outlineJumpStart,
      outlineScrollTop,
      outlineTargetPosition,
      deepParagraphClickPoint,
      deepParagraphSelectionLine,
      upwardAutoscrollSelection,
      midFenceSnapshot,
      finalFullValue,
      imageReads,
      imageUrlResolves,
      logs,
    } = result;
    if(process.env.QA_MARKDOWN_DEBUG) console.log(initialSnapshot.tableHTML);
    assert(initialSnapshot.hasEditor, 'CodeMirror editor did not mount.');
    assert(
      initialSnapshot.editorBackground === initialSnapshot.primaryBackground
        && initialSnapshot.mainBackground === initialSnapshot.primaryBackground,
      `Markdown surfaces should match the primary background: ${JSON.stringify({
        editor: initialSnapshot.editorBackground,
        main: initialSnapshot.mainBackground,
        primary: initialSnapshot.primaryBackground,
      })}`
    );
    assert(initialSnapshot.oldRoots === 0, 'Old Milkdown/ProseMirror roots are still present.');
    assert(
      initialSnapshot.scrollState?.mainOverflowY === 'auto' || initialSnapshot.scrollState?.mainOverflowY === 'scroll',
      `Markdown editor should use the outer main viewport as the scroll container: ${JSON.stringify(initialSnapshot.scrollState)}`
    );
    assert(
      initialSnapshot.scrollState?.cmScrollerOverflowY === 'visible',
      `CodeMirror inner scroller should not be a competing scroll container: ${JSON.stringify(initialSnapshot.scrollState)}`
    );
    assert(
      (initialSnapshot.blockWidgetMetrics || []).length >= 3,
      `Expected measured block widgets for front matter and images: ${JSON.stringify(initialSnapshot.blockWidgetMetrics)}`
    );
    const blockWidgetMarginViolations = initialSnapshot.blockWidgetMetrics.filter((metric) => (
      Number.parseFloat(metric.marginTop) !== 0 || Number.parseFloat(metric.marginBottom) !== 0
    ));
    assert(
      blockWidgetMarginViolations.length === 0,
      `Block widget roots must not use vertical margins because CodeMirror does not include them in block height maps: ${JSON.stringify(blockWidgetMarginViolations)}`
    );
    const blockWidgetHeightViolations = initialSnapshot.blockWidgetMetrics.filter((metric) => (
      metric.lineBlockHeight !== null
        && Number.isFinite(metric.heightDelta)
        && metric.height > 0
        && metric.heightDelta > 4
    ));
    assert(
      blockWidgetHeightViolations.length === 0,
      `CodeMirror block height map drifted from measured widget heights: ${JSON.stringify(blockWidgetHeightViolations)}`
    );
    assert(
      initialSnapshot.frontmatterWidgetCount === 1
        && initialSnapshot.frontmatterWidgetText.includes('tags')
        && initialSnapshot.frontmatterWidgetText.includes('markdown'),
      `Front matter metadata card did not render: ${JSON.stringify({
        count: initialSnapshot.frontmatterWidgetCount,
        text: initialSnapshot.frontmatterWidgetText,
      })}`
    );
    assert(initialSnapshot.editorText.startsWith('---\ntitle: Harness'), 'CodeMirror source lost the front matter block.');
    assert(!initialSnapshot.bodyText.includes('---\ntitle: Harness'), 'Front matter source is visible while metadata preview is inactive.');
    assert(!initialSnapshot.bodyText.includes('\ntags:\n'), 'Front matter field source is visible while metadata preview is inactive.');
    assert(
      frontmatterSelectionLine.includes('title: Harness'),
      `Clicking front matter preview did not enter source editing mode: ${JSON.stringify({ frontmatterClickResult, frontmatterSelectionLine })}`
    );
    assert(frontmatterEditSnapshot.frontmatterWidgetCount === 0, 'Front matter preview stayed visible while cursor was inside the source block.');
    assert(initialSnapshot.links.some((link) => link.text === 'Baidu' && link.url === 'www.baidu.com'), 'Markdown link label did not render as a clickable link.');
    assert(initialSnapshot.links.some((link) => link.text === 'https://example.com/plain' && link.url === 'https://example.com/plain'), 'Bare URL did not render as a clickable link.');
    assert(!initialSnapshot.bodyText.includes('[Baidu](www.baidu.com)'), 'Markdown link source syntax is visible in live preview.');
    assert(initialSnapshot.codeHeader.includes('ts'), 'Code block header did not render.');
    assert(initialSnapshot.codeLineText.includes('const value = 1;'), 'Code block body did not render.');
    assert(initialSnapshot.codeWidgetCount >= 1, 'Code block did not retain directly editable lines.');
    assert(initialSnapshot.horizontalRuleCount === 1, 'Markdown horizontal rule did not render in live preview.');
    // With the caret on its line, the rule shows what was typed; elsewhere, the rule.
    assert(ruleUnderCaret && !ruleUnderCaret.rule && ruleUnderCaret.sourceShown && ruleUnderCaret.text.trim() === '---', `The rule under the caret should show its source: ${JSON.stringify(ruleUnderCaret)}`);
    assert(ruleAfterCaret && ruleAfterCaret.rule && !ruleAfterCaret.sourceShown && ruleAfterCaret.background.includes('gradient'), `The rule should draw again once the caret leaves it: ${JSON.stringify(ruleAfterCaret)}`);
    assert(
      initialSnapshot.headingTextDecorations.length > 0
        && initialSnapshot.headingTextDecorations.every((value) => value === 'none'),
      `Markdown headings should not render underlines: ${JSON.stringify(initialSnapshot.headingTextDecorations)}`
    );
    assert(initialSnapshot.tableHeader === 'Name', 'Markdown table preview did not render.');
    assert(initialSnapshot.taskCount === 1, 'Task checkbox widget did not render.');
    assert(
      headingSelectionLine.includes('# Heading One'),
      `Clicking the rendered heading selected the wrong source line: ${JSON.stringify({ headingClickPoint, headingSelectionLine })}`
    );
    assert(
      paragraphSelectionLine.includes('This line has'),
      `Clicking the rendered paragraph selected the wrong source line: ${JSON.stringify({ paragraphClickPoint, paragraphSelectionLine })}`
    );
    assert(reverseHeadingBefore, 'Unable to measure reverse selection heading before selection.');
    assert(
      reverseHeadingSelection?.samples?.filter(Boolean).length >= 4,
      `Reverse heading selection did not collect enough geometry samples: ${JSON.stringify(reverseHeadingSelection)}`
    );
    {
      const samples = reverseHeadingSelection.samples.filter(Boolean);
      const heights = samples.map((sample) => sample.height).filter((value) => Number.isFinite(value));
      const offsets = samples.map((sample) => sample.offset).filter((value) => Number.isFinite(value));
      const scrollTops = samples.map((sample) => sample.scrollTop).filter((value) => Number.isFinite(value));
      const heightDelta = Math.max(...heights) - Math.min(...heights);
      const offsetDelta = Math.max(...offsets) - Math.min(...offsets);
      const scrollDelta = Math.max(...scrollTops) - Math.min(...scrollTops);
      assert(
        heightDelta <= 2,
        `Reverse selection through headings changed heading line height: ${JSON.stringify({ heightDelta, reverseHeadingBefore, reverseHeadingSelection })}`
      );
      assert(
        offsetDelta <= 2,
        `Reverse selection through headings moved the heading line: ${JSON.stringify({ offsetDelta, reverseHeadingBefore, reverseHeadingSelection })}`
      );
      assert(
        scrollDelta <= 2,
        `Reverse selection through headings changed the main scroll position: ${JSON.stringify({ scrollDelta, reverseHeadingBefore, reverseHeadingSelection })}`
      );
    }
    assert(
      reverseSelectionText.includes('Reverse Selection Subheading')
        && reverseSelectionText.includes('Reverse selection paragraph below heading.'),
      `Reverse selection did not cover the expected heading section: ${JSON.stringify({ reverseSelectionText, reverseHeadingSelection })}`
    );
    assert(
      afterCodeSelectionLine.includes('Paragraph immediately after code preview.'),
      `Clicking a line after a rendered code widget selected the wrong source line: ${JSON.stringify({ afterCodeClickPoint, afterCodeSelectionLine })}`
    );
    assert(
      afterTableSelectionLine.includes('Paragraph immediately after table preview.'),
      `Clicking a line after a rendered table widget selected the wrong source line: ${JSON.stringify({ afterTableClickPoint, afterTableSelectionLine })}`
    );
    assert(
      outlineScrollTop > outlineJumpStart.before + 100,
      `Clicking an outline item did not scroll the main editor viewport: ${JSON.stringify({ outlineJumpStart, outlineScrollTop })}`
    );
    assert(
      outlineTargetPosition && outlineTargetPosition.offset >= 48 && outlineTargetPosition.offset <= 260,
      `Outline jump did not place the target heading in view: ${JSON.stringify({ outlineScrollTop, outlineTargetPosition })}`
    );
    assert(
      deepParagraphSelectionLine.includes('Target paragraph after the outline jump.'),
      `Clicking a line after rendered image widgets selected the wrong source line: ${JSON.stringify({ deepParagraphClickPoint, deepParagraphSelectionLine })}`
    );
    assert(
      upwardAutoscrollSelection.afterScrollTop < upwardAutoscrollSelection.beforeScrollTop - 120,
      `Dragging selection above the editor did not autoscroll upward: ${JSON.stringify(upwardAutoscrollSelection)}`
    );
    assert(
      upwardAutoscrollSelection.selectionText.includes('Tail paragraph 10')
        && upwardAutoscrollSelection.selectionText.length > 80,
      `Upward autoscroll selection did not keep extending the selected text: ${JSON.stringify(upwardAutoscrollSelection)}`
    );
    assert(
      initialSnapshot.outlineTriggerTexts.length > 0
        && initialSnapshot.outlineTriggerTexts.every((text) => text.trim() === ''),
      `Outline trigger should render tick marks without heading text: ${JSON.stringify(initialSnapshot.outlineTriggerTexts)}`
    );
    assert(
      initialSnapshot.images.some((image) => image.alt === 'Remote' && /^http:\/\/127\.0\.0\.1:/.test(image.src)),
      `Remote image URL did not render as an image: ${JSON.stringify(initialSnapshot.images)}`
    );
    assert(
      initialSnapshot.images.some((image) => image.alt === 'Local' && image.src.startsWith('data:image/svg+xml')),
      `Local image did not render from Electron asset resolver: ${JSON.stringify(initialSnapshot.images)}`
    );
    assert(
      imageUrlResolves.some((read) => read.imageSrc === './local-image.svg'),
      `Local image URL resolver was not called: ${JSON.stringify(imageUrlResolves)}`
    );
    assert(
      imageReads.length === 0,
      `Local image data reader should not be called when URL resolver is available: ${JSON.stringify(imageReads)}`
    );
    assert(
      imageCacheRebuild.afterUrlResolveCount === imageCacheRebuild.beforeUrlResolveCount
        && imageCacheRebuild.afterReadCount === imageCacheRebuild.beforeReadCount,
      `Rebuilding the local image widget bypassed the image source cache: ${JSON.stringify(imageCacheRebuild)}`
    );
    assert(afterInline.includes('Inline probe: `hello` anchor'), 'Backquote key input did not preserve inline code source markers: ' + JSON.stringify(afterInline.slice(-300)));
    const inlineMarkersHiddenOutside =
      !afterInlineClosingSnapshot.bodyText.includes('`hello`')
      && afterInlineClosingSnapshot.inlineCodeTexts.includes('hello');
    assert(
      inlineMarkersHiddenOutside,
      'Inline code should hide markers once the caret is outside the closing backtick, matching Codex. bodyHasRawMarkers='
        + afterInlineClosingSnapshot.bodyText.includes('`hello`')
        + ' inlineCodeTexts=' + JSON.stringify(afterInlineClosingSnapshot.inlineCodeTexts)
    );
    assert(
      afterInlineSpaceSnapshot.inlineCodeTexts.includes('hello')
        && !afterInlineSpaceSnapshot.bodyText.includes('`hello`'),
      `Inline code did not render after leaving the edited line: ${JSON.stringify({
        inlineCodeTexts: afterInlineSpaceSnapshot.inlineCodeTexts,
        bodyText: afterInlineSpaceSnapshot.bodyText,
      })}`
    );
    assert(
      backtickPairCaret
        && backtickPairCaret.lineText === '``'
        && backtickPairCaret.selectionFrom === backtickPairCaret.lineFrom + 1
        && backtickPairCaret.selectionTo === backtickPairCaret.lineFrom + 1,
      `Single backtick key input did not create an inline-code pair with the cursor in the middle: ${JSON.stringify(backtickPairCaret)}`
    );
    assert(
      typeof backtickPairCaret.posBetweenLeft === 'number'
        && typeof backtickPairCaret.firstRight === 'number'
        && typeof backtickPairCaret.secondLeft === 'number'
        && backtickPairCaret.posBetweenLeft >= backtickPairCaret.firstRight - 1
        && backtickPairCaret.posBetweenLeft <= backtickPairCaret.secondLeft + 1,
      `Inline-code pair visual caret is not between the paired markers: ${JSON.stringify(backtickPairCaret)}`
    );
    assert(
      afterFence.includes('\n```\n\n```'),
      `Manual multi-line code fence input did not preserve split fence markers. Tail: ${JSON.stringify(afterFence.slice(-120))}`
    );
    assert(
      afterFenceSelectionLine === '',
      `Triple backtick completion did not leave the cursor on the editable blank code line: ${JSON.stringify(afterFenceSelectionLine)}`
    );
    assert(
      afterFenceSnapshot.codeWidgetCount >= 2
        && !afterFenceSnapshot.codeLineText.includes('```'),
      `Triple backtick completion did not render a clean editable fenced block: ${JSON.stringify(afterFenceSnapshot.codeSourceLineTexts)}`
    );
    assert(
      midFenceSnapshot.editorText.includes('SWALLOW_PROBE_BELOW_FENCE'),
      'Mid-document fence probe text was lost from the source.'
    );
    assert(
      !midFenceSnapshot.codeLineText.includes('SWALLOW_PROBE_BELOW_FENCE'),
      'An unterminated code fence swallowed the content below it into a code block (the rest of the document collapsed into code chrome). codeLineText='
        + JSON.stringify(midFenceSnapshot.codeLineText.slice(0, 200))
    );
    assert(afterTask.includes('- [x] todo item'), 'Task checkbox click did not update Markdown source.');
    assert(finalFullValue.startsWith('---\ntitle: Harness'), 'Full Markdown value lost its front matter.');
    assert(finalFullValue.includes('- [x] todo item'), 'Full Markdown value did not include body edits.');
    assert(finalSnapshot.oldRoots === 0, 'Old editor roots appeared after interactions.');

    const severeLogs = logs.filter((entry) => entry.level >= 3 && !String(entry.message).includes('Download the React DevTools'));
    assert(severeLogs.length === 0, `Browser console emitted errors: ${JSON.stringify(severeLogs)}`);
    console.log('markdown editor verification passed');
  } finally {
    if (server) await server.close();
    await rm(tmpDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exit(1);
});
