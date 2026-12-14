FROM node:22-slim

ENV NODE_ENV=production \
    PYTHONUTF8=1 \
    PYTHONIOENCODING=utf-8

RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json ./
COPY src ./src
COPY config ./config
COPY adapters ./adapters

# 两个内核：策略（guardrail-kit）与执行闸门（receipt），均以源码挂载/复制方式就位
COPY guardrail-kit /opt/guardrail-kit
COPY receipt /opt/receipt

ENV GUARDRAIL_HOME=/opt/guardrail-kit \
    RECEIPT_CLI=/opt/receipt/cli.py \
    RECEIPT_CWD=/opt/receipt \
    AGENT_GATE_DB=/data/agent-gate.sqlite \
    AGENT_GATE_TOOLS_FILE=/app/config/tools.json \
    AGENT_GATE_AGENTS_FILE=/data/agents.json \
    AGENT_GATE_HOST=0.0.0.0 \
    AGENT_GATE_PORT=8787

VOLUME ["/data"]
EXPOSE 8787

CMD ["node", "src/index.mjs"]
