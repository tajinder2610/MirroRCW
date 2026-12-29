import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutShapeText } from './client/shape-text.js';

const measure = (text, size) => Array.from(text).length * size / 2;

test('centers a bounded text area and truncates overflowing multiline text', () => {
  const layout = layoutShapeText({ type: 'rect', w: 100, h: 60, text: 'one two three four five six seven eight nine ten' }, measure);
  assert.ok(layout.fontSize > 16);
  assert.ok(layout.lines.join(' ').endsWith('...'));
  assert.ok(layout.lines.length * layout.fontSize * 1.2 <= layout.height - 2 * layout.padding + 1e-6);
  for (const line of layout.lines) assert.ok(measure(line, layout.fontSize) <= layout.width - 2 * layout.padding);
});

test('retains fitting text and handles explicit line breaks and long words', () => {
  const fit = layoutShapeText({ type: 'sticky', w: 160, h: 120, text: 'Hello\nworld' }, measure);
  assert.deepEqual(fit.lines, ['Hello', 'world']);
  const long = layoutShapeText({ type: 'rect', w: 80, h: 40, text: 'abcdefghijklmno' }, measure);
  assert.ok(long.lines.at(-1).endsWith('...'));
  assert.ok(measure(long.lines.at(-1), long.fontSize) <= long.width - 2 * long.padding);
});

test('keeps the ellipse text box inside the ellipse, including small shapes', () => {
  const layout = layoutShapeText({ type: 'ellipse', w: 30, h: 30, text: 'A very long label' }, measure);
  assert.ok(layout.fontSize < 20);
  assert.ok(Math.abs((layout.width / 30) ** 2 + (layout.height / 30) ** 2 - 1) < 1e-10);
  assert.ok(layout.lines.at(-1).endsWith('...'));
  assert.ok(measure(layout.lines.at(-1), layout.fontSize) <= layout.width - 2 * layout.padding + 1e-6);
});
