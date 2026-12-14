#!/usr/bin/env python3
"""回读（模板）：变更后确认。模板版只回显，真实环境请替换成 receipt adapter 的 verify.sh。"""
import sys

sql = sys.argv[1] if len(sys.argv) > 1 else ""
print(f"verify placeholder for: {sql[:80]}")
