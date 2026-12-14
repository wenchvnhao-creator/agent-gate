/**
 * 通用 Webhook 通知：失败只记审计，**绝不阻塞审批与执行**。
 *
 * 事件：approval_pending / approval_approved / approval_rejected / approval_expired /
 *       execution_succeeded / execution_failed
 */
export async function notify(cfg, store, event, payload = {}) {
  if (!cfg.webhookUrl) return { sent: false, reason: '未配置 AGENT_GATE_WEBHOOK_URL' }
  const body = {
    event,
    at: new Date().toISOString(),
    ...payload,
  }
  try {
    const res = await fetch(cfg.webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(cfg.webhookTimeoutMs || 5000),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return { sent: true }
  } catch (err) {
    try {
      store.appendAudit({
        ts: new Date().toISOString(),
        agentId: payload.agent_id || 'gateway',
        actorId: payload.actor_id || '',
        action: 'notify_failed',
        requestId: payload.request_id || '',
        payload: { event, error: String((err && err.message) || err) },
      })
    } catch {
      /* 通知失败的审计也失败时，不再向上抛，避免影响主流程 */
    }
    return { sent: false, reason: String((err && err.message) || err) }
  }
}
