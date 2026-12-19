#!/usr/bin/env bash
# Offline probe run by test/probe-ci-ffmpeg.test.mjs. Use the real GNU timeout
# with a shorter deadline, a shell function instead of sudo, and a fake apt-get
# on a private PATH.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export trace="$tmp/trace"
mkdir -p "$tmp/apt/sources.list.d"
cat > "$tmp/apt/sources.list.d/ubuntu.sources" <<'EOF'
Types: deb
URIs: http://archive.ubuntu.com/ubuntu
Suites: noble
Components: main
EOF
cat > "$tmp/apt/sources.list.d/ubuntu-mirrors.sources" <<'EOF'
Types: deb
URIs: mirror+file:/etc/apt/apt-mirrors.txt
Suites: noble
Components: main
EOF
cat > "$tmp/apt/sources.list.d/microsoft.list" <<'EOF'
deb [arch=amd64] https://packages.microsoft.com/ubuntu/26.04/prod noble main
EOF
cat > "$tmp/apt/sources.list.d/mixed.sources" <<'EOF'
Types: deb
URIs: http://security.ubuntu.com/ubuntu
Suites: noble-security
Components: main

Types: deb
URIs: https://packages.microsoft.com/ubuntu/26.04/prod
Suites: noble
Components: main
EOF
cat > "$tmp/apt/sources.list.d/lookalike.list" <<'EOF'
deb https://ubuntu.com.example.net/ubuntu noble main
EOF
export SHORTFORGE_APT_SOURCES_DIR="$tmp/apt"
cat > "$tmp/apt-get" <<'STUB'
#!/usr/bin/env bash
set -eu
action=
sourceparts=
for word in "$@"; do
  case "$word" in
    update|install) action=$word ;;
    Dir::Etc::sourceparts=*) sourceparts=${word#*=} ;;
  esac
done
case "$action" in
  update)
    if [[ -z "$sourceparts" ]] ||
      ! grep -Rqs 'archive.ubuntu.com' "$sourceparts" 2>/dev/null ||
      ! grep -Rqs 'security.ubuntu.com' "$sourceparts" 2>/dev/null ||
      ! grep -Rqs 'mirror+file:' "$sourceparts" 2>/dev/null ||
      grep -Rqs 'ubuntu.com.example.net' "$sourceparts" 2>/dev/null; then
      echo "E: Ubuntu sources were dropped or a lookalike host was kept" >&2
      exit 101
    fi
    echo U >> "$trace" ;;
  install) echo I >> "$trace" ;;
  *) exit 99 ;;
esac
case "$scenario:$action" in
  recover:update) if [[ ! -e "$trace.once" ]]; then touch "$trace.once"; exec sleep 15; fi ;;
  hang:install) exec sleep 15 ;;
  fail:update) exit 100 ;;
  faildpkg:update) if [[ ! -e "$trace.failed" ]]; then touch "$trace.failed"; exit 100; fi ;;
  foreign403:update)
    if grep -Rqs 'packages.microsoft.com' "$sourceparts" 2>/dev/null; then
      echo "E: The repository 'https://packages.microsoft.com/ubuntu/26.04/prod' is no longer signed (403)." >&2
      exit 100
    fi ;;
esac
STUB
cat > "$tmp/dpkg" <<'STUB'
#!/usr/bin/env bash
echo C >> "$trace"
if [[ "$scenario" == faildpkg ]]; then exit 1; fi
STUB
chmod +x "$tmp/apt-get" "$tmp/dpkg"
export PATH="$tmp:$PATH"
sudo() {
  case "$1 $2 $3" in
    "timeout --kill-after=10s 120s"|"timeout --kill-after=10s 30s") ;;
    *) return 98 ;;
  esac
  shift 3
  timeout --kill-after=1s 5s "$@"
}

probe() {
  export scenario=$1
  : > "$trace"
  local status=0
  set +e
  (source scripts/install-ci-ffmpeg.sh) 2> "$tmp/stderr"
  status=$?
  set -e
  local calls
  calls=$(tr -d '[:space:]' < "$trace")
  echo "$scenario status=$status calls=$calls"
  if [[ $# -ge 4 ]] && ! grep -Fq -- "$4" "$tmp/stderr"; then
    echo "missing expected stderr: $4" >&2
    cat "$tmp/stderr" >&2
    return 1
  fi
  if [[ "$status" != "$2" || "$calls" != "$3" ]]; then
    cat "$tmp/stderr" >&2
    return 1
  fi
}

probe normal 0 UI
probe recover 0 UCUI
probe hang 124 UICUI
probe fail 100 UCU
probe faildpkg 0 UCUI "dpkg --configure -a failed (status 1), retrying anyway"
probe foreign403 0 UI

# With no Ubuntu source left, the script must stop before touching apt.
mkdir -p "$tmp/nosources/sources.list.d"
cat > "$tmp/nosources/sources.list.d/foreign.list" <<'EOF'
deb [arch=amd64] https://packages.microsoft.com/ubuntu/26.04/prod noble main
EOF
: > "$trace"
set +e
(SHORTFORGE_APT_SOURCES_DIR="$tmp/nosources" source scripts/install-ci-ffmpeg.sh) 2> "$tmp/stderr"
nosources_status=$?
set -e
nosources_calls=$(tr -d '[:space:]' < "$trace")
echo "nosources status=$nosources_status calls=$nosources_calls"
if [[ "$nosources_status" -eq 0 || -n "$nosources_calls" ]] ||
  ! grep -Fq "No Ubuntu apt sources found" "$tmp/stderr"; then
  cat "$tmp/stderr" >&2
  exit 1
fi
