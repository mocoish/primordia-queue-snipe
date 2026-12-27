#!/bin/bash
set -eu
anvil --silent --port 18877 --fork-url "${INK_ARCHIVE_RPC:-https://ink-rpc.publicnode.com}" --fork-block-number 64594599 >/dev/null 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
for i in {1..100}; do kill -0 "$pid"; if cast block-number --rpc-url http://127.0.0.1:18877 >/dev/null 2>&1;then break;fi;sleep .2;done
kill -0 "$pid"
node test/rare.mjs
