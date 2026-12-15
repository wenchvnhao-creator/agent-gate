#!/usr/bin/env python3
"""执行（由受控执行链路调用）：在事务中执行一条变更 SQL。

用法：python3 examples/sqlite/exec.py <db> "<sql>"
"""
import sys

from _db import open_rw


def main(db: str, sql: str) -> int:
    if not sql.strip():
        print("缺少 SQL", file=sys.stderr)
        return 2
    conn = open_rw(db)
    try:
        with conn:
            cur = conn.execute(sql)
            changed = cur.rowcount if cur.rowcount >= 0 else conn.total_changes
    finally:
        conn.close()
    print(f"已执行，影响 {changed} 行")
    return 0


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print("用法：exec.py <db> <sql>", file=sys.stderr)
        sys.exit(2)
    sys.exit(main(sys.argv[1], sys.argv[2]))
