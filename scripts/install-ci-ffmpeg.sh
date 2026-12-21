#!/usr/bin/env bash
set -eu

uri_host() {
  local url=$1 authority
  case "$url" in
    *://*) authority=${url#*://} ;;
    *) return 1 ;;
  esac
  authority=${authority%%/*}
  authority=${authority%%\?*}
  authority=${authority%%\#*}
  authority=${authority##*@}
  authority=${authority%%:*}
  printf '%s\n' "$authority"
}

is_ubuntu_uri() {
  local host
  case "$1" in
    mirror+file:*apt-mirrors.txt|file:*apt-mirrors.txt) return 0 ;;
  esac
  host=$(uri_host "$1") || return 1
  case "$host" in
    ubuntu.com|*.ubuntu.com|ubuntu.org|*.ubuntu.org) return 0 ;;
  esac
  return 1
}

source_uris() {
  printf '%s\n' "${1%%#*}" |
    grep -oE '(https?://|mirror[+]file:|file:)[^[:space:]]+' || true
}

line_is_ubuntu() {
  local line=$1 url found=
  while IFS= read -r url; do
    [ -n "$url" ] || continue
    found=1
    is_ubuntu_uri "$url" || return 1
  done < <(source_uris "$line")
  [ -n "$found" ]
}

filter_list_file() {
  local file=$1 line
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      ''|\#*) printf '%s\n' "$line"; continue ;;
    esac
    if line_is_ubuntu "$line"; then
      sources_found=1
      printf '%s\n' "$line"
    fi
  done < "$file"
}

stanza_is_ubuntu() {
  local text=$1 line url found=
  while IFS= read -r line; do
    while IFS= read -r url; do
      [ -n "$url" ] || continue
      found=1
      is_ubuntu_uri "$url" || return 1
    done < <(source_uris "$line")
  done <<< "$text"
  [ -n "$found" ]
}

filter_sources_file() {
  local file=$1 line para=
  while IFS= read -r line || [ -n "$line" ]; do
    if [ -z "$line" ]; then
      if [ -n "$para" ]; then
        if stanza_is_ubuntu "$para"; then
          sources_found=1
          printf '%s' "$para"
        fi
        para=
      fi
      printf '\n'
    else
      para+=$line$'\n'
    fi
  done < "$file"
  if [ -n "$para" ] && stanza_is_ubuntu "$para"; then
    sources_found=1
    printf '%s' "$para"
  fi
}

prepare_apt_sources() {
  local src=${SHORTFORGE_APT_SOURCES_DIR:-/etc/apt}
  local dir=$1 file name
  sources_found=
  mkdir -p "$dir/sources.list.d"
  : > "$dir/sources.list"
  if [ -f "$src/sources.list" ]; then
    filter_list_file "$src/sources.list" >> "$dir/sources.list"
  fi
  for file in "$src"/sources.list.d/*; do
    [ -f "$file" ] || continue
    name=$(basename "$file")
    case "$name" in *.disabled) continue ;; esac
    case "$name" in
      *.sources) filter_sources_file "$file" > "$dir/sources.list.d/$name" ;;
      *) filter_list_file "$file" > "$dir/sources.list.d/$name" ;;
    esac
  done
  if [ -z "$sources_found" ]; then
    echo "No Ubuntu apt sources found under $src; cannot install FFmpeg" >&2
    exit 1
  fi
}

apt_sources=$(mktemp -d)
trap 'rm -rf "$apt_sources"' EXIT
prepare_apt_sources "$apt_sources"

# With SHORTFORGE_DEB_CACHE naming a folder, the downloaded packages stay there
# for the next job, so a slow mirror only has to send the index.
deb_cache=${SHORTFORGE_DEB_CACHE:-}
here=$(dirname "${BASH_SOURCE[0]}")

# Run timeout as root so it can signal apt and its children. Bound the
# entire update + install attempt, even if a mirror never returns an error.
# Only Ubuntu's sources are used: third-party repositories on the runners
# (for example Microsoft's) can fail and must not block installing ffmpeg.
install_ffmpeg() {
  sudo timeout --kill-after=10s 120s bash -c '
    set -e
    options=(-o Dir::Etc::sourcelist="$1/sources.list"
      -o Dir::Etc::sourceparts="$1/sources.list.d"
      -o Acquire::Retries=3)
    apt-get "${options[@]}" update
    if [ -n "$2" ]; then
      mkdir -p "$2/partial" "$1/none/partial"
      apt-get "${options[@]}" -o Dir::Cache::archives="$1/none" \
        -o Acquire::ForceHash=SHA256 -qq --print-uris install ffmpeg > "$1/expected"
      bash "$3/verify-ci-debs.sh" "$2" "$1/expected"
      options+=(-o Dir::Cache::archives="$2" -o APT::Keep-Downloaded-Packages=true)
    fi
    apt-get "${options[@]}" -o DPkg::Lock::Timeout=30 install -y ffmpeg
  ' _ "$apt_sources" "$deb_cache" "$here"
}

install_ffmpeg || {
  echo "FFmpeg installation failed (status $?), retrying once" >&2
  # A timeout can interrupt dpkg mid-unpack: finish that before retrying, or the
  # next run finds dpkg interrupted or the lock still held.
  sudo timeout --kill-after=10s 30s dpkg --configure -a ||
    echo "dpkg --configure -a failed (status $?), retrying anyway" >&2
  install_ffmpeg
}
# What apt leaves besides the packages is not readable by the cache step.
if [ -n "$deb_cache" ]; then
  sudo rm -rf "$deb_cache/partial" "$deb_cache/lock" "$apt_sources/none"
fi
