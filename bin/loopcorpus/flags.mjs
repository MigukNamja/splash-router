import assert from "node:assert/strict";

export function parseFlags(argv, handlers, defaults) {
  assert(Array.isArray(argv), `parseFlags expects an argument list, received ${typeof argv}`);
  assert(typeof handlers === "object" && handlers !== null, `parseFlags expects a flag handler table, received ${typeof handlers}`);
  assert(typeof defaults === "object" && defaults !== null, `parseFlags expects a defaults object, received ${typeof defaults}`);
  const opts = { ...defaults };
  for (let i = 0; i < argv.length; i++) {
    const handler = handlers[argv[i]];
    if (!handler) throw new Error(`unknown argument: ${argv[i]}`);
    handler(opts, argv[++i]);
  }
  return opts;
}