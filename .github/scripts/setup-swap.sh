#!/usr/bin/env bash
set -euo pipefail

target_mib=$((10 * 1024))
active_mib=$(swapon --show=SIZE --bytes --noheadings | awk '{ bytes += $1 } END { print int(bytes / 1048576) }')
if ((active_mib >= target_mib)); then
  exit 0
fi

swap_file=$(sudo mktemp /var/tmp/yantrix-swap.XXXXXXXX)
trap 'sudo rm -f -- "$swap_file"' EXIT
# Include one extra MiB for the swap header so repeated runs meet the same target.
sudo fallocate -l "$((target_mib - active_mib + 1))MiB" "$swap_file"
sudo mkswap "$swap_file"
sudo swapon "$swap_file"
trap - EXIT
