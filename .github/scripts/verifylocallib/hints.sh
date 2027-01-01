hint_zanity() {
  printf '%s\n' "install zanity $(zanity_pinned): use the pinned release asset for this platform and put it on PATH"
}

hint_for() {
  local hint
  hint="$(reg_field "$1" 3)" || hint=""
  case "$hint" in
    @*)
      local emitter="${hint#@}"
      if declare -F "$emitter" >/dev/null 2>&1; then "$emitter"; else printf '%s\n' "the step's tool is missing"; fi
      ;;
    *) printf '%s\n' "$hint" ;;
  esac
}
