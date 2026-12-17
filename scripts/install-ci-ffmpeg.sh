#!/usr/bin/env bash
set -eu

# Run timeout as root so it can signal apt and its children. Bound the
# entire update + install attempt, even if a mirror never returns an error.
install_ffmpeg() {
  sudo timeout --kill-after=10s 120s bash -c '
    apt-get -o Acquire::Retries=3 update &&
      apt-get -o Acquire::Retries=3 -o DPkg::Lock::Timeout=30 install -y ffmpeg
  '
}

install_ffmpeg || {
  echo "FFmpeg installation failed (status $?), retrying once" >&2
  # A timeout can interrupt dpkg mid-unpack: finish that before retrying, or the
  # next run finds dpkg interrupted or the lock still held.
  sudo timeout --kill-after=10s 30s dpkg --configure -a ||
    echo "dpkg --configure -a failed (status $?), retrying anyway" >&2
  install_ffmpeg
}
