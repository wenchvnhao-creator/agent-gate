#!/usr/bin/env python3
"""下游执行器（模板）：真实环境请替换成你自己的受控执行脚本。

模板版**不连任何数据库**，只回显收到的 SQL，方便本地验证网关链路。
"""
import sys

sql = sys.argv[1] if len(sys.argv) > 1 else ""
print(f"db_exec placeholder executed: {sql[:120]}")
