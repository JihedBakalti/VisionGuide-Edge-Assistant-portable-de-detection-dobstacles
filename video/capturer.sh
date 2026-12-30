#!/bin/sh
# Lance l'application, la filme avec une vraie souris, puis l'arrête :  sh video/capturer.sh [prise...]
cd "$(dirname "$0")/.." || exit 1
python -X utf8 lancer.py --sans-navigateur --port 8395 > video/build/app.log 2>&1 & APP=$!
for i in $(seq 1 60); do curl -s -o /dev/null http://127.0.0.1:8395/ && break; sleep 0.5; done
node video/captures.mjs http://127.0.0.1:8395/ "$@"; R=$?
kill $APP; exit $R
