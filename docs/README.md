# Splash router

A loopback HTTP router for the local Splash engines. It listens on
`127.0.0.1:8010`, keeps routing state in memory, and supports simulated and
real engine restarts. The router watches response streams for repeating output,
checks engine readiness periodically, and queues new requests while an engine
recovers. It does not change Tailscale or Pi provider configuration.

## Repository layout

- `src/router.mjs` — HTTP proxy, recovery coordinator, and heartbeat.
- `src/loopdetect.mjs` — exact-period and word-n-gram loop detection.
- `bin/splashd.sh` — launchd control plane (`start`, `stop`, `restart`, `status`, `smoke`).
- `bin/splash-agent.sh` — launchd entry point for the router and engines.
- `bin/35B.sh`, `bin/M5n.sh` — local engine launch commands.
- `bin/launchd/` — launchd plist templates.
- `bin/run-dev-tests.sh`, `bin/daemon-integration.sh` — offline test entry points.
- `bin/tierA-hardening.sh`, `bin/tierB-hardening.sh` — manual live-stack probes.
- `test/` — Node test suites and stub engine.
- `docs/` — this guide and the historical cutover note.

Shell entry points live in `bin/`; JavaScript implementation files live in
`src/`; tests live in `test/`.

## Run the router

With `SPLASH_API_KEY` set (or the key in `~/.config/splash/api-key`, mode 600):

```bash
node src/router.mjs
```

Optional router settings include `PORT`, `RESTART_MS` (default `2000`),
`WAIT_MS` (default `300000`), `QWEN_PORT`, and `M5_PORT`. Recovery settings
include `HEARTBEAT_MS` (default `5000`; `HEARTBEAT=0` disables it),
`HEALTH_TIMEOUT_MS`, `RECOVERY_KICKSTART_DELAY_MS`, and `RECOVERY_WAIT_MS`.

For the full launchd-managed stack:

```bash
bash bin/splashd.sh start
bash bin/splashd.sh status
```

`splashd.sh start` renders `bin/launchd/com.splash.*.plist` into
`SPLASHD_LAUNCHAGENT_DIR` (default `~/Library/LaunchAgents`), replacing
`@SPLASHD_HOME@` and `@SPLASHD_VAR@`. `SPLASHD_HOME`, `SPLASHD_VAR`, and
`SPLASHD_LAUNCHAGENT_DIR` can override the default locations. The full-stack
smoke check expects the local Splash CLI, models, and Tailscale setup.

## Loop detection and auto-restart

The router watches every streamed response for a stuck engine. It keeps the
last `LOOP_WINDOW` characters (default 8192) of each extracted `content` and
`reasoning_content` tail. SSE JSON metadata is not part of the signal, so
changing request IDs and timestamps cannot hide a loop. Two checks are used:

- exact suffix periodicity: the tail ends with a block repeating back-to-back
  (`LOOP_MIN_REPEAT`, default 3, times; block length between `LOOP_MIN_PERIOD`
  and `LOOP_MAX_PERIOD`, default 4..1024 chars); and
- word n-gram repetition for varied wording: after at least `LOOP_MIN_WORDS`
  (default 120) words, at least 65% of 3-word sequences must already have
  appeared (`LOOP_NGRAM` and `LOOP_REPEAT_THRESHOLD` tune this).

The exact check catches a loop cut mid-block; whitespace-only repetition is
ignored. Checks run every `LOOP_CHECK_MS` (default 250), and a suspected loop
survives `LOOP_CLEAR_MISSES` (default 3) non-repeating checks to avoid
one-chunk flicker. The detector lives in `src/loopdetect.mjs` and is unit-tested
on its own.

When a stream's tail is repeating, the stream earns a `loopSince` timestamp.
When any live stream on a model has been repeating for `LOOP_STUCK_MS`
(default 5000), a sweep every `LOOP_SWEEP_MS` (default 1000) force-restarts
that model's engine for real:

