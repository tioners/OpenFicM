/**
 * 中转站的"渠道不可用"错误：请求已通过鉴权，但上游渠道全部失败。
 *
 * new-api 在上游 CPU 过载或渠道故障时返回 400 + code=get_channel_failed，
 * 消息形如"重试渠道均失败（共 3 次尝试）: system cpu overloaded (current: 93.3%)"。
 * 这类错误是瞬时的：同一请求稍后重发通常能命中空闲渠道，因此按可重试处理，
 * 而不是让用户等到超时才看到失败。
 */
export const TRANSIENT_CHANNEL_PATTERN = /(get_channel_failed|channel\s*not\s*available|cpu\s*overload|重试渠道均失败|渠道.*失败|overloaded)/i;
// 额度/余额类 429 与限流不同：等多久都不会恢复，重试只是浪费时间和请求数。
export const QUOTA_EXHAUSTED_PATTERN = /(quota|insufficient|billing|balance|credit|subscription_sharing_usage|usage[_\s-]*limit|额度|余额|欠费|配额)/i;

// CLI 内核只在错误文字里带回上游状态：认 HTTP 状态、状态字段和网关、Google 接口常见的瞬时故障措辞。
const TRANSIENT_STATUS_PATTERN = new RegExp([
  '(?:\\bHTTP|\\bstatus(?:\\s+code)?\\b|status_code|\\bunexpected\\s+status|\\berror\\s+code|\\bcode)\\s*[:=]?\\s*["\']?(408|429|500|502|503|504)\\b',
  '\\b(408|429|500|502|503|504)\\s+(?:bad\\s+gateway|service\\s+unavailable|gateway\\s+time-?out|request\\s+timeout|internal\\s+server\\s+error)\\b',
  '\\bbad\\s+gateway\\b',
  '\\bservice\\s+unavailable\\b',
  '\\bgateway\\s+time-?out\\b',
  'stream\\s+disconnected',
  'connection\\s+closed\\s+before',
  'error\\s+sending\\s+request',
  'network\\s+error',
  'temporarily\\s+unavailable',
  'try\\s+again\\s+later',
].join("|"), "i");
// Google 接口用大写的状态名表示过载和瞬断；保持大小写敏感，避免把普通的 "unavailable" 当成瞬时故障。
const TRANSIENT_STATUS_NAME = /\b(RESOURCE_EXHAUSTED|UNAVAILABLE|DEADLINE_EXCEEDED|ECONNRESET|ECONNREFUSED|ETIMEDOUT)\b/;
const RATE_LIMIT_PATTERN = /\b429\b|rate\s*limit|too\s+many\s*requests|RESOURCE_EXHAUSTED/i;

/**
 * 模型服务的错误文字是否属于等待后重发有望成功的瞬时故障。
 * 额度或余额用完的 429 不算：等多久都不会恢复。
 */
export function classifyTransientModelError(message: string): "server" | "rate-limit" | null {
  if (QUOTA_EXHAUSTED_PATTERN.test(message)) return null;
  if (TRANSIENT_CHANNEL_PATTERN.test(message)) return "server";
  const status = TRANSIENT_STATUS_PATTERN.exec(message);
  const statusName = TRANSIENT_STATUS_NAME.test(message);
  if (!status && !statusName) return null;
  return status?.[1] === "429" || status?.[2] === "429" || RATE_LIMIT_PATTERN.test(message) ? "rate-limit" : "server";
}
