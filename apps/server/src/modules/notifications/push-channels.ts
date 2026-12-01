import { readPushReceipt, startPushAttempt, type StoredPushReceipt } from './push-delivery-state.js';
import { getJsonSystemSetting, setJsonSystemSetting, listSystemSettingsByPrefix } from '../../utils/system-settings.js';
import { outbound, outboundTarget } from '../../utils/outbound.js';
import { memberNotificationFilter, type NotificationAudience } from './visibility.js';
import { createHmac } from 'node:crypto';
import { getWorkbenchProjectScope } from '../auth/project-scope.js';
import type { DatabaseSync } from 'node:sqlite';
import { nowIso } from '../../utils/ids.js';
import { envSwitch } from '../../config/env.js';

export async function validateOutboundUrl(rawUrl: string): Promise<URL> {
  return (await outboundTarget(rawUrl, { httpsOnly: !envSwitch('allowHttpPush') })).url;
}

export type PushChannelType =
  | 'feishu'
  | 'wecom'
  | 'dingtalk'
  | 'bark'
  | 'serverchan'
  | 'pushplus'
  | 'webhook';

export interface PersonalPushConfig {
  enabled: boolean;
  channelType: PushChannelType;
  endpoint: string; // Webhook URL, Bark URL, ServerChan SendKey/URL, or PushPlus Token
  secret?: string; // Optional signing secret (Feishu / DingTalk)
  updatedAt?: string;
}

export const PUSH_CHANNEL_META: Record<
  PushChannelType,
  { label: string; placeholder: string; hint: string; supportsSecret: boolean }
> = {
  feishu: {
    label: '飞书机器人 (Feishu / Lark)',
    placeholder: 'https://open.feishu.cn/open-apis/bot/v2/hook/xxxx',
    hint: '在飞书群 → 设置 → 群机器人 → 添加自定义机器人获取 Webhook 地址；如开启签名校验请填密钥。',
    supportsSecret: true
  },
  wecom: {
    label: '企业微信机器人 (WeCom)',
    placeholder: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxxx',
    hint: '在企业微信群 → 群机器人 → 添加机器人，复制 Webhook 地址。',
    supportsSecret: false
  },
  dingtalk: {
    label: '钉钉机器人 (DingTalk)',
    placeholder: 'https://oapi.dingtalk.com/robot/send?access_token=xxxx',
    hint: '在钉钉群 → 智能群助手 → 自定义机器人获取 Webhook；建议开启“加签”并填入 SEC 开头的密钥。',
    supportsSecret: true
  },
  bark: {
    label: 'Bark (iOS 手机弹窗推送)',
    placeholder: 'https://api.day.app/你的Key',
    hint: 'iPhone 安装 Bark App 后复制专属推送地址即可秒级收通知。',
    supportsSecret: false
  },
  serverchan: {
    label: 'Server酱 (微信服务号推送)',
    placeholder: 'SCTxxxx（填 SendKey 或完整 API 地址）',
    hint: '填写 Server酱 Turbo 的 SendKey（如 SCT...）或完整 URL。',
    supportsSecret: false
  },
  pushplus: {
    label: 'PushPlus (微信推送)',
    placeholder: '填写 PushPlus Token（32位字符）',
    hint: '在 pushplus.plus 微信扫码获取 Token 填入即可。',
    supportsSecret: false
  },
  webhook: {
    label: '通用 Webhook (Slack / Discord / n8n)',
    placeholder: 'https://your-webhook-url.example.com/notify',
    hint: '向指定地址发送标准 JSON POST：{ title, body, type, projectId, createdAt }。',
    supportsSecret: false
  }
};

const VALID_CHANNELS = new Set<PushChannelType>([
  'feishu',
  'wecom',
  'dingtalk',
  'bark',
  'serverchan',
  'pushplus',
  'webhook'
]);

