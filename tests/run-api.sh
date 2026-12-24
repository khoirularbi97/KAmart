#!/usr/bin/env bash
# Uji otomatis API KAmart + pengukuran cakupan (c8).
# Butuh: PostgreSQL kosong di DATABASE_URL, Node 22, psql, dan `npm ci` di root + backend/.
# Contoh lokal:
#   DATABASE_URL=postgres://postgres@localhost:5432/kamart_uji bash tests/run-api.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
: "${DATABASE_URL:?isi DATABASE_URL ke database uji yang kosong}"
export API="http://localhost:3999" TOK="$ROOT/tests/tok.txt"
SANDI="Uji-$(node -e 'console.log(require("crypto").randomBytes(9).toString("base64url"))')"
export JWT_SECRET="$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')"
export ADMIN_USERNAME=admin PORT=3999
export ADMIN_PASSWORD_HASH="$(node "$ROOT/backend/src/sandi.js" "$SANDI" | tail -1 | cut -d= -f2-)"
C8="$ROOT/node_modules/.bin/c8"

mulai() { # $1 = batas laju (kosong = bawaan)
  if [ -n "${1:-}" ]; then export ORDER_LIMIT_IP=$1 ORDER_LIMIT_NAME=$1 TUNAI_LIMIT_IP=$1 TUNAI_LIMIT_NAME=$1
  else unset ORDER_LIMIT_IP ORDER_LIMIT_NAME TUNAI_LIMIT_IP TUNAI_LIMIT_NAME; fi
  (cd "$ROOT/backend" && "$C8" --clean=false --all --src src --include 'src/**' \
     --reporter=text-summary --reporter=json-summary --report-dir "$ROOT/tests/coverage" \
     node "$ROOT/tests/api/covwrap.js" > "$ROOT/tests/server.log" 2>&1) &
  for _ in $(seq 1 60); do curl -sf -o /dev/null "$API/api/health" && break; sleep 0.5; done
  curl -sf -X POST "$API/api/auth/login" -H 'content-type: application/json' \
    -d "{\"username\":\"admin\",\"password\":\"$SANDI\"}" | node -e 'require("fs").writeFileSync(process.env.TOK, JSON.parse(require("fs").readFileSync(0)).token)'
}
berhenti() { pkill -INT -f "tests/api/covwrap.js" || true; sleep 3; }

rm -rf "$ROOT/tests/coverage"; GAGAL=0
mulai 100000
node "$ROOT/tests/api/fixture.js"
node "$ROOT/tests/api/tambahan.js" || GAGAL=1
node "$ROOT/tests/api/akses.js" || GAGAL=1
node "$ROOT/tests/api/nota.js" || GAGAL=1
node "$ROOT/tests/api/dompet.js" || GAGAL=1
node "$ROOT/tests/api/gudang.js" || GAGAL=1
node "$ROOT/tests/api/modal.js" || GAGAL=1
berhenti
mulai ""          # batas laju bawaan
node "$ROOT/tests/api/batas.js" || GAGAL=1
berhenti
echo "== Cakupan uji backend ==" && tail -6 "$ROOT/tests/server.log"
rm -f "$TOK"
exit $GAGAL
