import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { prefersReducedMotion } from '../../motion';
import { errorText } from '../../lib/error-text';

/**
 * v2.13 one feedback layer for the whole app (workbench + review site):
 *   toast(message, { tone, action })  – non-blocking notice; `action` carries Undo where an action can be taken back
 *   confirmAction({ … })              – in-app replacement for window.confirm (never blocks the page thread,
 *                                       destructive choices default focus to "取消" so Enter can't lose data)
 * Mount <FeedbackHost /> once at the root.
 */

export type ToastTone = 'success' | 'error' | 'info';

export interface ToastOptions {
  tone?: ToastTone;
  /** Inline action, typically 撤销. The toast closes after it runs. */
  action?: { label: string; onClick: () => void | Promise<void> };
  /** ms; defaults to 3200, 6000 when an action is offered so there is time to reach it. */
  duration?: number;
}

interface ToastItem extends Required<Pick<ToastOptions, 'tone' | 'duration'>> {
  id: number;
  message: string;
  action?: ToastOptions['action'];
  leaving: boolean;
}

export interface ConfirmOptions {
  title: string;
  body?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Destructive: red confirm button and default focus on cancel. */
  danger?: boolean;
}

interface ConfirmItem extends ConfirmOptions {
  id: number;
  resolve: (ok: boolean) => void;
  input?: { type: 'text' | 'password'; placeholder?: string; minLength?: number; value: string };
}

export interface PromptOptions extends ConfirmOptions {
  inputType?: 'text' | 'password';
  placeholder?: string;
  minLength?: number;
  /** Pre-filled value (selected on open so typing replaces it). */
  defaultValue?: string;
}

interface State {
  toasts: ToastItem[];
  confirm: ConfirmItem | null;
}

let state: State = { toasts: [], confirm: null };
const listeners = new Set<() => void>();
let seq = 0;
const MAX_TOASTS = 3;

function emit(next: State) {
  state = next;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

function removeToast(id: number) {
  emit({ ...state, toasts: state.toasts.filter(item => item.id !== id) });
}

function dismissToast(id: number) {
  if (!state.toasts.some(item => item.id === id && !item.leaving)) return;
  if (prefersReducedMotion()) removeToast(id);
  else emit({ ...state, toasts: state.toasts.map(item => item.id === id ? { ...item, leaving: true } : item) });
}

export function toast(message: string, opts: ToastOptions = {}): number {
  const id = ++seq;
  const item: ToastItem = {
    id,
    message,
    tone: opts.tone ?? 'info',
    action: opts.action,
    duration: opts.duration ?? (opts.action ? 6000 : 3200),
    leaving: false,
  };
  // Same message again: replace instead of stacking duplicates.
  const kept = state.toasts.filter(x => item.action || x.action || x.message !== message || x.leaving);
  const visible = kept.slice(0, MAX_TOASTS);
  emit({ ...state, toasts: [...kept, item] });
  if (visible.length === MAX_TOASTS && !visible.some(x => x.leaving)) {
    const replaceable = visible.find(x => !x.action);
    if (replaceable) dismissToast(replaceable.id);
  }
  return id;
}

export function confirmAction(opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    // A newer question supersedes an unanswered one.
    state.confirm?.resolve(false);
    emit({ ...state, confirm: { ...opts, id: ++seq, resolve } });
  });
}

const DANGER_VERBS = ['彻底删除', '永久删除', '删除', '移除', '清空', '吊销', '解绑', '回滚', '重置', '恢复为', '恢复默认'];

/**
 * Drop-in for window.confirm(message): the first line / question becomes the title, the rest the body,
 * and destructive wording turns the dialog red with a matching verb on the button.
 */
export function confirmMessage(message: string, opts: Partial<ConfirmOptions> = {}): Promise<boolean> {
  let title = message.trim();
  let body = '';
  const nl = title.indexOf('\n');
  if (nl > 0) {
    body = title.slice(nl + 1).trim();
    title = title.slice(0, nl).trim();
  } else {
    const q = title.search(/[？?]/);
    if (q > 0 && q < title.length - 1) {
      body = title.slice(q + 1).trim();
      title = title.slice(0, q + 1);
    }
  }
  const verb = DANGER_VERBS.find((v) => title.includes(v));
  const danger = opts.danger ?? (Boolean(verb) || /不可恢复|无法恢复/.test(message));
  const confirmLabel = opts.confirmLabel ?? (verb ? verb.replace(/^恢复为$/, '恢复默认') : '确定');
  return confirmAction({ title, body: body || undefined, danger, confirmLabel, ...opts });
}

/** In-app replacement for window.prompt: resolves the typed value, or null when cancelled. */
export function promptAction(opts: PromptOptions): Promise<string | null> {
  return new Promise((resolve) => {
    state.confirm?.resolve(false);
    const item: ConfirmItem = {
      ...opts,
      id: ++seq,
      input: { type: opts.inputType ?? 'text', placeholder: opts.placeholder, minLength: opts.minLength, value: opts.defaultValue ?? '' },
      resolve: (ok) => resolve(ok ? (item.input?.value ?? '') : null),
    };
    emit({ ...state, confirm: item });
  });
}

function answer(ok: boolean) {
  const c = state.confirm;
  if (!c) return;
  emit({ ...state, confirm: null });
  c.resolve(ok);
}

const TONE: Record<ToastTone, { cls: string; Icon: typeof Info }> = {
  success: { cls: 'bg-stone-900 text-white', Icon: CheckCircle2 },
  error: { cls: 'bg-rose-700 text-white', Icon: XCircle },
  info: { cls: 'bg-stone-900 text-white', Icon: Info },
};

