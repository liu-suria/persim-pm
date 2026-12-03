import type { WorkbenchSessionUser } from '@persim/shared';
import { ReadError } from './ui/ReadError';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowRight, Eye, EyeOff, Loader2, ShieldCheck } from 'lucide-react';
import { ApiError } from '../lib/api-types';
import { api, type AuthMeResponse } from '../lib/api';
import { APP_VERSION } from '../lib/app-version';
import { PersimmonHero, PersimmonMark } from './PersimmonArt';
import { errorText } from '@persim/shared';

interface AuthGateContext {
  user: WorkbenchSessionUser | null;
  authRequired: boolean;
  onLogout: () => Promise<void>;
}

interface AuthGateProps {
  children: (ctx: AuthGateContext) => ReactNode;
}

// v2.7.14 login redesign: follows the 1.9.x central login (cream story panel, "好产品，从每一件小柿开始",
// three-step path card) with an original persimmon as the hero visual.
const WORKFLOW_STEPS = [
  { num: '01', title: '梳理想法', desc: '资料与知识' },
  { num: '02', title: '打磨产品', desc: '需求与原型' },
  { num: '03', title: '推进交付', desc: '协作与验收' },
];

const INPUT_CLASS =
  'mt-2 w-full min-h-[48px] rounded-lg border border-[#e3d9cf] bg-[#fdfbf8] px-3.5 py-2.5 text-base text-stone-900 placeholder:text-stone-400 transition-[border-color,box-shadow] focus:border-brand focus:bg-white focus:outline-none focus:ring-[3px] focus:ring-brand/15 motion-reduce:transition-none';
const LABEL_CLASS = 'block text-[13px] font-semibold text-stone-700';

