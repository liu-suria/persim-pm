import { reviewLoginPalette } from '../lib/brand';
import { useCallback, useEffect, useState } from 'react';
import { BellRing, Loader2, Save, Send, X } from 'lucide-react';
import { Button } from './ui/Button';

type PushChannelType =
  | 'feishu'
  | 'wecom'
  | 'dingtalk'
  | 'bark'
  | 'serverchan'
  | 'pushplus'
  | 'webhook';

interface PushChannelMeta {
  label: string;
  placeholder: string;
  hint: string;
  supportsSecret: boolean;
}

interface PersonalPushConfig {
  enabled: boolean;
  channelType: PushChannelType;
  endpoint: string;
  secret?: string;
  lastBusinessDelivery?: {status: 'pending' | 'accepted' | 'failed' | 'unknown'; attemptedAt: string} | null;
}

interface PersonalPushModalProps {
  open: boolean;
  onClose: () => void;
  apiBase: string; // e.g. `/api/projects/${id}/review-push-channel` or `/api/notifications/push-channel`
  brandColor?: string;
  title?: string;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
}

const DEFAULT_META: Record<PushChannelType, PushChannelMeta> = {
  feishu: {
    label: '飞书机器人 (Feishu / Lark)',
    placeholder: 'https://open.feishu.cn/open-apis/bot/v2/hook/xxxx',
    hint: '在飞书群 → 设置 → 群机器人 → 添加自定义机器人获取 Webhook 地址；如开启签名校验请填密钥。',
    supportsSecret: true,
  },
  wecom: {
    label: '企业微信机器人 (WeCom)',
    placeholder: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxxx',
    hint: '在企业微信群 → 群机器人 → 添加机器人，复制 Webhook 地址。',
    supportsSecret: false,
  },
  dingtalk: {
    label: '钉钉机器人 (DingTalk)',
    placeholder: 'https://oapi.dingtalk.com/robot/send?access_token=xxxx',
    hint: '在钉钉群 → 智能群助手 → 自定义机器人获取 Webhook；建议开启“加签”并填入 SEC 开头的密钥。',
    supportsSecret: true,
  },
  bark: {
    label: 'Bark (iOS 手机弹窗推送)',
    placeholder: 'https://api.day.app/你的Key',
    hint: 'iPhone 安装 Bark App 后复制专属推送地址即可秒级收通知。',
    supportsSecret: false,
  },
  serverchan: {
    label: 'Server酱 (微信服务号推送)',
    placeholder: 'SCTxxxx（填 SendKey 或完整 API 地址）',
    hint: '填写 Server酱 Turbo 的 SendKey（如 SCT...）或完整 URL。',
    supportsSecret: false,
  },
  pushplus: {
    label: 'PushPlus (微信推送)',
    placeholder: '填写 PushPlus Token（32位字符）',
    hint: '在 pushplus.plus 微信扫码获取 Token 填入即可。',
    supportsSecret: false,
  },
  webhook: {
    label: '通用 Webhook (Slack / Discord / n8n)',
    placeholder: 'https://your-webhook-url.example.com/notify',
    hint: '向指定地址发送标准 JSON POST：{ title, body, type, projectId, createdAt }。',
    supportsSecret: false,
  },
};

