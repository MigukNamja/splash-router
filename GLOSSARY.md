# Glossary

- **Router**: the HTTP proxy that forwards requests to the configured Splash engines.
- **Engine**: one launchd-supervised Splash model process.
- **Watchdog**: the repeating-output detector (a sustained periodic tail — a word-bearing block repeating past the `LOOP_MIN_SPAN` floor, not a punctuation-, symbol-, or emoji-only tail — or varied-wording n-gram repetition) and its selective engine restart path.
- **Telemetry monitor**: the `/metrics` poller (distinct from the Watchdog) that logs engine pressure and cache-reuse anomalies and supplies the evidence gated restarts require.
- **Lineage fingerprinting**: cross-request comparison of completed outputs; a near-duplicate arriving on a different request is a strike.
- **Strike**: a recorded lineage near-duplicate. Strikes within the window, with telemetry evidence, gate a restart.
- **No-progress budget**: the per-stream cap on thinking-only output with no tool calls; exceeding it cancels that request.
- **Breach**: a recorded no-progress budget violation. Breaches within the window, with telemetry evidence, gate a restart.
- **Recovery**: heartbeat, readiness probing, queued requests, and restart cooldowns used after an upstream outage.
- **Readiness**: an authoritative model identity check, not merely a successful HTTP response.
