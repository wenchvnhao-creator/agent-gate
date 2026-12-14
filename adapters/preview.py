#!/usr/bin/env python3
"""只读预览（模板）：打印前 N 行样例。真实环境请替换成 receipt adapter 生成的 preview.sh。"""
import sys

sql = sys.argv[1] if len(sys.argv) > 1 else ""
print("preview placeholder (no database connection in the template)")
print(f"sql: {sql[:120]}")
