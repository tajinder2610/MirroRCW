import test from 'node:test';
import assert from 'node:assert/strict';
import { connectorEndpoints, connectorLabelBounds } from './client/board-geometry.js';

test('preserves free connector direction and centers its label', () => {
  const points = connectorEndpoints({ x: 80, y: 90, w: -50, h: -20 }, {});
  assert.deepEqual(points, [80, 90, 30, 70]);
  assert.deepEqual(connectorLabelBounds(points), { x: -5, y: 60, w: 120, h: 40 });
});

test('uses current shape centers for attached connectors', () => {
  const shapes = { a: { x: 10, y: 20, w: 60, h: 40 }, b: { x: 100, y: 90, w: 20, h: 30 } };
  assert.deepEqual(connectorEndpoints({ x: 0, y: 0, w: 0, h: 0, from: 'a', to: 'b' }, shapes), [40, 40, 110, 105]);
});
