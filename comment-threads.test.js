import test from 'node:test';
import assert from 'node:assert/strict';
import { orderComments } from './client/comment-threads.js';

const summary = comments => orderComments(comments).map(({ comment, depth }) => [comment._id, depth]);

test('places replies and nested replies below their parent', () => {
  assert.deepEqual(summary([
    { _id: 'first' }, { _id: 'second' },
    { _id: 'reply', parent: 'first' }, { _id: 'nested', parent: 'reply' },
    { _id: 'another', parent: 'first' },
  ]), [['first', 0], ['reply', 1], ['nested', 2], ['another', 1], ['second', 0]]);
});

test('retains orphaned and cyclic comments without looping', () => {
  assert.deepEqual(summary([
    { _id: 'orphan', parent: 'missing' }, { _id: 'self', parent: 'self' },
    { _id: 'one', parent: 'two' }, { _id: 'two', parent: 'one' },
  ]), [['orphan', 0], ['self', 0], ['one', 0], ['two', 1]]);
});