export function normalizePushConfig(raw: unknown): PersonalPushConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawType = String(obj.channelType ?? 'feishu').trim() as PushChannelType;
  const channelType: PushChannelType = VALID_CHANNELS.has(rawType) ? rawType : 'feishu';
  return {
    enabled: Boolean(obj.enabled),
    channelType,
    endpoint: String(obj.endpoint ?? '').trim(),
    secret: typeof obj.secret === 'string' ? obj.secret.trim() : '',
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined
  };
}

type StoredPushConfig = PersonalPushConfig & { businessReceipt?: StoredPushReceipt };

function decodeStoredPushConfig(raw: unknown): StoredPushConfig {
  const receipt = (raw as { businessReceipt?: unknown } | null)?.businessReceipt;
  return { ...normalizePushConfig(raw), businessReceipt: readPushReceipt(receipt) };
}

function readPersonalPushConfig(
  db: DatabaseSync,
  projectId: string | null,
  ownerKey: string
): StoredPushConfig {
  // Store project-member push configs under project_specs (kind='member_push_channel', key=ownerKey)
  // Store global workbench user push configs under system_settings (key='push_channel:<ownerKey>')
  if (!projectId) {
    return decodeStoredPushConfig(getJsonSystemSetting(db, `push_channel:${ownerKey}`, null));
  }

  const row = db
    .prepare(
      `SELECT value_json, updated_at FROM project_standard_overrides
       WHERE project_id = ? AND kind = 'member_push_channel' AND key = ?`
    )
    .get(projectId, ownerKey) as { value_json: string; updated_at: string } | undefined;

  if (!row?.value_json) return normalizePushConfig(null);
  try {
    return decodeStoredPushConfig({ ...JSON.parse(row.value_json), updatedAt: row.updated_at });
  } catch {
    return normalizePushConfig(null);
  }
}

function maskedEndpoint(endpoint: string) {
  if (!endpoint) return '';
  try { return new URL(endpoint).origin + '/***'; } catch { return '****'; }
}

// A saved channel can be passed straight to the delivery service by the test-send routes.
// Keep delivery credentials out of the returned settings, including spreads and JSON serialization.
const deliverySettings = new WeakMap<PersonalPushConfig, PersonalPushConfig>();

const PUSH_TIMEOUT_MS = 6000;

function publicSettings(raw: StoredPushConfig) {
  const { businessReceipt, ...settings } = raw;
  const status = businessReceipt?.status === 'pending' && Date.now() - Date.parse(businessReceipt.attemptedAt) > PUSH_TIMEOUT_MS
    ? 'unknown' : businessReceipt?.status;
  const view = {
    ...settings,
    lastBusinessDelivery: businessReceipt ? { status, attemptedAt: businessReceipt.attemptedAt } : null,
    endpoint: maskedEndpoint(raw.endpoint), secret: raw.secret ? '****' : '',
    hasEndpoint: Boolean(raw.endpoint)
  };
  deliverySettings.set(view, raw);
  return view;
}

export function getPersonalPushConfig(db: DatabaseSync, projectId: string | null, ownerKey: string) {
  return publicSettings(readPersonalPushConfig(db, projectId, ownerKey));
}

export function savePersonalPushConfig(
  db: DatabaseSync,
  projectId: string | null,
  ownerKey: string,
  input: unknown
) {
  const ts = nowIso();
  const normalized: StoredPushConfig = { ...normalizePushConfig(input), updatedAt: ts };
  const previous = readPersonalPushConfig(db, projectId, ownerKey);
  if (normalized.endpoint === '****' || normalized.endpoint.endsWith('/***')) {
    if (normalized.endpoint !== maskedEndpoint(previous.endpoint) || normalized.channelType !== previous.channelType)
      throw Object.assign(new Error('通知渠道已变化，请刷新或填写新地址'), {statusCode:400});
    normalized.endpoint = previous.endpoint;
  }
  if (normalized.secret === '****') normalized.secret = previous.secret;
  if (normalized.enabled && previous.enabled && normalized.channelType === previous.channelType &&
      normalized.endpoint === previous.endpoint && normalized.secret === previous.secret) {
    normalized.businessReceipt = previous.businessReceipt;
  }

  if (!projectId) {
    setJsonSystemSetting(db, `push_channel:${ownerKey}`, normalized, ts);
    return publicSettings(normalized);
  }

  const id = `${projectId}:member_push_channel:${ownerKey}`;
  db.prepare(
    `INSERT INTO project_standard_overrides (id, project_id, dimension, kind, key, label, value_json, updated_at)
     VALUES (?, ?, 'interaction_rules', 'member_push_channel', ?, ?, ?, ?)
     ON CONFLICT(project_id, kind, key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_at = excluded.updated_at`
  ).run(id, projectId, ownerKey, `个人推送通道 (${ownerKey})`, JSON.stringify(normalized), ts);
  return publicSettings(normalized);
}

