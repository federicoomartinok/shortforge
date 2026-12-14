#!/usr/bin/env bash
set -eu

# Retry transient transfers in apt, then allow one fresh index update if
# the transaction fails. Keep signature checks and the final exit status.
install_ffmpeg() {
  sudo apt-get -o Acquire::Retries=3 update &&
    sudo apt-get -o Acquire::Retries=3 install -y ffmpeg
}

install_ffmpeg || install_ffmpeg
