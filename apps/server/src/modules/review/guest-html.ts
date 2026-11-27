/** HTML shell and passcode form for guest (share-link) review pages. */
import { escapeHtml } from '../../utils/crypto.js';

export interface GuestPageMeta {
  title: string;
  projectName?: string;
  linkLabel?: string;
  brandColor?: string;
  watermark?: string;
  badgeText?: string;
}

export function renderGuestHtmlPage(meta: GuestPageMeta, bodyHtml: string): string {
  const brandColor = /^#[0-9a-fA-F]{6}$/.test(meta.brandColor ?? '') ? meta.brandColor! : '#D95D39';
  const projectName = (meta.projectName ?? '').trim() || '项目预览站';
  const monogram = ([...projectName][0] || '评').toUpperCase();
  const badgeText = meta.badgeText ?? (meta.watermark ? meta.watermark : '受保护的项目预览 · 仅供受邀人员访问');

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(meta.title)} · ${escapeHtml(projectName)}</title>
  <style>
    :root { --brand: ${brandColor}; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      background: #FAF7F2;
      color: #2B2118;
      padding: 24px 16px;
      -webkit-font-smoothing: antialiased;
    }
    .wrap {
      width: 100%;
      max-width: 440px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .card {
      width: 100%;
      background: #FFFFFF;
      border: 1px solid #E8DFD5;
      border-radius: 20px;
      padding: 32px 28px 28px;
      box-shadow: 0 18px 40px -24px rgba(43, 33, 24, 0.18), 0 2px 6px rgba(43, 33, 24, 0.04);
    }
    .brand-row {
      display: flex;
      align-items: center;
      gap: 14px;
      margin-bottom: 22px;
      padding-bottom: 18px;
      border-bottom: 1px solid #F1EAE0;
    }
    .monogram {
      width: 46px;
      height: 46px;
      border-radius: 14px;
      background: var(--brand);
      color: #FFFFFF;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.02em;
      flex-shrink: 0;
      box-shadow: 0 8px 18px -8px var(--brand);
    }
    .brand-meta {
      min-width: 0;
    }
    .project-name {
      font-size: 16px;
      font-weight: 700;
      color: #2B2118;
      line-height: 1.35;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .link-label {
      margin-top: 2px;
      font-size: 13px;
      color: #7A6B5D;
      line-height: 1.4;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    h1 {
      margin: 0 0 8px;
      font-size: 21px;
      font-weight: 700;
      letter-spacing: -0.015em;
      color: #231A12;
    }
    p {
      margin: 0 0 20px;
      color: #6B5D50;
      font-size: 14px;
      line-height: 1.65;
    }
    label.field-label {
      display: block;
      font-size: 13px;
      font-weight: 600;
      color: #4A3E33;
      margin-bottom: 8px;
    }
    input {
      width: 100%;
      padding: 12px 14px;
      border: 1px solid #DFD4C7;
      border-radius: 12px;
      background: #FCFBF9;
      color: #231A12;
      font-size: 16px;
      line-height: 1.4;
      margin-bottom: 14px;
      transition: border-color 0.15s ease, box-shadow 0.15s ease, background-color 0.15s ease;
    }
    input:focus {
      outline: none;
      border-color: var(--brand);
      background: #FFFFFF;
      box-shadow: 0 0 0 3px rgba(217, 93, 57, 0.14);
    }
    button {
      width: 100%;
      min-height: 46px;
      padding: 12px 18px;
      border: 0;
      border-radius: 12px;
      background: var(--brand);
      color: #FFFFFF;
      font-size: 15px;
      font-weight: 600;
      letter-spacing: 0.01em;
      cursor: pointer;
      transition: opacity 0.15s ease, transform 0.1s ease;
    }
    button:hover { opacity: 0.93; }
    button:active { transform: translateY(1px); }
    button:disabled { opacity: 0.65; cursor: not-allowed; }
    .err {
      color: #C2410C;
      font-size: 13px;
      margin-bottom: 10px;
      min-height: 18px;
    }
    .privacy-badge {
      margin-top: 20px;
      padding: 10px 12px;
      border-radius: 12px;
      background: #FAF6F0;
      border: 1px dashed #E4D7C8;
      color: #7D6D5E;
      font-size: 12px;
      line-height: 1.5;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .privacy-dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: var(--brand);
      flex-shrink: 0;
    }
    .status-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      border-radius: 999px;
      background: #FEF2EC;
      color: #B44322;
      font-size: 12px;
      font-weight: 600;
      margin-bottom: 12px;
    }
    footer {
      text-align: center;
      font-size: 12px;
      color: #8E7F70;
      letter-spacing: 0.02em;
    }
  </style>
</head>
<body>
  <div class="wrap">
    <main class="card">
      <div class="brand-row">
        <div class="monogram" aria-hidden="true">${escapeHtml(monogram)}</div>
        <div class="brand-meta">
          <div class="project-name">${escapeHtml(projectName)}</div>
          ${meta.linkLabel ? `<div class="link-label">${escapeHtml(meta.linkLabel)}</div>` : '<div class="link-label">对外项目预览站</div>'}
        </div>
      </div>
      ${bodyHtml}
      <div class="privacy-badge">
        <span class="privacy-dot" aria-hidden="true"></span>
        <span>${escapeHtml(badgeText)}</span>
      </div>
    </main>
    <footer>${escapeHtml(projectName)} · 项目预览视图</footer>
  </div>
</body>
</html>`;
}

export function renderGuestPasscodeBody(encodedToken: string, projectId: string): string {
  return `<h1>请输入访问口令</h1>
        <p>当前项目预览受访问口令保护，验证通过后即可查看完整产品方案与交互原型。</p>
        <div class="err" id="err" role="alert"></div>
        <form id="verify-form">
          <label class="field-label" for="passcode">访问口令</label>
          <input type="password" id="passcode" name="passcode" placeholder="请输入访问口令" required autocomplete="off" autofocus />
          <button type="submit" id="submit-btn">验证并进入预览</button>
        </form>
        <script>
          document.getElementById('verify-form').addEventListener('submit', async function (e) {
            e.preventDefault();
            var btn = document.getElementById('submit-btn');
            var errEl = document.getElementById('err');
            var passcode = document.getElementById('passcode').value;
            errEl.textContent = '';
            btn.disabled = true;
            try {
              var res = await fetch('/guest/${encodedToken}/verify', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ passcode: passcode })
              });
              if (res.redirected) {
                window.location.href = res.url;
                return;
              }
              if (res.ok) {
                window.location.href = '/?mode=formal-review&guest=1&projectId=${encodeURIComponent(projectId)}';
                return;
              }
              var data = await res.json().catch(function () { return {}; });
              errEl.textContent = data.error || '访问口令错误，请重试';
            } finally {
              btn.disabled = false;
            }
          });
        </script>`;
}
