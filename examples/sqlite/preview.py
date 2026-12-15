#!/usr/bin/env python3
"""预览（只读）：打印目标表前 5 行，供审批人判断影响面。

用法：python3 examples/sqlite/preview.py <db> <table>
"""
import sys

from _db import check_ident, open_ro


def main(db: str, table: str) -> int:
    table = check_ident(table, "表名")
    conn = open_ro(db)
    try:
        cols = [row[1] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()]
        rows = conn.execute(f"SELECT * FROM {table} LIMIT 5").fetchall()
    finally:
        conn.close()
    print(f"-- {table} 前 {len(rows)} 行（共 {len(cols)} 列）")
    print(" | ".join(cols))
    for row in rows:
        print(" | ".join("" if v is None else str(v) for v in row))
    return 0


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print("用法：preview.py <db> <table>", file=sys.stderr)
        sys.exit(2)
    sys.exit(main(sys.argv[1], sys.argv[2]))
