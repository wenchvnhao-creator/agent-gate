#!/usr/bin/env bash
# 预检（只读）：执行 count SQL，打印 hits=N。DSN 来自服务端环境变量 PGDSN，不进 Agent 参数。
# 用法：precheck.sh "<count_sql>"
set -euo pipefail
: "${PGDSN:?请通过 AGENT_GATE_EXEC_ENV_FILE 注入 PGDSN（不要写进 tools.json 或 Agent 参数）}"
count_sql="${1:?缺少 count_sql}"
n="$(psql "$PGDSN" -Atv ON_ERROR_STOP=1 -c "$count_sql")"
n="${n%%$'\n'*}"
echo "预期影响 ${n} 行（只读预检）"
echo "hits=${n}"
