# Glossary

- **Router**: the HTTP proxy that forwards requests to the configured Splash engines.
- **Engine**: one launchd-supervised Splash model process.
- **Watchdog**: the repeating-output detector and its selective engine restart path.
- **Recovery**: heartbeat, readiness probing, queued requests, and restart cooldowns used after an upstream outage.
- **Readiness**: an authoritative model identity check, not merely a successful HTTP response.
