#!/usr/bin/env bash
set -eu

is_ubuntu_uri() {
  case "$1" in
    *ubuntu.com*|*ubuntu.org*|mirror+file:*|file:*apt-mirrors.txt) return 0 ;;
  esac
  return 1
}

source_uris() {
  printf '%s\n' "${1%%#*}" |
    grep -oE '(https?://|mirror[+]file:|file:)[^[:space:]]+' || true
}

is_ubuntu_sources_file() {
  local file=$1 line url found=
  while IFS= read -r line || [ -n "$line" ]; do
    while IFS= read -r url; do
      [ -n "$url" ] || continue
      is_ubuntu_uri "$url" || return 1
      found=1
    done < <(source_uris "$line")
  done < "$file"
  [ -n "$found" ]
}

prepare_apt_sources() {
  local src=${SHORTFORGE_APT_SOURCES_DIR:-/etc/apt}
  local dir=$1 file name line url ok found
  mkdir -p "$dir/sources.list.d"
  : > "$dir/sources.list"
  if [ -f "$src/sources.list" ]; then
    while IFS= read -r line || [ -n "$line" ]; do
      case "$line" in
        ''|\#*) printf '%s\n' "$line" >> "$dir/sources.list"; continue ;;
      esac
      ok=1 found=
      while IFS= read -r url; do
        [ -n "$url" ] || continue
        if ! is_ubuntu_uri "$url"; then ok=; break; fi
        found=1
      done < <(source_uris "$line")
      if [ -n "$found" ] && [ -n "$ok" ]; then
        printf '%s\n' "$line" >> "$dir/sources.list"
      fi
    done < "$src/sources.list"
  fi
  for file in "$src"/sources.list.d/*; do
    [ -f "$file" ] || continue
    name=$(basename "$file")
    case "$name" in *.disabled) continue ;; esac
    if is_ubuntu_sources_file "$file"; then
      cp "$file" "$dir/sources.list.d/$name"
    fi
  done
}

apt_sources=$(mktemp -d)
trap 'rm -rf "$apt_sources"' EXIT
prepare_apt_sources "$apt_sources"

# Run timeout as root so it can signal apt and its children. Bound the
# entire update + install attempt, even if a mirror never returns an error.
# Only Ubuntu's sources are used: third-party repositories on the runners
# (for example Microsoft's) can fail and must not block installing ffmpeg.
install_ffmpeg() {
  sudo timeout --kill-after=10s 120s bash -c '
    apt-get -o Dir::Etc::sourcelist="$1/sources.list" \
      -o Dir::Etc::sourceparts="$1/sources.list.d" \
      -o Acquire::Retries=3 update &&
      apt-get -o Dir::Etc::sourcelist="$1/sources.list" \
        -o Dir::Etc::sourceparts="$1/sources.list.d" \
        -o Acquire::Retries=3 -o DPkg::Lock::Timeout=30 install -y ffmpeg
  ' _ "$apt_sources"
}

install_ffmpeg || {
  echo "FFmpeg installation failed (status $?), retrying once" >&2
  # A timeout can interrupt dpkg mid-unpack: finish that before retrying, or the
  # next run finds dpkg interrupted or the lock still held.
  sudo timeout --kill-after=10s 30s dpkg --configure -a ||
    echo "dpkg --configure -a failed (status $?), retrying anyway" >&2
  install_ffmpeg
}