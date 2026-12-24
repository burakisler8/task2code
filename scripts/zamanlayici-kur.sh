#!/bin/sh
# Otomasyonu macOS/Linux'ta cron'a ekler: 5 dakikada bir "tick" çalışır.
#   Kurmak   : sh scripts/zamanlayici-kur.sh
#   Kaldırmak: sh scripts/zamanlayici-kur.sh --kaldir
#   Yalnızca satırı görmek: sh scripts/zamanlayici-kur.sh --yazdir
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
NODE=$(command -v node)
TAG="# task2code"
LINE="*/5 * * * * cd \"$ROOT\" && \"$NODE\" src/cli.js tick >/dev/null 2>&1 $TAG"

case "${1:-}" in
  --yazdir) echo "$LINE"; exit 0 ;;
  --kaldir)
    crontab -l 2>/dev/null | grep -v "$TAG" | crontab -
    echo "Kaldırıldı"; exit 0 ;;
esac

# Aynı satır iki kez eklenmesin.
( crontab -l 2>/dev/null | grep -v "$TAG" || true; echo "$LINE" ) | crontab -
echo "Eklendi: 5 dakikada bir tick"
