import { useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { ArrowRight, Eye, EyeOff, Globe2, Link2, Loader2, Lock, User } from 'lucide-react';
import { buildSiteFaviconSvg } from '@persim/shared';
import { svgToDataUrl } from '../lib/favicon';
import { resolveBrandColor } from './types';
import type { SiteContextReview } from '../lib/api-types';

interface ReviewLoginViewProps {
  project: SiteContextReview['project'];
  onRefreshContext: () => Promise<string | undefined | void>;
  /** Provided when navigating here from a customer/guest share link so visitors can return to previewing. */
  onContinuePreview?: () => void;
}

// ---------------------------------------------------------------------------
// v2.7.14: the formal review site login is built from the project's own identity
// (logo or generated badge, name, company, brand colour, summary). Workbench branding
// is limited to the footer. Colours are derived from brandColor so any hex stays legible.
// ---------------------------------------------------------------------------

import { reviewLoginPalette } from '../lib/brand';
import { requestJson } from '../lib/api/client';
import { ApiError } from '../lib/api-types';
export { reviewLoginPalette } from '../lib/brand';

export function ReviewLoginView({ project, onRefreshContext, onContinuePreview }: ReviewLoginViewProps) {
  const brandColor = resolveBrandColor(project.brandColor);
  const palette = useMemo(() => reviewLoginPalette(brandColor), [brandColor]);
  const monogram = ([...(project.name.trim() || 'P')][0] ?? 'P').toUpperCase();
  const logoSrc = useMemo(
    () =>
      project.brandLogoUrl ||
      svgToDataUrl(buildSiteFaviconSvg('formal-review', { brandColor, monogram })),
    [project.brandLogoUrl, brandColor, monogram]
  );
  const companyText = (project.company ?? '').trim();
  const summaryText =
    (project.description ?? '').trim() ||
    '覆盖多端交互原型、版本需求范围与完整产品方案的在线评审站。请使用项目授权账号登录查阅。';
  const domainText = (project.publicDomain ?? '').trim();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const usernameInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const [invalid, setInvalid] = useState<'username' | 'password' | null>(null);
  function clearError() {
    setError(null);
    setInvalid(null);
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    clearError();

    const trimmedUser = username.trim();
    if (!trimmedUser) {
      setInvalid('username');
      usernameInput.current?.focus();
      setError('请输入账号');
      return;
    }
    if (!password) {
      setInvalid('password');
      passwordInput.current?.focus();
      setError('请输入密码');
      return;
    }

    setSubmitting(true);
    try {
      await requestJson(`/api/projects/${encodeURIComponent(project.id)}/review-login`, {
        method: 'POST',
        body: JSON.stringify({ username: trimmedUser, password }),
      });
      setPassword('');
      await onRefreshContext();
    } catch (err) {
      if (!(err instanceof ApiError)) {
        setError('网络连接异常，请稍后重试');
        return;
      }
      if (err.status === 401) {
        setInvalid('password');
        passwordInput.current?.focus();
      }
      const serverExplained = typeof err.data?.error === 'string' || typeof err.data?.message === 'string';
      setError(serverExplained ? err.message : err.status === 401 ? '账号或密码错误，请核对后重试' : '暂时无法登录，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  const vars = {
    '--rl-brand': palette.brand,
    '--rl-ink': palette.label,
    '--rl-ring': palette.ring,
    '--rl-line': palette.line,
  } as CSSProperties;

  const inputClass =
    'w-full min-h-[48px] rounded-lg border border-slate-200 bg-white py-2.5 pl-10 pr-3.5 text-base text-slate-900 outline-none transition-[border-color,box-shadow] placeholder:text-slate-400 focus:border-[var(--rl-brand)] focus:ring-[3px] focus:ring-[var(--rl-ring)] motion-reduce:transition-none';

  return (
    <div className="flex min-h-[100dvh] w-full flex-col bg-white lg:flex-row" style={vars}>
      {/* ===== Project identity panel ===== */}
      <section
        aria-labelledby="review-login-project"
        className="relative isolate flex flex-col overflow-hidden px-6 pb-8 pt-6 sm:px-10 lg:min-h-[100dvh] lg:w-[56%] lg:px-[clamp(40px,5.5vw,96px)] lg:py-12"
        style={{ backgroundColor: palette.wash }}
      >
        {/* brand accent bar + soft rings echoing the logo */}
        <div aria-hidden="true" className="absolute inset-x-0 top-0 h-1" style={{ backgroundColor: palette.brand }} />
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute -z-10 hidden lg:block lg:-bottom-32 lg:-right-32 lg:h-[720px] lg:w-[720px]"
          viewBox="0 0 200 200"
        >
          <circle cx="100" cy="100" r="98" fill={palette.tint} />
          <circle cx="100" cy="100" r="72" fill="none" stroke={palette.line} strokeWidth="0.6" />
          <circle cx="100" cy="100" r="46" fill="none" stroke={palette.line} strokeWidth="0.6" strokeDasharray="2 3" />
        </svg>
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 h-full w-full opacity-60">
          <defs>
            <pattern id="review-login-dots" width="22" height="22" patternUnits="userSpaceOnUse">
              <circle cx="1.5" cy="1.5" r="1.1" fill={palette.line} />
            </pattern>
          </defs>
          <rect width="100%" height="42%" fill="url(#review-login-dots)" />
        </svg>

        <div className="flex items-center justify-between gap-3">
          <span
            className="inline-flex items-center gap-1.5 rounded-full border bg-white/80 px-3 py-1 text-xs font-semibold"
            style={{ borderColor: palette.line, color: palette.label }}
          >
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: palette.brand }} />
            评审站
          </span>
          {domainText && (
            <span className="hidden min-w-0 items-center gap-1.5 truncate font-mono text-xs text-slate-500 sm:inline-flex">
              <Globe2 className="h-3.5 w-3.5 shrink-0" />
              {domainText}
            </span>
          )}
        </div>

        <div className="mt-6 flex flex-1 flex-col lg:mt-0 lg:justify-center">
          <div className="flex items-center gap-4 lg:block">
            <img
              src={logoSrc}
              alt={`${project.name} 标志`}
              className="h-16 w-16 shrink-0 rounded-2xl border border-white bg-white object-contain shadow-[0_10px_30px_-12px_rgba(15,23,42,0.35)] sm:h-20 sm:w-20 lg:h-28 lg:w-28 lg:rounded-[28px]"
            />
            <div className="min-w-0 lg:mt-8">
              {companyText && (
                <p className="truncate text-xs font-semibold tracking-wider sm:text-sm" style={{ color: palette.label }}>
                  {companyText}
                </p>
              )}
              <h1
                id="review-login-project"
                className="mt-1 text-[26px] font-bold leading-tight tracking-tight text-slate-900 [overflow-wrap:anywhere] sm:text-4xl lg:mt-3 lg:text-[clamp(40px,4.4vw,68px)] lg:leading-[1.12]"
              >
                {project.name}
              </h1>
            </div>
          </div>

          <div aria-hidden="true" className="mt-6 hidden h-0.5 w-10 lg:mt-8 lg:block" style={{ backgroundColor: palette.brand }} />
          <p className="mt-4 line-clamp-4 max-w-xl whitespace-pre-wrap text-sm leading-[1.85] text-slate-600 sm:text-[15px] lg:mt-6 lg:line-clamp-none lg:text-base">
            {summaryText}
          </p>
        </div>

        <p className="mt-8 hidden text-xs text-slate-500 lg:block">
          版本 · 需求 · 原型 · 规格，一站式走查与验收
        </p>
      </section>

      {/* ===== Member login ===== */}
      <section
        aria-labelledby="review-login-title"
        className="flex flex-1 flex-col items-center px-6 pb-8 pt-8 sm:px-12 lg:justify-center lg:px-16 lg:py-12"
      >
        <div className="w-full max-w-[380px] lg:my-auto">
          <span className="text-xs font-semibold tracking-wider" style={{ color: palette.label }}>
            成员入口
          </span>
          <h2 id="review-login-title" className="mt-2 text-[26px] font-bold tracking-tight text-slate-900 lg:text-3xl">
            登录评审站
          </h2>
          <p className="mt-2 text-[13px] leading-relaxed text-slate-500">
            使用项目授权账号登录，查看版本、需求与交互原型。
          </p>

          <form aria-busy={submitting} onSubmit={e => void handleSubmit(e)} noValidate className="mt-8 space-y-5">
            <div>
              <label htmlFor="portal-username" className="mb-2 block text-[13px] font-semibold text-slate-700">
                成员账号
              </label>
              <div className="relative">
                <User aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="portal-username"
                  ref={usernameInput} required aria-invalid={invalid === 'username'}
                  aria-describedby={invalid === 'username' ? 'portal-login-error' : undefined}
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  autoFocus
                  value={username}
                  onChange={e => { setUsername(e.target.value); clearError(); }}
                  placeholder="请输入账号"
                  className={inputClass}
                />
              </div>
            </div>

            <div>
              <label htmlFor="portal-password" className="mb-2 block text-[13px] font-semibold text-slate-700">
                登录密码
              </label>
              <div className="relative">
                <Lock aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="portal-password"
                  ref={passwordInput} required aria-invalid={invalid === 'password'}
                  aria-describedby={invalid === 'password' ? 'portal-login-error' : undefined}
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={e => { setPassword(e.target.value); clearError(); }}
                  placeholder="请输入密码"
                  className={`${inputClass} pr-12`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(v => !v)}
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  aria-pressed={showPassword}
                  className="absolute right-1.5 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-md text-slate-400 hover:text-slate-600 focus-visible:outline-2 focus-visible:outline-[var(--rl-brand)]"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div id="portal-login-error" role="alert">
              {error && (
                <p className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] font-medium text-rose-700">
                  {error}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold shadow-sm transition hover:brightness-95 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--rl-ring)] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none motion-reduce:active:scale-100"
              style={{ backgroundColor: palette.button, color: palette.onButton }}
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                  正在验证并进入…
                </>
              ) : (
                <>
                  登录进入评审站
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>

            {onContinuePreview && (
              <button
                type="button"
                disabled={submitting}
                onClick={onContinuePreview}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100"
              >
                <Eye className="h-4 w-4 text-slate-500" />
                <span>返回继续预览</span>
              </button>
            )}
          </form>

          <div className="mt-6 flex gap-2.5 rounded-lg border border-slate-100 bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-500">
            <Link2 aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: palette.label }} />
            <p>
              通过分享链接打开时，登录后自动定位到对应版本、需求或页面。收到「客户分享链接」的访客直接打开链接即可，无需账号。
            </p>
          </div>
        </div>

        <footer className="mt-10 text-center text-[11px] text-slate-400 lg:mt-6">
          由 柿柿 AI 产品工作台 提供项目预览服务
        </footer>
      </section>
    </div>
  );
}
