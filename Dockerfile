# 构建上下文是 agent-gate 的父目录（需要同级的 receipt / guardrail-kit）：
#   docker compose build
#   docker compose -f docker-compose.demo.yml up --build
FROM node:22-slim

ENV NODE_ENV=production \
    PYTHONUTF8=1 \
    PYTHONIOENCODING=utf-8

RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 ca-certificates bash \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY agent-gate/package.json ./package.json
COPY agent-gate/src ./src
COPY agent-gate/config ./config
COPY agent-gate/adapters ./adapters
COPY agent-gate/examples ./examples
COPY agent-gate/tools ./tools

# 两个内核：策略（guardrail-kit）与执行闸门（receipt），以源码方式随镜像就位
COPY guardrail-kit /opt/guardrail-kit
COPY receipt /opt/receipt

ENV GUARDRAIL_HOME=/opt/guardrail-kit \
    RECEIPT_CLI=/opt/receipt/cli.py \
    RECEIPT_CWD=/opt/receipt \
    AGENT_GATE_DB=/data/agent-gate.sqlite \
    AGENT_GATE_TOOLS_FILE=/app/config/tools.json \
    AGENT_GATE_AGENTS_FILE=/data/agents.json \
    AGENT_GATE_WORKDIR=/app \
    AGENT_GATE_HOST=0.0.0.0 \
    AGENT_GATE_PORT=8787

VOLUME ["/data"]
EXPOSE 8787

CMD ["node", "src/index.mjs"]
