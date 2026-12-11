'use strict';
const { AsyncLocalStorage } = require('node:async_hooks');
const storage = new AsyncLocalStorage();
const accounts = new Set(['2510044', '2510058']);
function legacyNumber() { return storage.getStore() || '2510044'; }
function withLegacyScope(number, work) {
 if (!accounts.has(number)) throw new Error('利用できないアカウントです。');
 return storage.run(number, work);
}
module.exports = { legacyNumber, withLegacyScope, accounts };
