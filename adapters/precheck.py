#!/usr/bin/env python3
"""只读预检（模板）：打印 hits=N，由 receipt plan / receipt run 校验。

这是占位实现：把 SQL 当作文本做一次保守的行数估计，真实环境请替换成
`receipt adapter` 生成的 precheck.sh（连库、只读、输出 hits=N）。
"""
import sys

sql = sys.argv[1] if len(sys.argv) > 1 else ""
print("hits=1")
print(f"precheck placeholder for: {sql[:80]}")
