#!/usr/bin/env python3
"""备份：把整张表导出为 JSON（列名 + 行数据）到网关指定路径（{__backup_to}）。

receipt 会校验备份文件存在且非空；失败即中止，不会执行任何变更。

用法：python3 examples/sqlite/backup.py <db> <table> <target.json>
"""
import json
import sys

from _db import check_ident, open_ro


def main(db: str, table: str, target: str) -> int:
    table = check_ident(table, "表名")
    if not target:
        print("缺少备份目标路径", file=sys.stderr)
        return 2
    conn = open_ro(db)
    try:
        cols = [row[1] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()]
        rows = conn.execute(f"SELECT * FROM {table}").fetchall()
    finally:
        conn.close()
    payload = {"table": table, "columns": cols, "rows": [list(r) for r in rows]}
    with open(target, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2)
    print(f"已备份 {table}：{len(rows)} 行 → {target}")
    return 0


if __name__ == "__main__":
    if len(sys.argv) < 4:
        print("用法：backup.py <db> <table> <target.json>", file=sys.stderr)
        sys.exit(2)
    sys.exit(main(sys.argv[1], sys.argv[2], sys.argv[3]))
