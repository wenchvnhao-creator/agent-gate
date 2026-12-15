#!/usr/bin/env python3
"""预检（只读）：执行 count SQL，打印 hits=N。

契约：输出必须包含一行 `hits=<整数>`，receipt plan / receipt run 都按它校验命中数。
成功退出 0；查询失败退出 2（按 fail-closed 处理，不会进入审批/执行）。

用法：python3 examples/sqlite/precheck.py <db> "<count_sql>"
"""
import sys

from _db import open_ro


def main(db: str, count_sql: str) -> int:
    if not count_sql.strip():
        print("缺少 count_sql", file=sys.stderr)
        return 2
    conn = open_ro(db)
    try:
        row = conn.execute(count_sql).fetchone()
        hits = int(row[0]) if row and row[0] is not None else 0
    finally:
        conn.close()
    print(f"预期影响 {hits} 行（只读预检）")
    print(f"hits={hits}")
    return 0


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print("用法：precheck.py <db> <count_sql>", file=sys.stderr)
        sys.exit(2)
    sys.exit(main(sys.argv[1], sys.argv[2]))
