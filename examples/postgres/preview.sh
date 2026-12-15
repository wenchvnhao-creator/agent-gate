#!/usr/bin/env bash
# 预览（只读）：执行 sample SQL 并打印结果，供审批人看影响面。
# 用法：preview.sh "<sample_sql>"
set -euo pipefail
: "${PGDSN:?请注入 PGDSN}"
sample_sql="${1:?缺少 sample_sql}"
psql "$PGDSN" -v ON_ERROR_STOP=1 -c "$sample_sql"
