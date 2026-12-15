#!/usr/bin/env bash
# 人工回滚：清空目标表后从备份 CSV 还原（系统不会自动调用它）。
# 用法：rollback.sh <table> <backup.csv>
# 建议在维护窗口由人执行，并在控制台登记回滚留痕。
set -euo pipefail
: "${PGDSN:?请注入 PGDSN}"
table="${1:?缺少表名}"
backup="${2:?缺少备份文件}"
[[ "$table" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || { echo "非法表名：$table" >&2; exit 2; }
psql "$PGDSN" -v ON_ERROR_STOP=1 --single-transaction \
  -c "TRUNCATE TABLE ${table}" \
  -c "\copy ${table} FROM '${backup}' WITH (FORMAT csv, HEADER true)"
echo "已从 ${backup} 还原 ${table}"
