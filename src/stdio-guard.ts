// SPDX-License-Identifier: AGPL-3.0-or-later
// MCP over stdio uses stdout exclusively for JSON-RPC. Any stray console output
// (from us or from mineflayer / minecraft-protocol) would corrupt the stream,
// so every console method is redirected to stderr. Import this module first.
const toStderr = (...args: unknown[]): void => {
  console.error(...args);
};

console.log = toStderr;
console.info = toStderr;
console.debug = toStderr;
console.warn = toStderr;
console.trace = toStderr;

export {};