1. in-flight requests to the model are aborted; new ones queue,
2. `launchctl kickstart -k gui/<uid>/com.splash.<model>` replaces the engine,
3. the router polls the engine's `/ready` endpoint (first poll after
   `RESTART_FIRST_POLL_MS` default 3000, every `RESTART_POLL_MS` default 2000,
   give up after `RESTART_TIMEOUT_MS` default 600000) and requires both a ready
   response and the model id in `/v1/models`; older/stub servers can fall back
   to `/health`, then the model-list check. The model is marked `ready` and the
   queue is flushed only after both checks pass.

One auto-restart per model per `RESTART_COOLDOWN_MS` (default 300000) — a
loop that returns immediately after a restart is logged as suppressed,
not chased. `LOOP_DETECT=0` turns loop detection off; heartbeat and manual
recovery remain available.

Caveats: a response that legitimately repeats a block 3+ times for 5+
continuous seconds (for example, a request to repeat a paragraph) is
indistinguishable from a stuck engine and will be restarted. The n-gram
heuristic can also flag highly templated legitimate prose. Cooldown bounds
the damage; raise `LOOP_STUCK_MS`, `LOOP_MIN_WORDS`, or
`LOOP_REPEAT_THRESHOLD` if it ever bites.

`/admin/state` reports `looping`, `health` (the latest readiness/recovery
status), and `lastAutoRestart` (epoch ms) per model.

## Recovery and heartbeat

Every `HEARTBEAT_MS` (default 5000), the router probes `/ready` and then checks
that `/v1/models` serves the expected model. Splash's `/ready` returns 503 while
the engine is loading, draining, or recovering; connection failures and
`engine_exit_overdue` are treated as down. A ready model that fails the probe
enters `restarting`: new requests wait, and the other model remains available.

Connection failures, upstream 502/504 responses, and Splash recovery 503s
(`engine_recovering` or `runtime_unavailable`) are retried through the queue.
Other upstream 503 responses are passed through rather than causing a restart.
A failure after response headers have been sent disconnects that active stream;
it is not replayed. Requeued requests use `RECOVERY_WAIT_MS` (default `WAIT_MS`,
300000 ms), so a normal multi-minute reload does not produce a premature error.

After `RECOVERY_KICKSTART_DELAY_MS` (default 10000) with a down status, the
recovery sweep may issue the same launchd kickstart as the loop watchdog. The
normal `RESTART_COOLDOWN_MS` applies, and a loading engine is left to Splash's
own recovery. `/v1/models` remains available during a partial outage and returns
`healthy` plus an `unavailable` model-name list instead of a router-generated
502.

## Probe

```bash
curl -H "Authorization: Bearer $SPLASH_API_KEY" http://127.0.0.1:8010/v1/models
curl -H "Authorization: Bearer $SPLASH_API_KEY" http://127.0.0.1:8010/admin/state
curl -H "Authorization: Bearer $SPLASH_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"model":"qwen4-35b","messages":[{"role":"user","content":"Reply with OK"}],"max_tokens":8}' \
  http://127.0.0.1:8010/v1/chat/completions
```

To exercise the simulated restart queue:

```bash
curl -X POST -H "Authorization: Bearer $SPLASH_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"model":"qwen4-35b","simulate":true}' \
  http://127.0.0.1:8010/admin/restart
```

The admin endpoint requires exactly one of `simulate:true` or `real:true`.
`real:true` issues a genuine `launchctl kickstart -k` of the engine. Active
requests are intentionally disconnected, while requests arriving during a
restart wait and are forwarded when the model serves again.

## Validation

Run the offline suite from the repository root:

```bash
bash bin/run-dev-tests.sh
```

It runs the detector, router, restart-recovery, and daemon lifecycle tests with
stub engines and a stub `launchctl`; no GPU or live stack is required. The
lifecycle test also checks launchd plist rendering and selective router/engine
restarts.

Manual live probes are available as `bash bin/tierA-hardening.sh` (non-disruptive)
and `bash bin/tierB-hardening.sh [--yes]` (heavy GPU load; read the warning first).
