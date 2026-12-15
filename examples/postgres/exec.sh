#!/usr/bin/env bash
# 受控执行：在单个事务中执行变更 SQL（psql --single-transaction）。
# 用法：exec.sh "<change_sql>"
set -euo pipefail
: "${PGDSN:?请注入 PGDSN}"
change_sql="${1:?缺少 sql}"
psql "$PGDSN" -v ON_ERROR_STOP=1 --single-transaction -c "$change_sql"
