#!/usr/bin/env bash
# 回读：执行 count SQL，期望结果为 0；否则退出 1（receipt 判为未闭环，不自动回滚）。
# 用法：verify.sh "<count_sql>"
set -euo pipefail
: "${PGDSN:?请注入 PGDSN}"
count_sql="${1:?缺少 verify_sql}"
left="$(psql "$PGDSN" -Atv ON_ERROR_STOP=1 -c "$count_sql")"
left="${left%%$'\n'*}"
if [[ "$left" != "0" ]]; then
  echo "回读不一致：仍有 ${left} 行" >&2
  exit 1
fi
echo "回读一致：剩余 0 行"
