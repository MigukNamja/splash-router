export const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function waitFor(fn, timeoutMs, what) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await wait(100);
  }
  throw new Error(`timed out waiting for ${what}`);
}
