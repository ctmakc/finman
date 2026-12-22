#!/bin/bash
# Full Jest of the pushed HEAD on 8 E2B sandboxes, about a minute. Exit 0 only when all 8 parts pass.
# The owner's machine is often overloaded, tests there fail on timeouts. The repo is public: nothing is uploaded.
SHA=$(git rev-parse HEAD); LOG=$(mktemp)
timeout 560 e2b-par -n 8 --timeout 540 --task finman-tests "export TZ=America/Toronto; cd /work; git clone -q https://github.com/ctmakc/finman.git r && cd r && git checkout -q $SHA && npm ci --no-audit --no-fund > /dev/null 2>&1; npx jest --shard=\$((SHARD+1))/\$NSHARDS --maxWorkers=4 --forceExit > ../jest.txt 2>&1; c=\$?; echo \"part \$SHARD exit=\$c \$(grep -a '^Tests:' ../jest.txt) \$(grep -a '^FAIL' ../jest.txt | sort -u | tr '\n' ' ')\"; exit \$c" > "$LOG" 2>&1
grep -a -o "part [0-9] exit=.*" "$LOG" | sort -u
ok=$(grep -a -o "part [0-9] exit=0 Tests: .*passed" "$LOG" | sort -u | wc -l)
rm -f "$LOG"
echo "$ok of 8 parts passed at $SHA"
[ "$ok" = 8 ]
