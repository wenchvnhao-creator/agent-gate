#!/usr/bin/env python3
"""备份（模板）：把待改对象整份导出到网关指定的路径（{__backup_to}）。

模板版不连库，只把收到的 SQL 文本写入备份文件，保证「备份非空」这一硬门槛可被验证。
真实环境请替换成 receipt adapter 生成的 backup.sh（导出整行 CSV）。
"""
import sys

sql = sys.argv[1] if len(sys.argv) > 1 else ""
target = sys.argv[2] if len(sys.argv) > 2 else ""
if not target:
    print("缺少备份目标路径", file=sys.stderr)
    sys.exit(2)
with open(target, "w", encoding="utf-8") as handle:
    handle.write(f"-- backup of statement\n{sql}\n")
print(f"backup placeholder written: {target}")
