const { test } = require('node:test');
const assert = require('node:assert');
const axios = require('axios');

// Fake the database and HTTP client before app.js loads them
const dbPath = require.resolve('../db');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { addLog: async () => null } };

let get;
axios.create = () => ({ get: url => get(url) });

const { registerHandlers } = require('../app');

const TXID = 'a'.repeat(64);
const TX_URL = `https://mempool.space/api/tx/${TXID}`;
const TIP_URL = 'https://mempool.space/api/blocks/tip/height';

// Run "/tx <input>" against canned responses and return the replies and requests
async function tx(input, responses = {}) {
  const requests = [];
  get = async url => {
    requests.push(url);
    const response = responses[url];
    if (response === undefined) throw new Error(`Unexpected request: ${url}`);
    if (response instanceof Error) throw response;
    return { data: response };
  };

  const handlers = [];
  const replies = [];
  registerHandlers({
    onText: (regex, handler) => handlers.push([regex, handler]),
    sendMessage: async (id, text) => replies.push(text),
  }, null);

  const text = `/tx ${input}`;
  const msg = { text, message_id: 1, chat: { id: 1 }, from: { id: 1, first_name: 'Test' } };
  for (const [regex, handler] of handlers) {
    const match = text.match(regex);
    if (match) await handler(msg, match);
  }
  return { replies, requests };
}

const httpError = status => Object.assign(new Error(`HTTP ${status}`), { response: { status } });

test('rejects an invalid transaction ID without calling the API', async () => {
  const { replies, requests } = await tx('not-a-txid');
  assert.deepStrictEqual(replies, ['That is not a valid transaction ID (64 hex characters).']);
  assert.deepStrictEqual(requests, []);
});

test('reports an unknown transaction', async () => {
  const { replies } = await tx(TXID, { [TX_URL]: httpError(404) });
  assert.deepStrictEqual(replies, ['Transaction not found.']);
});

test('reports 0 confirmations for an unconfirmed transaction', async () => {
  const { replies } = await tx(TXID, { [TX_URL]: { status: { confirmed: false } } });
  assert.deepStrictEqual(replies, ['The transaction has: 0 confirmations.']);
});

test('counts the block holding the transaction as the first confirmation', async () => {
  const { replies } = await tx(TXID, {
    [TX_URL]: { status: { confirmed: true, block_height: 100 } },
    [TIP_URL]: 102,
  });
  assert.deepStrictEqual(replies, ['The transaction has: 3 confirmations.']);
});

test('apologises when the API fails', async t => {
  t.mock.method(console, 'error', () => {});
  const { replies } = await tx(TXID, { [TX_URL]: httpError(500) });
  assert.deepStrictEqual(replies, ['Sorry, something went wrong. Please try again later.']);
});
