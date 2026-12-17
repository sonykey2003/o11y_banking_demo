#!/usr/bin/env bash
# scripts/smoke-test.sh — End-to-end check of the SEA Bank demo backend.
# Exercises login -> dashboard -> transfer -> (async) settlement through the gateway,
# then the crypto brand: sign-up -> first deposit -> first trade -> portfolio -> re-login.
# Usage: ./scripts/smoke-test.sh
#   Set BASE_URL to skip the auto port-forward (e.g. BASE_URL=http://localhost:8080).
set -euo pipefail

NAMESPACE="sea-bank-demo"
LOCAL_PORT="28080"
BASE_URL="${BASE_URL:-}"

c_green=$'\033[32m'; c_red=$'\033[31m'; c_reset=$'\033[0m'; c_bold=$'\033[1m'
pass() { printf '  %s✓ %s%s\n' "${c_green}" "$*" "${c_reset}"; }
fail() { printf '  %s✗ %s%s\n' "${c_red}" "$*" "${c_reset}"; exit 1; }

PF_PID=""
cleanup() { [[ -n "${PF_PID}" ]] && kill "${PF_PID}" 2>/dev/null || true; }
trap cleanup EXIT

if [[ -z "${BASE_URL}" ]]; then
  echo "==> Port-forwarding svc/api-gateway ${LOCAL_PORT} -> 8080"
  kubectl -n "${NAMESPACE}" port-forward svc/api-gateway "${LOCAL_PORT}:8080" >/dev/null 2>&1 &
  PF_PID=$!
  BASE_URL="http://localhost:${LOCAL_PORT}"
fi

echo "==> Waiting for gateway readiness at ${BASE_URL}"
for _ in $(seq 1 30); do
  curl -sf "${BASE_URL}/healthz" >/dev/null 2>&1 && break
  sleep 0.5
done
curl -sf "${BASE_URL}/healthz" >/dev/null 2>&1 || fail "gateway not reachable at ${BASE_URL}"
pass "gateway healthy"

echo "${c_bold}==> Login${c_reset}"
LOGIN=$(curl -s -X POST "${BASE_URL}/api/login" -H 'content-type: application/json' -d '{"username":"demo","password":"demo"}')
TOKEN=$(node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{process.stdout.write(JSON.parse(d).token||"")}catch{process.exit(1)}})' <<<"${LOGIN}")
[[ -n "${TOKEN}" ]] && pass "login returned a token" || fail "login failed: ${LOGIN}"

echo "${c_bold}==> Dashboard${c_reset}"
CODE=$(curl -s -o /tmp/sea-dash.json -w '%{http_code}' "${BASE_URL}/api/dashboard" -H "authorization: Bearer ${TOKEN}")
[[ "${CODE}" == "200" ]] && pass "dashboard 200" || fail "dashboard http ${CODE}"
node -e 'const d=require("/tmp/sea-dash.json");if(!Array.isArray(d.accounts)||!d.accounts.length)process.exit(1)' \
  && pass "dashboard returned accounts" || fail "dashboard has no accounts"

echo "${c_bold}==> Transfer${c_reset}"
CODE=$(curl -s -o /tmp/sea-trf.json -w '%{http_code}' -X POST "${BASE_URL}/api/transfers" \
  -H "authorization: Bearer ${TOKEN}" -H 'content-type: application/json' \
  -d '{"fromAccountId":"ACC-1001","toAccountId":"ACC-1002","amount":25}')
[[ "${CODE}" == "202" ]] && pass "transfer accepted (202)" || fail "transfer http ${CODE}"

echo "${c_bold}==> Settlement${c_reset}"
sleep 1
STATUS=$(curl -s "${BASE_URL}/api/transfers" -H "authorization: Bearer ${TOKEN}" \
  | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const t=JSON.parse(d).transfers[0];process.stdout.write(t?t.status:"NONE")})')
[[ "${STATUS}" == "COMPLETED" ]] && pass "transfer settled (COMPLETED)" || fail "transfer status=${STATUS}"

# Crypto brand: a brand-new customer walks the onboarding journey milestones.
field() { node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{const v=JSON.parse(d)[process.argv[1]];process.stdout.write(v===undefined?"":String(v))}catch{}})' "$1"; }
CRYPTO_USER="smoke_$(date +%s)"

echo "${c_bold}==> Crypto sign-up${c_reset}"
REG=$(curl -s -X POST "${BASE_URL}/api/crypto/register" -H 'content-type: application/json' \
  -d "{\"username\":\"${CRYPTO_USER}\",\"name\":\"Smoke Test\",\"country\":\"SG\",\"channel\":\"organic\"}")
CTOKEN=$(field token <<<"${REG}")
[[ -n "${CTOKEN}" && "$(field kycStatus <<<"${REG}")" == "VERIFIED" ]] && pass "registered $(field customerId <<<"${REG}") (KYC verified)" || fail "crypto sign-up failed: ${REG}"

echo "${c_bold}==> Crypto first deposit${c_reset}"
DEP=$(curl -s -X POST "${BASE_URL}/api/crypto/deposits" -H "authorization: Bearer ${CTOKEN}" -H 'content-type: application/json' \
  -d '{"method":"bank_transfer","amount":500}')
[[ "$(field firstDeposit <<<"${DEP}")" == "true" ]] && pass "first deposit recorded" || fail "deposit failed: ${DEP}"

echo "${c_bold}==> Crypto first trade${c_reset}"
ORD=$(curl -s -X POST "${BASE_URL}/api/crypto/orders" -H "authorization: Bearer ${CTOKEN}" -H 'content-type: application/json' \
  -d '{"side":"BUY","asset":"BTC","notionalUsd":200}')
[[ "$(field firstTrade <<<"${ORD}")" == "true" ]] && pass "first trade filled ($(field quantity <<<"${ORD}") BTC)" || fail "trade failed: ${ORD}"
ORD2=$(curl -s -X POST "${BASE_URL}/api/crypto/orders" -H "authorization: Bearer ${CTOKEN}" -H 'content-type: application/json' \
  -d '{"side":"BUY","asset":"ETH","notionalUsd":50}')
[[ "$(field firstTrade <<<"${ORD2}")" == "false" ]] && pass "second trade is not a first trade" || fail "second trade: ${ORD2}"

echo "${c_bold}==> Crypto portfolio + re-login${c_reset}"
CODE=$(curl -s -o /tmp/sea-crypto.json -w '%{http_code}' "${BASE_URL}/api/crypto/portfolio" -H "authorization: Bearer ${CTOKEN}")
[[ "${CODE}" == "200" ]] && node -e 'const d=require("/tmp/sea-crypto.json");if(!d.holdings.some(h=>h.asset==="BTC")||!d.onboarding.firstTradeAt)process.exit(1)' \
  && pass "portfolio holds BTC and shows onboarding complete" || fail "portfolio http ${CODE}"
RELOGIN=$(curl -s -X POST "${BASE_URL}/api/login" -H 'content-type: application/json' -d "{\"username\":\"${CRYPTO_USER}\",\"password\":\"\"}")
[[ -n "$(field token <<<"${RELOGIN}")" ]] && pass "registered crypto customer can log in again" || fail "crypto re-login failed: ${RELOGIN}"

echo ""
echo "${c_green}${c_bold}✓ Smoke test passed.${c_reset}"
