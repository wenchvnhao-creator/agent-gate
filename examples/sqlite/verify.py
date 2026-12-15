#!/usr/bin/env python3
"""回读：执行 count SQL，期望结果为 0（例如「不再有 pending 行」）。

退出码 0 = 回读一致；1 = 仍有残留（receipt 判为未闭环，不自动回滚）。

用法：python3 examples/sqlite/verify.py <db> "<count_sql>"
"""
import sys

from _db import open_ro


def main(db: str, count_sql: str) -> int:
    conn = open_ro(db)
    try:
        row = conn.execute(count_sql).fetchone()
        left = int(row[0]) if row and row[0] is not None else 0
    finally:
        conn.close()
    if left:
        print(f"回读不一致：仍有 {left} 行", file=sys.stderr)
        return 1
    print("回读一致：剩余 0 行")
    return 0


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print("用法：verify.py <db> <count_sql>", file=sys.stderr)
        sys.exit(2)
    sys.exit(main(sys.argv[1], sys.argv[2]))
