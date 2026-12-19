import assert from 'node:assert/strict';
import test from 'node:test';
import { recoverConversation, replayHistory, retrySnapshot } from '../src/lib/chatHistory.ts';
import type { ChatMessage, Conversation } from '../src/types/chat.ts';

function message(
  id: string,
  role: ChatMessage['role'],
  content: string,
  status?: string,
): ChatMessage {
  // Include legacy persisted statuses even while the shared type is being updated.
  return { id, role, content, createdAt: 100, ...(status === undefined ? {} : { status }) } as ChatMessage;
}

function conversation(messages: ChatMessage[], previousInteractionId?: string): Conversation {
  return {
    id: 'conversation-1', title: 'Offline regression', createdAt: 100, updatedAt: 200,
    messages, ...(previousInteractionId === undefined ? {} : { previousInteractionId }),
  };
}

test('replay includes nonblank users and only done assistants, in order, with role/content only', () => {
  const done = {
    ...message('a-done', 'assistant', 'Complete answer', 'done'),
    citations: [{ id: 'citation', title: 'Offline fixture' }],
    error: 'old metadata',
  };
  assert.deepEqual(replayHistory([
    message('u-blank', 'user', ' \n\t '),
    message('u-1', 'user', '  Keep my spacing  '),
    message('a-preparing', 'assistant', 'Preparing fragment', 'preparing'),
    message('a-searching', 'assistant', 'Search fragment', 'searching'),
    message('a-generating', 'assistant', 'Partial answer', 'generating'),
    message('a-error', 'assistant', 'Failed fragment', 'error'),
    message('a-interrupted', 'assistant', 'Interrupted fragment', 'interrupted'),
    message('a-legacy', 'assistant', 'Legacy fragment'),
    done,
    message('u-2', 'user', 'Next question'),
  ]), [
    { role: 'user', content: '  Keep my spacing  ' },
    { role: 'assistant', content: 'Complete answer' },
    { role: 'user', content: 'Next question' },
  ]);
});

test('replay of empty history is empty', () => {
  assert.deepEqual(replayHistory([]), []);
});

for (const status of ['preparing', 'searching', 'generating', undefined]) {
  test(`recovery interrupts persisted ${status ?? 'missing-status'} assistants and preserves content`, () => {
    const user = message('u', 'user', 'Question');
    const completed = message('done', 'assistant', 'Earlier complete answer', 'done');
    const pending = {
      ...message('pending', 'assistant', 'Keep this partial content', status),
      error: 'stale error',
      citations: [{ id: 'source', title: 'Saved source' }],
    };
    const recovered = recoverConversation(conversation([user, completed, pending], 'old-interaction'));
    assert.deepEqual(recovered.messages[0], user);
    assert.deepEqual(recovered.messages[1], completed);
    assert.deepEqual(recovered.messages[2], {
      ...pending, status: 'interrupted', error: 'Response interrupted',
    });
    assert.equal(recovered.previousInteractionId, undefined);
  });
}

test('recovery preserves done assistants and a valid interaction chain', () => {
  const original = conversation([
    message('u', 'user', 'Question'),
    message('a', 'assistant', 'Complete answer', 'done'),
  ], 'valid-interaction');
  assert.deepEqual(recoverConversation(original), original);
});

for (const status of ['error', 'interrupted']) {
  test(`recovery clears interaction chain for an existing ${status} assistant`, () => {
    const failed = { ...message('a', 'assistant', 'Saved fragment', status), error: 'Saved error' };
    const recovered = recoverConversation(conversation([
      message('u', 'user', 'Question'), failed,
      message('later-done', 'assistant', 'Later complete answer', 'done'),
    ], 'stale-interaction'));
    assert.equal(recovered.previousInteractionId, undefined);
    assert.deepEqual(recovered.messages[1], failed);
  });
}

test('retry returns exact prefix before the preceding user, without failed or later branch', () => {
  const prefix = [
    message('u-1', 'user', 'First question'),
    message('a-1', 'assistant', 'First answer', 'done'),
  ];
  const original = conversation([
    ...prefix,
    message('u-2', 'user', '  Retry this question  '),
    message('a-2', 'assistant', 'Failed partial answer', 'error'),
    message('u-3', 'user', 'Later question'),
    message('a-3', 'assistant', 'Later answer', 'done'),
  ], 'later-interaction');
  const result = retrySnapshot(original, 'a-2');
  assert.ok(result);
  assert.equal(result.question, '  Retry this question  ');
  assert.deepEqual(result.conversation.messages, prefix);
  assert.equal(result.conversation.previousInteractionId, undefined);
  assert.equal(result.conversation.id, original.id);
  // The caller adds the question once; replay must contain no duplicate retry turn.
  assert.deepEqual(replayHistory([
    ...result.conversation.messages,
    message('retry-user', 'user', result.question),
  ]), [
    { role: 'user', content: 'First question' },
    { role: 'assistant', content: 'First answer' },
    { role: 'user', content: '  Retry this question  ' },
  ]);
});

test('retry of the first turn returns an empty prefix', () => {
  const result = retrySnapshot(conversation([
    message('u', 'user', 'First question'),
    message('a', 'assistant', 'Partial', 'interrupted'),
    message('later', 'user', 'Discard this branch'),
  ], 'stale-interaction'), 'a');
  assert.ok(result);
  assert.equal(result.question, 'First question');
  assert.deepEqual(result.conversation.messages, []);
  assert.equal(result.conversation.previousInteractionId, undefined);
});

test('retry returns null when the target is absent or has no preceding user', () => {
  assert.equal(retrySnapshot(conversation([]), 'missing'), null);
  assert.equal(retrySnapshot(conversation([
    message('orphan', 'assistant', 'Partial', 'error'),
    message('later-user', 'user', 'Too late'),
  ]), 'orphan'), null);
});