export async function sendPushMessage(
  config: PersonalPushConfig,
  payload: { title: string; body: string; type?: string; projectId?: string | null; url?: string }
): Promise<{ ok: boolean; status?: number; error?: string }> {
  config = deliverySettings.get(config) ?? config;
  const endpoint = config.endpoint.trim();
  if (!endpoint) {
    return { ok: false, error: '推送地址 / Token 不能为空' };
  }

  const title = payload.title.trim() || '系统通知';
  const body = payload.body.trim() || title;
  const textLine = body === title ? title : `${title}\n${body}`;

  let targetUrl = endpoint;
  let reqBody: unknown;

  switch (config.channelType) {
    case 'feishu': {
      const msg: Record<string, unknown> = {
        msg_type: 'text',
        content: { text: textLine }
      };
      if (config.secret) {
        const timestamp = String(Math.floor(Date.now() / 1000));
        const sign = createHmac('sha256', `${timestamp}\n${config.secret}`)
          .update('')
          .digest('base64');
        msg.timestamp = timestamp;
        msg.sign = sign;
      }
      reqBody = msg;
      break;
    }
    case 'wecom': {
      reqBody = {
        msgtype: 'markdown',
        markdown: {
          content: `**${title}**\n> ${body}`
        }
      };
      break;
    }
    case 'dingtalk': {
      if (config.secret) {
        const timestamp = Date.now();
        const sign = encodeURIComponent(
          createHmac('sha256', config.secret)
            .update(`${timestamp}\n${config.secret}`)
            .digest('base64')
        );
        const sep = targetUrl.includes('?') ? '&' : '?';
        targetUrl = `${targetUrl}${sep}timestamp=${timestamp}&sign=${sign}`;
      }
      reqBody = {
        msgtype: 'markdown',
        markdown: {
          title,
          text: `### ${title}\n\n${body}`
        }
      };
      break;
    }
    case 'bark': {
      const cleanBase = endpoint.replace(/\/+$/, '');
      targetUrl = cleanBase;
      reqBody = {
        title,
        body,
        group: '产品评审通知',
        ...(payload.url ? { url: payload.url } : {})
      };
      break;
    }
    case 'serverchan': {
      targetUrl = /^https?:\/\//i.test(endpoint)
        ? endpoint
        : `https://sctapi.ftqq.com/${encodeURIComponent(endpoint)}.send`;
      reqBody = { title, desp: body };
      break;
    }
    case 'pushplus': {
      targetUrl = 'https://www.pushplus.plus/send';
      reqBody = {
        token: endpoint,
        title,
        content: body.replace(/\n/g, '<br/>'),
        template: 'html'
      };
      break;
    }
    case 'webhook':
    default: {
      reqBody = {
        title,
        body,
        type: payload.type ?? 'notification',
        projectId: payload.projectId ?? null,
        url: payload.url ?? null,
        createdAt: nowIso()
      };
      break;
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PUSH_TIMEOUT_MS);
  try {
    const res = await outbound.fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(reqBody),
      signal: controller.signal
    }, { httpsOnly: !envSwitch('allowHttpPush') });
    if (!res.ok) {
      return { ok: false, status: res.status, error: `推送失败 (HTTP ${res.status})` };
    }
    if (config.channelType !== 'webhook') {
      const receipt = await res.json().catch(() => null);
      const code = config.channelType === 'feishu' ? receipt?.code ?? receipt?.StatusCode
        : config.channelType === 'wecom' || config.channelType === 'dingtalk' ? receipt?.errcode
        : receipt?.code;
      const successCode = config.channelType === 'bark' || config.channelType === 'pushplus' ? 200 : 0;
      if (code !== successCode) {
        const detail = typeof code === 'number' ? `业务码 ${code}` : '缺少有效回执';
        return { ok: false, status: res.status, error: `推送服务未确认接收（${detail}）` };
      }
    }
    return { ok: true, status: res.status };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      error: isAbort ? '推送请求超时' : '推送请求失败'
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fire-and-forget asynchronous push dispatch to matching project members & workbench admins
 * who have enabled a personal push channel. Never blocks or throws into the HTTP response.
 */
export function triggerExternalPushesAsync(
  db: DatabaseSync,
  input: NotificationAudience & {
    projectId: string | null;
    title: string;
    body: string;
  }
): void {
  const batches = new Map<string, { config: PersonalPushConfig; settle: Array<(accepted: boolean) => void> }>();
  const enqueueConfig = (project: string | null, owner: string, raw: string) => {
    const config = normalizePushConfig(JSON.parse(raw));
    if (!config.enabled || !config.endpoint) return;
    const settle = startPushAttempt(db, project, owner, raw);
    if (!settle) return;
    const signingSecret = PUSH_CHANNEL_META[config.channelType].supportsSecret ? config.secret : undefined;
    const key = JSON.stringify([config.channelType, config.endpoint, signingSecret]);
    const batch = batches.get(key);
    if (batch) batch.settle.push(settle);
    else batches.set(key, { config, settle: [settle] });
  };

  function authorizedWorkbenchOwner(ownerKey: string): boolean {
    if (input.type.startsWith('work_order.') && input.targetMemberIds.length) return false;
    if (!ownerKey.startsWith('user:')) return false;
    const user = db.prepare('SELECT id, role FROM users WHERE id = ? AND disabled_at IS NULL')
      .get(ownerKey.slice('user:'.length)) as { id: string; role: string } | undefined;
    if (!user) return false;
    const scope = getWorkbenchProjectScope(db, user);
    return !input.projectId || !scope || scope.has(input.projectId);
  }

  try {
    // 1. Project members' personal push channels (only enabled existing members)
    if (input.projectId) {
      const rows = db
        .prepare(
          `SELECT key, value_json FROM project_standard_overrides
           WHERE project_id = ? AND kind = 'member_push_channel'`
        )
        .all(input.projectId) as Array<{ key: string; value_json: string }>;

      for (const row of rows) {
        if (row.key.startsWith('member:')) {
          const memberId = row.key.slice('member:'.length);
          if (!memberNotificationFilter(db, input.projectId, memberId)(input)) continue;
        } else if (!authorizedWorkbenchOwner(row.key)) continue;
        try {
          enqueueConfig(input.projectId, row.key, row.value_json);
        } catch {
          // ignore malformed config
        }
      }
    }

    // 2. Workbench admin/user personal push channels (stored in system_settings)
    const wbRows = listSystemSettingsByPrefix(db, 'push_channel:user:');
    for (const r of wbRows) {
      if (!authorizedWorkbenchOwner(r.key.slice('push_channel:'.length))) continue;
      try {
        enqueueConfig(null, r.key.slice('push_channel:'.length), r.value);
      } catch {
        // ignore
      }
    }
  } catch {
    return;
  }

  for (const { config, settle } of batches.values()) {
    void sendPushMessage(config, { title: input.title, body: input.body, type: input.type, projectId: input.projectId })
      .then(result => {
        for (const finish of settle) finish(result.ok);
      }).catch(() => { /* The database may already be closed during shutdown. */ });
  }
}