export function AuthGate({ children }: AuthGateProps) {
  const [auth, setAuth] = useState<AuthMeResponse | null>(null);
  const [checking, setChecking] = useState(true);

  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  // First run on a protected deployment: the one-time credential the operator set (SURIA_V2_SETUP_TOKEN).
  const [setupToken, setSetupToken] = useState('');
  // v2.7.10 two-step verification: shown after the server answers `otpRequired`.
  const [otpRequired, setOtpRequired] = useState(false);
  const [otp, setOtp] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const checkAuth = useCallback(async () => {
    setChecking(true);
    try {
      const res = await api.getAuthMe();
      if (typeof res.authRequired !== 'boolean') throw new Error('无法确认登录状态');
      setError(null);
      setAuth(res);
    } catch (err) {
      setAuth(null);
      setError(errorText(err, '无法确认登录状态'));
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  const handleLogout = useCallback(async () => {
    try {
      await api.authLogout();
    } catch {
      // Ignore network errors during logout and refresh session state
    } finally {
      setPassword('');
      setConfirmPassword('');
      setError(null);
      await checkAuth();
    }
  }, [checkAuth]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedUser = username.trim();
    if (!trimmedUser) {
      setError('请输入用户名');
      return;
    }
    if (!password) {
      setError('请输入密码');
      return;
    }

    const isSetup = Boolean(auth?.needsSetup);
    if (isSetup) {
      if (password.length < 8) {
        setError('初始管理员密码至少需要 8 位字符');
        return;
      }
      if (confirmPassword !== password) {
        setError('两次输入的密码不一致');
        return;
      }
    }

    setSubmitting(true);
    try {
      const next = isSetup
        ? await api.authSetup({
            username: trimmedUser,
            displayName: displayName.trim() || trimmedUser,
            password,
            setupToken: setupToken.trim() || undefined,
          })
        : await api.authLogin({
            username: trimmedUser,
            password,
            ...(otpRequired && otp.trim() ? { otp: otp.trim() } : {}),
          });
      setAuth(next);
      setPassword('');
      setConfirmPassword('');
      setOtp('');
      setOtpRequired(false);
    } catch (err) {
      if (err instanceof ApiError && err.data?.otpRequired === true) {
        setOtpRequired(true);
        setError(otpRequired ? err.message : null);
        return;
      }
      setError(
        err instanceof Error
          ? err.message
          : isSetup
            ? '初始化工作台失败，请稍后重试'
            : '登录失败，请检查账号或密码'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (checking) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3">
          <PersimmonMark className="h-11 w-11" />
          <div className="flex items-center gap-2 text-xs font-medium text-stone-500">
            <Loader2 className="w-4 h-4 animate-spin text-brand" />
            <span>正在连接 柿柿 AI · 产品工作台...</span>
          </div>
        </div>
      </div>
    );
  }

  // Only mount workbench children AFTER auth is confirmed (or authRequired === false)
  if (!auth) return <ReadError message={error || '无法确认登录状态'} retry={checkAuth} />;
  if (!auth.authRequired || auth.user) {
    return (
      <>
        {children({
          user: auth?.user ?? null,
          authRequired: Boolean(auth?.authRequired),
          onLogout: handleLogout,
        })}
      </>
    );
  }

  const isSetup = auth.needsSetup;

  return (
    <div className="min-h-[100dvh] bg-white text-stone-900 lg:grid lg:grid-cols-[55fr_45fr]">
      {/* ===== Story panel: brand, slogan and the persimmon ===== */}
      <section
        aria-labelledby="auth-story-title"
        className="relative flex flex-col overflow-hidden bg-[#fcf2e8] px-6 pb-7 pt-6 sm:px-10 lg:min-h-[100dvh] lg:px-[clamp(36px,5vw,88px)] lg:pb-8 lg:pt-10"
        style={{
          backgroundImage:
            'radial-gradient(ellipse at 12% 92%, light-dark(#f9ddc8, #463020) 0, transparent 52%), radial-gradient(ellipse at 92% 8%, light-dark(#fffaf1, #342a24) 0, transparent 55%)',
        }}
      >
        <div className="relative z-10 flex items-center gap-3">
          <PersimmonMark className="h-10 w-10 shrink-0 lg:h-11 lg:w-11" />
          <div className="leading-tight">
            <div className="text-[21px] font-bold tracking-wide text-[#332a25] lg:text-[24px]">
              柿柿<span className="ml-1 text-[17px] text-brand lg:text-[19px]">AI</span>
            </div>
            <div className="text-[10px] font-medium tracking-[0.3em] text-[#8a6f5c]">产品工作台</div>
          </div>
        </div>

        <div className="relative z-10 mt-6 grid items-center gap-6 lg:my-auto lg:mt-0 lg:max-w-[620px] lg:py-10">
          <div className="pr-24 sm:pr-40 lg:pr-0">
            <div className="hidden items-center gap-2 text-[11px] font-semibold tracking-[0.16em] text-[#8f6f59] lg:flex">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-brand" />
              让想法，长成好产品
            </div>
            <h1
              id="auth-story-title"
              className="text-[28px] font-bold leading-[1.35] tracking-tight text-[#332a25] sm:text-[34px] lg:mt-5 lg:text-[clamp(38px,3.6vw,58px)] lg:leading-[1.28]"
            >
              好产品，<br className="hidden lg:block" />
              从每一件<span className="text-brand">小柿</span>开始。
            </h1>
            <p className="mt-3 text-[13px] leading-[1.85] text-[#7d6758] lg:mt-5 lg:text-[15px] lg:leading-[1.95]">
              把零散的想法变成清晰的需求，<br className="hidden lg:block" />
              与 AI 一起，让每个项目有序向前。
            </p>
          </div>

          {/* Desktop hero: persimmon + 1.9-style path card */}
          <div className="relative hidden lg:block">
            <PersimmonHero className="mx-auto h-auto w-[min(100%,440px)] max-h-[42vh] lg:mx-0" />
            <div className="absolute bottom-0 right-0 w-[min(78%,360px)] rotate-[-2deg] rounded-2xl border border-white bg-white/90 p-5 shadow-[0_15px_45px_rgba(167,90,33,0.10)] backdrop-blur-sm">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#4a3b31]">
                <span aria-hidden="true" className="grid h-7 w-7 place-items-center rounded-lg bg-[#fff0e3] text-brand">✦</span>
                让协作发生，让成果留下
                <span aria-hidden="true" className="ml-auto h-1.5 w-1.5 rounded-full bg-[#709374]" />
              </div>
              <ol className="mt-4 flex items-start justify-between gap-1">
                {WORKFLOW_STEPS.map((step, i) => (
                  <li key={step.num} className="flex items-start gap-1">
                    <div className="flex flex-col gap-0.5">
                      <span className="font-mono text-[10px] tracking-wider text-[#c97a45]">{step.num}</span>
                      <b className="text-[13px] font-semibold text-[#332a25]">{step.title}</b>
                      <small className="text-[11px] text-[#8f7f72]">{step.desc}</small>
                    </div>
                    {i < WORKFLOW_STEPS.length - 1 && (
                      <span aria-hidden="true" className="ml-2 mt-4 text-[#d4c2b2]">→</span>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </div>

        {/* Mobile / tablet hero: compact persimmon on the right */}
        <PersimmonHero className="pointer-events-none absolute -right-3 top-16 h-auto w-[120px] sm:top-12 sm:w-[170px] lg:hidden" />

        <div className="relative z-10 hidden items-center justify-between gap-4 text-[11px] tracking-wider text-[#8f7666] lg:flex">
          <span>想得清楚 · 做得有序 · 留得下来</span>
          <span className="font-mono">v{APP_VERSION}</span>
        </div>
      </section>

      {/* ===== Entry panel: login / first-run setup / 2FA ===== */}
      <section
        aria-labelledby="auth-form-title"
        className="relative flex flex-col items-center px-6 pb-20 pt-8 sm:px-10 lg:min-h-[100dvh] lg:justify-center lg:px-12 lg:py-16"
      >
        <div className="w-full max-w-[380px]">
          <h2 id="auth-form-title" className="mt-3 text-[26px] font-semibold leading-snug tracking-tight text-[#332a25] lg:text-[29px]">
            {isSetup ? '开启你的产品工作台' : otpRequired ? '两步验证' : '欢迎回来'}
          </h2>
          <p className="mt-2 text-[13px] leading-relaxed text-stone-500">
            {isSetup
              ? '首次启用访问保护，请创建管理员账号以接管项目空间与评审权限。'
              : otpRequired
                ? '请输入身份验证器 App 中的 6 位验证码，完成登录。'
                : '登录柿柿 AI，继续把好想法变成现实。'}
          </p>

          <form onSubmit={handleSubmit} noValidate className="mt-8 space-y-5">
            {isSetup && auth?.authRequired && (
              <div>
                <label htmlFor="auth-setup-token" className={LABEL_CLASS}>初始化凭据</label>
                <input
                  id="auth-setup-token"
                  type="password"
                  autoComplete="off"
                  value={setupToken}
                  onChange={(e) => setSetupToken(e.target.value)}
                  placeholder="部署时设置的 SURIA_V2_SETUP_TOKEN"
                  className={INPUT_CLASS}
                />
                <p className="mt-1.5 text-[11px] text-stone-500">
                  只在第一次创建管理员时需要。请向部署这台服务器的人索取；用过一次后即失效。
                </p>
              </div>
            )}
            <div>
              <label htmlFor="auth-username" className={LABEL_CLASS}>用户名</label>
              <input
                id="auth-username"
                type="text"
                autoFocus
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={isSetup ? '例如：owner 或 admin' : '请输入用户名'}
                className={INPUT_CLASS}
              />
            </div>

            {isSetup && (
              <div>
                <label htmlFor="auth-display-name" className={LABEL_CLASS}>显示名称（可选）</label>
                <input
                  id="auth-display-name"
                  type="text"
                  autoComplete="name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="例如：产品负责人"
                  className={INPUT_CLASS}
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-password" className={LABEL_CLASS}>密码</label>
              <div className="relative">
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={isSetup ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={isSetup ? '至少 8 位，避免常见密码' : '请输入密码'}
                  className={`${INPUT_CLASS} pr-12`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  aria-pressed={showPassword}
                  className="absolute right-1.5 top-[calc(50%+4px)] grid h-9 w-9 -translate-y-1/2 place-items-center rounded-md text-stone-400 hover:text-stone-600 focus-visible:outline-2 focus-visible:outline-brand"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {isSetup && (
              <div>
                <label htmlFor="auth-confirm" className={LABEL_CLASS}>确认密码</label>
                <input
                  id="auth-confirm"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="再次输入密码"
                  className={INPUT_CLASS}
                />
              </div>
            )}

            {!isSetup && otpRequired && (
              <div>
                <label htmlFor="auth-otp" className={LABEL_CLASS}>两步验证码</label>
                <input
                  id="auth-otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  maxLength={6}
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                  placeholder="身份验证器 App 中的 6 位数字"
                  className={`${INPUT_CLASS} tracking-[0.3em] placeholder:tracking-normal`}
                />
              </div>
            )}

            <div role="alert" aria-live="polite">
              {error && (
                <p className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] leading-relaxed text-rose-700">
                  {error}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-3 rounded-lg bg-brand-ink px-4 text-sm font-semibold text-white shadow-[0_7px_14px_rgba(217,93,57,0.22)] transition hover:bg-brand-deep focus-visible:outline-[3px] focus-visible:outline-offset-[3px] focus-visible:outline-[#f6bd94] active:scale-[0.99] disabled:opacity-60 motion-reduce:transition-none motion-reduce:active:scale-100"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : isSetup ? (
                <ShieldCheck className="h-4 w-4" />
              ) : null}
              <span>{isSetup ? '初始化工作台' : '进入工作台'}</span>
              {!submitting && <ArrowRight className="h-4 w-4" />}
            </button>
          </form>

          <p className="mt-6 text-center text-xs leading-relaxed text-stone-500">
            <span aria-hidden="true" className="mr-1 text-[#c4a58c]">◇</span>
            外部评审访客请通过项目专属「客户分享链接」访问，无需工作台账号
          </p>
        </div>

        <footer className="absolute inset-x-0 bottom-6 text-center text-[11px] tracking-wide text-stone-400">
          柿柿 AI 产品工作台 · 让好想法，柿柿有回应。
          <span className="ml-1.5 font-mono lg:hidden">v{APP_VERSION}</span>
        </footer>
      </section>
    </div>
  );
}
