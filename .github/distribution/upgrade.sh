#!/usr/bin/env bash
# Run only on a disposable Linux runner. No access to the production update provider.
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
work=$(mktemp -d "$RUNNER_TEMP/upgrade-XXXXXX")
export HOME="$work" APPIMAGE="$work/Aegis.AppImage"
curl --fail --silent --show-error --location --retry 3 \
  https://github.com/BubbleBrainBB/Aegis/releases/download/v0.1.9/Aegis-0.1.9-linux-x86_64.AppImage \
  -o "$work/old"
echo "0971ceb266a955975384367d9f62087183a5c91b9cdf983838723a1945a196fe  $work/old" | sha256sum -c -
install -m 755 "$work/old" "$APPIMAGE"
(cd "$work" && "$APPIMAGE" --appimage-extract AppRun)
head -c 2000 "$work/squashfs-root/AppRun" | strings
ls -l /dev/fuse || true
if ! ldconfig -p | grep -F libfuse.so.2 ; then
  sudo apt-get update -qq
  sudo apt-get install -y libfuse2t64
fi
"$APPIMAGE" --appimage-version
timeout 180 node .github/distribution/upgrade.cjs
cmp "$APPIMAGE" local-feed/*.AppImage
test -x "$APPIMAGE"
(cd "$work" && "$APPIMAGE" --appimage-extract resources/app.asar)
test -s "$work/squashfs-root/resources/app.asar"
echo 'Installed AppImage matches the candidate and contains the application archive.'
