#!/usr/bin/env python3
"""人工回滚：用备份 JSON 还原整张表（系统不会自动调用它）。

用法：python3 examples/sqlite/rollback.py <db> <table> <backup.json>
说明：先清空目标表，再按备份插入；请在变更窗口内由人执行，并在控制台登记回滚留痕。
"""
import json
import sys

from _db import check_ident, open_rw


def main(db: str, table: str, backup_file: str) -> int:
    table = check_ident(table, "表名")
    with open(backup_file, encoding="utf-8") as handle:
        data = json.load(handle)
    cols = [check_ident(c, "列名") for c in data["columns"]]
    rows = data["rows"]
    conn = open_rw(db)
    try:
        with conn:
            conn.execute(f"DELETE FROM {table}")
            placeholders = ",".join("?" for _ in cols)
            conn.executemany(f"INSERT INTO {table} ({','.join(cols)}) VALUES ({placeholders})", rows)
    finally:
        conn.close()
    print(f"已从 {backup_file} 还原 {table}：{len(rows)} 行")
    return 0


if __name__ == "__main__":
    if len(sys.argv) < 4:
        print("用法：rollback.py <db> <table> <backup.json>", file=sys.stderr)
        sys.exit(2)
    sys.exit(main(sys.argv[1], sys.argv[2], sys.argv[3]))
