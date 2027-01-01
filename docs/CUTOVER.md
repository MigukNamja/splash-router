# Splash router cutover

The original local cutover was completed on 2026-12-31. This repository now
contains the router and the launch/control scripts in their maintained layout.

## Current layout

- `src/router.mjs` and `src/loopdetect.mjs` contain the router implementation.
- `bin/splashd.sh` is the single stack control entry point.
- `bin/splash-agent.sh` is the launchd job entry point.
- `bin/35B.sh` and `bin/M5n.sh` contain the local engine launch commands.
- `bin/launchd/` contains plist templates; `splashd.sh start` renders them into
  the configured LaunchAgents directory.
- `test/` contains the offline Node tests and stub engine.
- `bin/run-dev-tests.sh` runs the complete offline suite.

## Daemon and supervision

The three user LaunchAgents are `com.splash.router`,
`com.splash.qwen4-35b`, and `com.splash.m5-nano-q4`. They run
`bin/splash-agent.sh` in the foreground with `KeepAlive` and `RunAtLoad`.
`bin/splashd.sh` bootstraps, boots out, and kickstarts those jobs.

The API key is read from `SPLASH_API_KEY` or the mode-600 file
`~/.config/splash/api-key`; it is not stored in the plist templates.

Useful commands:

```bash
bash bin/splashd.sh start
bash bin/splashd.sh status
bash bin/splashd.sh restart router
bash bin/splashd.sh restart qwen4-35b
bash bin/splashd.sh restart m5-nano-q4
bash bin/splashd.sh stop
```

Selective restarts kickstart only the named component. A full restart stops and
starts the stack. Active requests to a restarted component are disconnected;
new requests to a model engine wait in the router queue during recovery.

## Tests

Offline, without GPU or live services:

```bash
bash bin/run-dev-tests.sh
```

Manual live checks:

```bash
bash bin/tierA-hardening.sh
bash bin/tierB-hardening.sh --yes
```

Tier B intentionally generates heavy load and should only be run with an
understanding of the GPU and context-window impact.

## Local configuration

The engine launch scripts contain the local model and Tailscale settings used
by the original stack. Review those settings before installing the repository
on another machine. API keys, runtime logs, model configuration, and backup
scripts are intentionally not tracked in this repository.
