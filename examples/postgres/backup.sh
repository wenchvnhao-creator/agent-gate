#!/usr/bin/env bash
# 备份：把整张表导出为 CSV（含表头）到网关指定路径 {__backup_to}。
# 用法：backup.sh <table> <target.csv>
set -euo pipefail
: "${PGDSN:?请注入 PGDSN}"
table="${1:?缺少表名}"
target="${2:?缺少备份目标路径}"
[[ "$table" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || { echo "非法表名：$table" >&2; exit 2; }
psql "$PGDSN" -v ON_ERROR_STOP=1 -c "\copy (SELECT * FROM ${table}) TO '${target}' WITH (FORMAT csv, HEADER true)" >/dev/null
[[ -s "$target" ]] || { echo "备份产物为空：$target" >&2; exit 2; }
echo "已备份 ${table} → ${target}（$(wc -c < "$target" | tr -d ' ') 字节）"
