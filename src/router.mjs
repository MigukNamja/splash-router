import { createContext } from "./state.mjs";
import { beginRecovery } from "./restart.mjs";
import { flush } from "./forward.mjs";
import { startServer } from "./server.mjs";

const ctx = createContext();
ctx.hooks.beginRecovery = beginRecovery.bind(null, ctx);
ctx.hooks.flush = flush.bind(null, ctx);
startServer(ctx);
