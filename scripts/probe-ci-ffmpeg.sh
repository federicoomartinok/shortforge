#!/usr/bin/env bash
# Manual offline probe. Use the real GNU timeout with a shorter deadline,
# a shell function instead of sudo, and a fake apt-get on a private PATH.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export trace="$tmp/trace"
cat > "$tmp/apt-get" <<'STUB'
#!/usr/bin/env bash
set -eu
action=
for word in "$@"; do
  case "$word" in
    update|install) action=$word ;;
  esac
done
case "$action" in
  update) echo U >> "$trace" ;;
  install) echo I >> "$trace" ;;
  *) exit 99 ;;
esac
case "$scenario:$action" in
  recover:update) if [[ ! -e "$trace.once" ]]; then touch "$trace.once"; exec sleep 15; fi ;;
  hang:install) exec sleep 15 ;;
  fail:update) exit 100 ;;
esac
STUB
cat > "$tmp/dpkg" <<'STUB'
#!/usr/bin/env bash
echo C >> "$trace"
STUB
chmod +x "$tmp/apt-get" "$tmp/dpkg"
export PATH="$tmp:$PATH"
sudo() {
  case "$1 $2 $3" in
    "timeout --kill-after=10s 120s"|"timeout --kill-after=10s 30s") ;;
    *) return 98 ;;
  esac
  shift 3
  timeout --kill-after=1s 1s "$@"
}

probe() {
  export scenario=$1
  : > "$trace"
  local status=0
  (source scripts/install-ci-ffmpeg.sh) || status=$?
  local calls
  calls=$(tr -d '[:space:]' < "$trace")
  echo "$scenario status=$status calls=$calls"
  [[ "$status" == "$2" && "$calls" == "$3" ]]
}

probe normal 0 UI
probe recover 0 UCUI
probe hang 124 UICUI
probe fail 100 UCU
