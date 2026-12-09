#!/bin/sh
set -eu
MODE=${GAME_ARENA_MODE:-mock}
API=${GAME_ARENA_API_BASE_URL:-}
ORIGIN=${GAME_ARENA_GAME_ORIGIN:-}
HOSTS=${GAME_ARENA_GAME_HOSTS:-}
RELEASE=${GAME_ARENA_RELEASE_SHA:-dev}
ANALYTICS=${GAME_ARENA_ANALYTICS_ENDPOINT:-/api/v1/events}
TIKTOK_PIXEL_ID=${TIKTOK_PIXEL_ID:-DBU5QTJC77UCDH70PUBG}
TIKTOK_TEST_EVENT_CODE=${TIKTOK_TEST_EVENT_CODE:-}
TIKTOK_PIXEL_DEBUG=${TIKTOK_PIXEL_DEBUG:-}
case "$MODE" in mock|live) ;; *) echo 'Invalid GAME_ARENA_MODE' >&2; exit 1;; esac
case "$RELEASE" in *[!A-Za-z0-9._-]*|'') echo 'Invalid GAME_ARENA_RELEASE_SHA' >&2; exit 1;; esac
case "$TIKTOK_PIXEL_ID" in *[!A-Za-z0-9]*|'') echo 'Invalid TIKTOK_PIXEL_ID' >&2; exit 1;; esac
case "$TIKTOK_TEST_EVENT_CODE" in ''|TEST[A-Za-z0-9]*) ;; *) echo 'Invalid TIKTOK_TEST_EVENT_CODE' >&2; exit 1;; esac
case "$TIKTOK_PIXEL_DEBUG" in ''|0|1|true|false) ;; *) echo 'Invalid TIKTOK_PIXEL_DEBUG' >&2; exit 1;; esac
case "$ORIGIN" in
  '') GAME_SOURCE='' ;;
  https://*) GAME_SOURCE=$(printf '%s' "$ORIGIN" | sed -E 's#^(https://[^/]+).*$#\1#') ;;
  http://localhost:*|http://127.0.0.1:*)
    [ "$RELEASE" = dev ] || { echo 'HTTP game origin is allowed only for the local dev release' >&2; exit 1; }
    GAME_SOURCE=$(printf '%s' "$ORIGIN" | sed -E 's#^(http://[^/]+).*$#\1#')
    ;;
  *) echo 'GAME_ARENA_GAME_ORIGIN must be HTTPS except for local dev Compose' >&2; exit 1 ;;
esac
for value in "$API" "$ORIGIN" "$HOSTS" "$ANALYTICS" "$TIKTOK_PIXEL_ID" "$TIKTOK_TEST_EVENT_CODE" "$TIKTOK_PIXEL_DEBUG"; do case "$value" in *'"'*|*\\*|*'
'*|*''*) echo 'Runtime configuration contains unsafe characters' >&2; exit 1;; esac; done
cat > /usr/share/nginx/html/config.js <<EOF
window.GAME_ARENA_CONFIG={mode:"${MODE}",apiBaseUrl:"${API}",gameOrigin:"${ORIGIN}",gameHosts:"${HOSTS}".split(',').map(value=>value.trim()).filter(Boolean),releaseSha:"${RELEASE}",analyticsEndpoint:"${ANALYTICS}",tiktokPixelId:"${TIKTOK_PIXEL_ID}",tiktokTestEventCode:"${TIKTOK_TEST_EVENT_CODE}",tiktokPixelDebug:"${TIKTOK_PIXEL_DEBUG}"};
EOF
cp /usr/share/nginx/html/index.template.html /usr/share/nginx/html/index.html
if [ -n "$GAME_SOURCE" ]; then
  # Keep baked-in portfolio CDN hosts; prepend the configured controlled origin when distinct.
  if ! grep -Fq "$GAME_SOURCE" /usr/share/nginx/html/index.html; then
    sed -i "s#frame-src 'self'#frame-src 'self' ${GAME_SOURCE}#" /usr/share/nginx/html/index.html
    sed -i "s#img-src 'self' data:#img-src 'self' data: ${GAME_SOURCE}#" /usr/share/nginx/html/index.html
  fi
fi
sed -i "s#name=\"game-arena-tiktok-pixel-id\" content=\"[^\"]*\"#name=\"game-arena-tiktok-pixel-id\" content=\"${TIKTOK_PIXEL_ID}\"#" /usr/share/nginx/html/index.html
if [ -n "$TIKTOK_TEST_EVENT_CODE" ]; then
  sed -i "s#</head>#<meta name=\"game-arena-tiktok-test-event-code\" content=\"${TIKTOK_TEST_EVENT_CODE}\"></head>#" /usr/share/nginx/html/index.html
fi
if [ "$TIKTOK_PIXEL_DEBUG" = 1 ] || [ "$TIKTOK_PIXEL_DEBUG" = true ]; then
  sed -i "s#</head>#<meta name=\"game-arena-tiktok-pixel-debug\" content=\"1\"></head>#" /usr/share/nginx/html/index.html
fi
sed -i "s#/src/app.js#/src/app.js?v=${RELEASE}#" /usr/share/nginx/html/index.html
sed -i "s#/styles/tokens.css#/styles/tokens.css?v=${RELEASE}#;s#/styles/app.css#/styles/app.css?v=${RELEASE}#;s#/styles/responsive.css#/styles/responsive.css?v=${RELEASE}#" /usr/share/nginx/html/index.html
