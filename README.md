# Splash router

Local Splash routing, loop detection, readiness heartbeat, and launchd recovery.

- Implementation: [`src/`](src/)
- Commands and launchd templates: [`bin/`](bin/)
- Tests: [`test/`](test/)
- Documentation: [`docs/README.md`](docs/README.md)

Quick start:

```bash
node src/router.mjs
```

Run the offline suite:

```bash
bash bin/run-dev-tests.sh
```

See [`docs/README.md`](docs/README.md) for configuration, recovery behavior,
launchd setup, and live validation commands.
