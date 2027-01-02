import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const ZANITYD = path.join(ROOT, "bin", "zanityd.sh");

function executable(file, text) {
  fs.writeFileSync(file, text);
  fs.chmodSync(file, 0o755);
}

function signal(pid, signalName) {
  try {
    process.kill(pid, signalName);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

const zanityStub = String.raw`#!/bin/bash
printf 'cwd=%s\nstore=%s\nargs=%s\n' "$PWD" "$ZANITY_STORE" "$*" >> "$ZANITYD_TEST_LOG"
if [ ! -e "$ZANITY_STORE" ]; then
  printf 'stub store\n' > "$ZANITY_STORE"
fi
if [ "__DOLLAR__{ZANITYD_TEST_EXIT:-0}" = 1 ]; then
  exit 0
fi
exec sleep 300
`.replaceAll("__DOLLAR__{", "${");

const launchctlStub = String.raw`#!/bin/bash
label_of() { basename "$1" .plist; }
stop_pid() {
  local label="$1" pid_file="$ZANITYD_TEST_STATE/$1.pid" pid state i=0
  [ -f "$pid_file" ] || return 0
  pid="$(cat "$pid_file")"
  state="$(ps -o stat= -p "$pid" 2>/dev/null | tr -d ' ')"
  case "$state" in
    T*) kill -KILL "$pid" 2>/dev/null ;;
    *)
      kill -TERM "$pid" 2>/dev/null
      while [ "$i" -lt 20 ] && kill -0 "$pid" 2>/dev/null; do
        sleep 0.05
        i=$((i + 1))
      done
      kill -KILL "$pid" 2>/dev/null
      ;;
  esac
  rm -f "$pid_file"
}
spawn() {
  local label="$1" pid
  nohup env \
    ZANITYD_REPO="$ZANITYD_REPO" \
    ZANITYD_STORE="$ZANITYD_STORE" \
    ZANITYD_ZANITY="$ZANITYD_ZANITY" \
    ZANITYD_TEST_LOG="$ZANITYD_TEST_LOG" \
    /bin/bash "$ZANITYD_TEST_SCRIPT" run \
    >"$ZANITYD_TEST_STATE/$label.out" 2>&1 &
  pid=$!
  echo "$pid" > "$ZANITYD_TEST_STATE/$label.pid"
  : > "$ZANITYD_TEST_STATE/$label.loaded"
}
cmd="__DOLLAR__{1:-}"
case "$cmd" in
  enable | disable)
    exit 0
    ;;
  bootstrap)
    plist="$3"
    label="$(label_of "$plist")"
    if [ -e "$ZANITYD_TEST_STATE/$label.loaded" ]; then
      echo "already loaded" >&2
      exit 1
    fi
    : > "$ZANITYD_TEST_STATE/$label.loaded"
    ;;
  kickstart)
    force=0
    if [ "__DOLLAR__{2:-}" = "-k" ]; then force=1; shift; fi
    target="__DOLLAR__{2:-}"
    label="__DOLLAR__{target##*/}"
    if [ "$force" = 1 ]; then stop_pid "$label"; fi
    spawn "$label"
    ;;
  bootout)
    target="__DOLLAR__{2:-}"
    label="__DOLLAR__{target##*/}"
    stop_pid "$label"
    rm -f "$ZANITYD_TEST_STATE/$label.loaded"
    ;;
  print)
    target="__DOLLAR__{2:-}"
    label="__DOLLAR__{target##*/}"
    if [ ! -e "$ZANITYD_TEST_STATE/$label.loaded" ]; then
      echo "not loaded" >&2
      exit 1
    fi
    pid_file="$ZANITYD_TEST_STATE/$label.pid"
    if [ -f "$pid_file" ] && kill -0 "$(cat "$pid_file")" 2>/dev/null; then
      echo "$target = {"
      echo "	state = running"
      echo "	pid = $(cat "$pid_file")"
      echo "}"
    else
      echo "$target = {"
      echo "	state = not running"
      echo "}"
    fi
    ;;
  *)
    exit 1
    ;;
esac
`.replaceAll("__DOLLAR__{", "${");

export function makeHarness() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "zanityd-test-"));
  const home = path.join(temp, "home");
  const repo = path.join(temp, "repo-one");
  const otherRepo = path.join(temp, "repo-two & <two>");
  const bin = path.join(temp, "bin");
  const state = path.join(temp, "state");
  const launchAgents = path.join(temp, "LaunchAgents");
  const log = path.join(temp, "zanity.log");
  const store = path.join(temp, "store", "infer.db");
  for (const dir of [home, repo, otherRepo, bin, state, launchAgents, path.dirname(store)]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  for (const dir of [repo, otherRepo]) fs.writeFileSync(path.join(dir, "zanity.toml"), "");
  executable(path.join(bin, "zanity"), zanityStub);
  executable(path.join(bin, "launchctl"), launchctlStub);
  const env = {
    ...process.env,
    HOME: home,
    PATH: `${bin}:${process.env.PATH}`,
    ZANITYD_LAUNCHCTL: path.join(bin, "launchctl"),
    ZANITYD_LAUNCHAGENT_DIR: launchAgents,
    ZANITYD_STATE_DIR: state,
    ZANITYD_STORE: store,
    ZANITYD_ZANITY: path.join(bin, "zanity"),
    ZANITYD_TEST_SCRIPT: ZANITYD,
    ZANITYD_TEST_STATE: state,
    ZANITYD_TEST_LOG: log,
  };
  const run = (command, cwd = repo) => spawnSync("bash", [ZANITYD, command], {
    cwd, env, encoding: "utf8",
  });
  const cleanup = () => {
    for (const name of fs.readdirSync(state)) {
      if (!name.endsWith(".pid")) continue;
      const pid = Number(fs.readFileSync(path.join(state, name), "utf8"));
      if (!pid) continue;
      signal(pid, "SIGCONT");
      signal(pid, "SIGTERM");
    }
    fs.rmSync(temp, { recursive: true, force: true });
  };
  return { temp, home, repo, otherRepo, state, launchAgents, log, store, env, run, cleanup };
}