function ToastView({ item }: { item: ToastItem }) {
  const { cls, Icon } = TONE[item.tone];
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const locked = useRef(false);
  useEffect(() => {
    if (hovered || focused || running || item.leaving || error) return;
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(() => dismissToast(item.id), item.duration);
    };
    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [hovered, focused, running, item, error]);
  return (
    <div
      role={error || item.tone === 'error' ? 'alert' : 'status'}
      inert={item.leaving}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}
      onAnimationEnd={event => { if (item.leaving && event.target === event.currentTarget) removeToast(item.id); }}
      className={`pointer-events-auto flex max-w-[min(420px,calc(100vw-32px))] items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-[13px] font-medium shadow-lg ring-1 ring-black/5 ${cls} ${item.leaving ? 'ui-toast-out' : 'ui-rise'}`}
    >
      <Icon className={`h-4 w-4 shrink-0 ${item.tone === 'success' ? 'text-emerald-400 ui-check' : 'opacity-80'}`} />
      <span className="min-w-0 flex-1 leading-snug">{error || item.message}</span>
      {item.action && (
        <button
          type="button"
          className="ui-press -my-1 shrink-0 rounded-lg px-2 py-1 text-[13px] font-semibold text-amber-300 hover:bg-white/10"
          disabled={running}
          aria-busy={running}
          onClick={async () => {
            if (locked.current) return;
            locked.current = true;
            setRunning(true);
            try {
              await item.action?.onClick();
              dismissToast(item.id);
            } catch (cause) {
              setError(errorText(cause, '操作失败，请重试'));
            } finally {
              locked.current = false;
              setRunning(false);
            }
          }}
        >
          {running ? '处理中…' : error ? '重试' : item.action.label}
        </button>
      )}
      <button
        type="button"
        aria-label="关闭提示"
        className="ui-press -my-1 -mr-1 shrink-0 rounded-md p-1 opacity-60 hover:opacity-100"
        onClick={() => dismissToast(item.id)}
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function ConfirmView({ item }: { item: ConfirmItem }) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(item.input?.value ?? '');
  const tooShort = Boolean(item.input?.minLength && value.length < item.input.minLength);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    if (item.input) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
    else (item.danger ? cancelRef : okRef).current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        answer(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      prev?.focus?.();
    };
  }, [item]);
  return (
    <div className="ui-overlay fixed inset-0 z-[2000] flex items-center justify-center p-4" role="alertdialog" aria-modal="true" aria-labelledby={`confirm-${item.id}`}>
      <div className="absolute inset-0 bg-stone-900/40" onClick={() => answer(false)} />
      <div className={`relative w-full ${(item.body?.length ?? 0) > 160 ? 'max-w-lg' : 'max-w-sm'} rounded-2xl border border-line bg-white p-5 shadow-2xl`}>
        <div className="flex gap-3">
          {item.danger && (
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-600">
              <AlertTriangle className="h-4.5 w-4.5" />
            </div>
          )}
          <div className="min-w-0">
            <h2 id={`confirm-${item.id}`} className="text-[15px] font-semibold text-stone-900">
              {item.title}
            </h2>
            {item.body && (
              <p className="mt-1.5 max-h-[50vh] overflow-y-auto whitespace-pre-line text-[13px] leading-relaxed text-stone-600">
                {item.body}
              </p>
            )}
          </div>
        </div>
        {item.input && (
          <form
            className="mt-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (tooShort) return;
              if (item.input) item.input.value = value;
              answer(true);
            }}
          >
            <input
              ref={inputRef}
              type={item.input.type}
              value={value}
              autoComplete={item.input.type === 'password' ? 'new-password' : 'off'}
              placeholder={item.input.placeholder}
              onChange={(e) => setValue(e.target.value)}
              className="w-full rounded-xl border border-line px-3 py-2 text-[13px] focus:border-brand focus:outline-none"
            />
            {item.input.minLength ? (
              <p className={`mt-1.5 text-[12px] ${tooShort && value ? 'text-rose-600' : 'text-stone-400'}`}>
                至少 {item.input.minLength} 位{value ? `（已输入 ${value.length} 位）` : ''}
              </p>
            ) : null}
          </form>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={() => answer(false)}
            className="ui-press h-9 rounded-xl border border-line bg-white px-4 text-[13px] font-semibold text-stone-700 hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
          >
            {item.cancelLabel ?? '取消'}
          </button>
          <button
            ref={okRef}
            type="button"
            disabled={tooShort}
            onClick={() => {
              if (item.input) item.input.value = value;
              answer(true);
            }}
            className={`ui-press h-9 rounded-xl px-4 text-[13px] font-semibold text-white focus-visible:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50 ${
              item.danger ? 'bg-rose-600 hover:bg-rose-700 focus-visible:ring-rose-300' : 'bg-brand-ink hover:bg-brand-deep focus-visible:ring-brand/40'
            }`}
          >
            {item.confirmLabel ?? '确定'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function FeedbackHost() {
  const s = useSyncExternalStore(subscribe, () => state);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  return (
    <>
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-20 z-[2100] flex flex-col items-center gap-2 px-4 md:inset-x-auto md:right-6 md:bottom-6 md:items-end"
      >
        {s.toasts.slice(0, MAX_TOASTS).map((t) => (
          <ToastView key={t.id} item={t} />
        ))}
      </div>
      {s.confirm && <ConfirmView key={s.confirm.id} item={s.confirm} />}
    </>
  );
}
