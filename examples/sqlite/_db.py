"""SQLite 适配器公共工具：只读连接 + 表名/列名安全校验。"""
from __future__ import annotations

import re
import sqlite3

IDENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def open_ro(path: str) -> sqlite3.Connection:
    if not path:
        raise SystemExit("缺少数据库路径")
    return sqlite3.connect(f"file:{path}?mode=ro", uri=True)


def open_rw(path: str) -> sqlite3.Connection:
    if not path:
        raise SystemExit("缺少数据库路径")
    return sqlite3.connect(path)


def check_ident(name: str, kind: str = "标识符") -> str:
    if not name or not IDENT.match(name):
        raise SystemExit(f"非法{kind}：{name!r}（只允许字母/数字/下划线）")
    return name