export function PersonalPushModal({
  open,
  onClose,
  apiBase,
  brandColor = '#D95D39',
  title = '消息推送设置',
  onNotify,
}: PersonalPushModalProps) {
  const [config, setConfig] = useState<PersonalPushConfig>({
    enabled: false,
    channelType: 'feishu',
    endpoint: '',
    secret: '',
  });
  const [channels, setChannels] = useState<Record<PushChannelType, PushChannelMeta>>(DEFAULT_META);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const reportFeedback = useCallback(
    (text: string, tone: 'ok' | 'err' = 'ok') => {
      setFeedback({ tone, text });
      onNotify?.(text, tone);
    },
    [onNotify]
  );

  const loadConfig = useCallback(async (signal: AbortSignal) => {
    setConfig({enabled: false, channelType: 'feishu', endpoint: '', secret: ''});
    setLoading(true);
    setFeedback(null);
    try {
      const res = await fetch(apiBase, { credentials: 'include', signal });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || `加载推送配置失败 (${res.status})`);
      }
      const data = (await res.json()) as {
        config?: PersonalPushConfig;
        channels?: Record<PushChannelType, PushChannelMeta>;
      };
      if (signal.aborted) return;
      if (data.config) setConfig(data.config);
      if (data.channels) setChannels(data.channels);
    } catch (err) {
      if (!signal.aborted) reportFeedback(err instanceof Error ? err.message : '加载推送配置失败', 'err');
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [apiBase, reportFeedback]);

  useEffect(() => {
    if (open) {
      const controller = new AbortController();
      void loadConfig(controller.signal);
      return () => controller.abort();
    } else {
      setFeedback(null);
    }
  }, [open, loadConfig]);

  useEffect(() => {
    const pending = config.lastBusinessDelivery;
    if (!open || pending?.status !== 'pending') return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refreshReceipt() {
      try {
        const res = await fetch(apiBase, { credentials: 'include', signal: controller.signal });
        if (res.ok) {
          const data = await res.json() as {config: PersonalPushConfig};
          if (!controller.signal.aborted) {
            setConfig(previous => previous.lastBusinessDelivery === pending
              ? { ...previous, lastBusinessDelivery: data.config.lastBusinessDelivery } : previous);
            return;
          }
        }
      } catch { /* A transient read failure leaves the pending receipt visible. */ }
      if (!controller.signal.aborted) timer = setTimeout(refreshReceipt, 2500);
    }
    timer = setTimeout(refreshReceipt, 1500);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [open, apiBase, config.lastBusinessDelivery]);

  // v2.13: Esc is handled by the shared overlay behaviour (overlay-behavior.ts), which also asks
  // before discarding typed input; a private listener here would bypass that.

  const handleSave = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch(apiBase, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || `保存失败 (${res.status})`);
      }
      reportFeedback('消息推送设置已保存', 'ok');
      onClose();
    } catch (err) {
      reportFeedback(err instanceof Error ? err.message : '保存失败', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (savedChannel = false) => {
    if (!config.endpoint.trim()) {
      reportFeedback('请先填写推送地址或 Token', 'err');
      return;
    }
    setTesting(true);
    setFeedback(null);
    try {
      const res = await fetch(`${apiBase}/test`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(savedChannel ? {} : { ...config, enabled: true }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `测试推送失败 (${res.status})`);
      }
      if (!savedChannel) setConfig((prev) => ({ ...prev, enabled: true }));
      reportFeedback('测试消息已发送！请检查您的飞书/企微/钉钉/手机通知', 'ok');
    } catch (err) {
      reportFeedback(err instanceof Error ? err.message : '测试推送失败', 'err');
    } finally {
      setTesting(false);
    }
  };

  if (!open) return null;

  const activeMeta = channels[config.channelType] ?? DEFAULT_META.feishu;

  return (
    <div
      className="ui-overlay ui-overlay-solo fixed inset-0 z-[1500] flex items-center justify-center bg-stone-900/40 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-line bg-white p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between gap-2 border-b border-line/80 pb-3">
          <div className="flex items-center gap-2">
            <BellRing className="h-4 w-4" style={{ color: brandColor }} />
            <h3 className="text-sm font-bold text-stone-900">{title}</h3>
          </div>
          <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={onClose} />
        </div>

        {feedback && (
          <div
            className={`rounded-xl border px-3 py-2 text-xs font-medium ${
              feedback.tone === 'err'
                ? 'border-rose-200 bg-rose-50 text-rose-700'
                : 'border-emerald-200 bg-emerald-50 text-emerald-700'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-stone-500">
            <Loader2 className="h-4 w-4 animate-spin text-brand" />
            加载推送配置...
          </div>
        ) : (
          <div className="space-y-3.5">
            <p className="text-xs leading-relaxed text-stone-500">
              配置后，属于您账号的状态更新、发版提醒、评论与研发协同问题将同步推送到您的常用软件，无需一直盯着网页。
            </p>

            <section aria-label="最近业务投递" className="rounded-xl border border-line p-3 text-xs text-stone-700">
              <h4 className="font-semibold">最近业务投递</h4>
              {config.lastBusinessDelivery ? (
                <div className="mt-1 space-y-1">
                  <p>{config.lastBusinessDelivery.status === 'accepted' ? '推送通道已接收' :
                    config.lastBusinessDelivery.status === 'failed' ? '投递失败，请检查推送配置后复测。' :
                    config.lastBusinessDelivery.status === 'unknown' ? '未能确认投递结果，可复测当前通道。' : '正在等待通道回执'}</p>
                  <time dateTime={config.lastBusinessDelivery.attemptedAt}>{new Date(config.lastBusinessDelivery.attemptedAt).toLocaleString()}</time>
                  {(config.lastBusinessDelivery.status === 'failed' || config.lastBusinessDelivery.status === 'unknown') && <div><Button size="xs" disabled={testing} onClick={() => void handleTest(true)}>复测已保存通道</Button></div>}
                </div>
              ) : <p className="mt-1">暂无业务投递记录</p>}
            </section>

            <label className="flex items-center justify-between rounded-xl border border-line bg-canvas px-3.5 py-2.5 cursor-pointer">
              <span className="text-xs font-semibold text-stone-800">启用外部消息推送</span>
              <input
                type="checkbox"
                checked={config.enabled}
                onChange={(e) => setConfig((prev) => ({ ...prev, lastBusinessDelivery: null, enabled: e.target.checked }))}
                className="h-4 w-4 rounded"
                style={{ accentColor: brandColor }}
              />
            </label>

            <div>
              <label className="mb-1 block text-xs font-semibold text-stone-700">选择推送通道</label>
              <select
                value={config.channelType}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    lastBusinessDelivery: null, channelType: e.target.value as PushChannelType,
                  }))
                }
                className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
              >
                {(Object.entries(channels) as Array<[PushChannelType, PushChannelMeta]>).map(
                  ([key, meta]) => (
                    <option key={key} value={key}>
                      {meta.label}
                    </option>
                  )
                )}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-stone-700">
                Webhook 地址 / Token *
              </label>
              <input
                type="text"
                value={config.endpoint}
                onChange={(e) => setConfig((prev) => ({ ...prev, lastBusinessDelivery: null, endpoint: e.target.value }))}
                placeholder={activeMeta.placeholder}
                className="w-full rounded-xl border border-line bg-white px-3 py-2 font-mono text-xs text-stone-900 focus:border-brand focus:outline-none"
              />
              <p className="mt-1 text-[11px] leading-relaxed text-stone-500">{activeMeta.hint}</p>
            </div>

            {activeMeta.supportsSecret && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-stone-700">
                  加签密钥 Secret（可选）
                </label>
                <input
                  type="password"
                  value={config.secret ?? ''}
                  onChange={(e) => setConfig((prev) => ({ ...prev, lastBusinessDelivery: null, secret: e.target.value }))}
                  placeholder="如机器人开启了签名校验，请填写密钥"
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 font-mono text-xs text-stone-900 focus:border-brand focus:outline-none"
                />
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-line/80">
              <Button disabled={testing || !config.endpoint.trim()} onClick={() => void handleTest()}>
                {testing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                发送测试消息
              </Button>

              <div className="flex items-center gap-2">
                <Button onClick={onClose}>
                  取消
                </Button>
                <Button
                  variant="primary"
                  disabled={saving}
                  onClick={() => void handleSave()}
                  className="hover:brightness-90"
                  style={{ backgroundColor: reviewLoginPalette(brandColor).ink }}
                >
                  {saving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  保存设置
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
