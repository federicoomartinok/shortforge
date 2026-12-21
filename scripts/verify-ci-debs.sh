#!/usr/bin/env bash
# Keeps in a folder of cached packages only the .deb files the package index
# vouches for. apt reuses a file it finds by its size alone, and this one came
# out of a CI cache, so each is compared by its hash first.
#
#   verify-ci-debs.sh <folder> <list>   the list is "apt-get --print-uris" output
#
# Anything not listed, or listed with no SHA-256 or SHA-512, is deleted and so
# downloaded again.
set -eu
dir=$1 list=$2
kept=0 dropped=0
for file in "$dir"/*.deb; do
  [ -e "$file" ] || continue
  name=${file##*/}
  want=$(awk -v name="$name" '$2 == name { print $4; exit }' "$list")
  case "$want" in
    SHA256:*) got=SHA256:$(sha256sum < "$file" | cut -d' ' -f1) ;;
    SHA512:*) got=SHA512:$(sha512sum < "$file" | cut -d' ' -f1) ;;
    *) got= ;;
  esac
  if [ -n "$got" ] && [ "$got" = "$want" ]; then
    kept=$((kept + 1))
  else
    rm -f "$file"
    dropped=$((dropped + 1))
  fi
done
echo "package cache: $kept verified, $dropped dropped"
