import { confirmMessage } from '../../components/ui/feedback';
import { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, ShieldOff, Smartphone } from 'lucide-react';
import { api } from '../../lib/api';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { QrCode } from '../../components/ui/QrCode';
import { errorText } from '../../lib/error-text';

const inputCls =
  'w-full rounded-lg border border-line bg-white px-3 py-2 text-[13px] text-stone-900 placeholder:text-stone-400 focus:border-brand focus:outline-none';

/**
 * v2.7.10: optional TOTP two-step verification for the signed-in workbench account.
 * Works with any authenticator app (Microsoft / Google Authenticator, 1Password…).
 */
export function TwoFactorCard({
  onNotify,
}: {
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.getTwoFactorStatus();
      setEnabled(res.enabled);
    } catch {
      setEnabled(null); // auth disabled (dev mode) or not signed in
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      onNotify(errorText(err, '操作失败'), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (enabled === null) return null;

  return (
    <Card
      title={
        <span className="inline-flex items-center gap-2">
          两步验证
          {enabled ? <Badge tone="success">已开启</Badge> : <Badge>未开启</Badge>}
        </span>
      }
      description="开启后，登录工作台除密码外还需输入身份验证器 App（Microsoft / Google Authenticator、1Password 等）中的 6 位动态码。"
    >
      {enabled ? (
        <div className="grid gap-3 md:grid-cols-3 md:items-end">
          <input className={inputCls} type="password" placeholder="当前密码" value={password} onChange={e => setPassword(e.target.value)} />
          <input
            className={inputCls}
            inputMode="numeric"
            maxLength={6}
            placeholder="6 位验证码"
            value={code}
            onChange={e => setCode(e.target.value.replace(/\D/g, ''))}
          />
          <Button
            variant="danger"
            icon={ShieldOff}
            loading={busy}
            onClick={() =>
              void run(async () => {
                if (!(await confirmMessage('关闭两步验证？下次登录该账号仅需密码。', { confirmLabel: '关闭两步验证', danger: true }))) return;
                await api.disableTwoFactor({ code, password });
                setCode('');
                setPassword('');
                onNotify('两步验证已关闭', 'info');
                await load();
              })
            }
          >
            关闭两步验证
          </Button>
        </div>
      ) : setup ? (
        <div className="space-y-3">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <QrCode value={setup.otpauthUrl} label="两步验证二维码，用身份验证器 App 扫描" />
            <div className="min-w-0 flex-1 space-y-2">
              <ol className="list-decimal space-y-1 pl-5 text-[13px] text-stone-600">
                <li>用身份验证器 App 扫描左侧二维码；</li>
                <li>无法扫码时选择“手动输入密钥”，账户名任意，密钥如下（基于时间）：</li>
              </ol>
              <code className="block select-all break-all rounded-lg border border-line bg-canvas px-3 py-2 font-mono text-sm tracking-wider text-stone-900">
                {setup.secret.replace(/(.{4})/g, '$1 ').trim()}
              </code>
              <p className="text-[12px] text-stone-500">然后输入 App 显示的 6 位验证码完成开启。</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              className={`${inputCls} max-w-[200px]`}
              inputMode="numeric"
              maxLength={6}
              placeholder="App 显示的 6 位验证码"
              value={code}
              onChange={e => setCode(e.target.value.replace(/\D/g, ''))}
            />
            <Button
              variant="primary"
              icon={ShieldCheck}
              loading={busy}
              onClick={() =>
                void run(async () => {
                  await api.enableTwoFactor(code);
                  setSetup(null);
                  setCode('');
                  onNotify('两步验证已开启，下次登录需输入验证码', 'success');
                  await load();
                })
              }
            >
              验证并开启
            </Button>
          </div>
        </div>
      ) : (
        <Button
          variant="secondary"
          icon={Smartphone}
          loading={busy}
          onClick={() =>
            void run(async () => {
              setSetup(await api.setupTwoFactor());
            })
          }
        >
          设置两步验证
        </Button>
      )}
    </Card>
  );
}
