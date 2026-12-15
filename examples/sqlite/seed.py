#!/usr/bin/env python3
"""初始化一个演示用 SQLite 库：users / orders 两张表 + 若干行数据。

用法：python3 examples/sqlite/seed.py data/demo-sqlite/app.db
"""
import os
import sqlite3
import sys


def main(path: str) -> int:
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    if os.path.exists(path):
        os.remove(path)
    conn = sqlite3.connect(path)
    conn.executescript(
        """
        CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL);
        CREATE TABLE orders (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL);
        INSERT INTO users (id, name, status) VALUES
          (1, 'alice', 'pending'),
          (2, 'bob', 'pending'),
          (3, 'carol', 'active'),
          (4, 'dave', 'pending');
        INSERT INTO orders (id, user_id, status, created_at) VALUES
          (101, 1, 'open', '2025-11-01'),
          (102, 2, 'open', '2025-11-15'),
          (103, 3, 'paid', '2025-12-01');
        """
    )
    conn.commit()
    conn.close()
    print(f"已初始化演示库：{path}（users 4 行，其中 pending 3 行；orders 3 行，其中 open 2 行）")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "data/demo-sqlite/app.db"))
