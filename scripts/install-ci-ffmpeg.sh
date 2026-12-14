#!/usr/bin/env bash
set -eu

# Run timeout as root so it can signal apt and its children. Bound the
# entire update + install attempt, even if a mirror never returns an error.
install_ffmpeg() {
  sudo timeout --kill-after=10s 120s bash -c '
    apt-get -o Acquire::Retries=3 update &&
      apt-get -o Acquire::Retries=3 install -y ffmpeg
  '
}

install_ffmpeg || {
  echo "FFmpeg installation failed (status $?), retrying once" >&2
  install_ffmpeg
}
