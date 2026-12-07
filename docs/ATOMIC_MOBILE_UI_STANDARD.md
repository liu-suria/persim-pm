# Persim Atomic Prototype v2 — Mobile UI Design System & Gate Standard

> **适用范围**：小程序（`miniprogram`）、原生 APP（`mobile`）、移动端 H5（`h5`）全部原型页面。  
> **设计原则**：页面解耦、高复用、零旧壳废代码、零 `!important`、同一控件全站视觉一致、同端跳转零断链。

---

## 1. 外壳与画布解耦规则（Hard Gate）
1. **外层 `DeviceShell` 唯一拥有设备壳**：
   - 页面 HTML 内部**严禁**出现 iOS 状态栏、灵动岛、电池/信号图标、微信胶囊（`.capsule` / `.suria-wx-capsule` / `.mini-app-capsule` / `.mini-app-navbar::after`）或底部 Home Indicator。
   - 小程序端由 `DeviceShell` 统一叠加状态栏 + 右上角微信胶囊 + Home Indicator；APP 端仅叠加状态栏 + Home Indicator；H5 端保持纯净移动端画布。
2. **全幅响应式 100% 画布**：
   - 页面根容器必须 `width: 100%; max-width: 100%; min-height: 100dvh; margin: 0; border: 0; border-radius: 0; box-shadow: none;`。
   - **严禁**硬编码 `360px` / `393px` / `--mobile-preview-width` / `top: 102px`（旧状态栏占位）或 `padding: 0 28px` 桌面预览留白。
   - **严禁**任何旧清洗残留：`data-review-mobile`、`suria-viewport-root`、`page-toolbar-host`、`data-toolbar-area`、`.flow-nav`、`.flow-grid`、`!important`、`<script>` 业务脚本。

---

## 2. 统一设计变量（`--p-*` Tokens）
| Token | 国美红轨（`-v5/-v6/-v9/-v10` & H5） | 历史暖橙轨（`-v1/-v2`） | 用途 |
| :--- | :--- | :--- | :--- |
| `--p-brand` | `#c8161d` | `#f58212` | 主按钮、选中态、价格、关键操作链接 |
| `--p-brand-soft` | `#fef2f2` | `#fff4e6` | 浅色徽章背景、选中标签底色 |
| `--p-brand-border` | `#fecaca` | `#fed7aa` | 浅色徽章边框、提示条边框 |
| `--p-ink` / `--p-muted` | `#1f2430` / `#64748b` | `#1f2430` / `#64748b` | 正文主色 / 次级说明文字 |
| `--p-surface` / `--p-canvas` | `#ffffff` / `#f5f6f8` | `#ffffff` / `#f5f6f8` | 卡片白底 / 页面灰底 |
| `--p-radius-card` | `14px` | `14px` | 内容卡片统一圆角 |
| `--p-radius-btn` / `--p-radius-sm` | `10px` / `8px` | `10px` / `8px` | 主/次按钮圆角 / 行内小按钮与标签圆角 |

> **约束**：国美红轨（`-v5 / -v6 / -v9 / -v10`）页面中**禁止残留**旧版暖橙/土黄高亮色（如 `#f58212`、`#c95d08`、`#d97706`、`#fde68a`）。

---

## 3. 统一控件与语义角色规范（`data-p-role` + `.p-*`）
1. **顶部导航栏（`data-p-role="navbar"` / `.p-nav`）**：
   - 高度固定 `44px`，浅底默认 `#ffffff` + `1px solid #eef0f3` 底线；深红底导航栏标题必须为 `#ffffff`。
   - 标题（`data-p-role="nav-title"`）：全站固化 **`16px / font-weight: 600 / line-height: 1.25`**，采用 `position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%)` 与顶部灵动岛绝对同轴居中，`max-width: calc(100% - 176px)` 防与右侧微信胶囊碰撞。
   - 返回键（`data-p-role="nav-back"`）：绝对定位 `left: 12px`；所有**无底部 TabBar 的二级子页**必须具备返回键，一级主 Tab 页不放返回键。
   - **严禁**将搜索框塞入顶部导航栏标题位。
2. **可切换顶部 Tab（`data-p-role="tabs"` / `.p-tabs`）**：
   - 全站统一为**白底 `44px` 底线指示条样式**（未选中 `#64748b`，选中态 `var(--p-brand)` + 底部 `24px × 2.5px` 圆角指示条），禁止在不同页面混用实心色块胶囊 Tab。
3. **搜索框（`data-p-role="search"` / `.p-search-box`）**：
   - 独立置于导航栏下方，最小高度 **`40px`**，圆角 `10px`。
4. **按钮体系（全局统一）**：
   - 主按钮 / 底部 CTA（`.p-btn-primary`）：高度 **`46px`**，圆角 **`10px`**，字号 `15px / 600`；底部操作栏必须左右对称留白（`padding: 10px 16px 14px`），禁止贴边无留白。
   - 次级按钮（`.p-btn-secondary`）：白底 `#ffffff` + `1px solid #cbd5e1`，高度 `46px`，圆角 `10px`（双按钮如「取消 + 保存」严禁两个同时实心红）。
   - 行内小按钮（`data-p-role="btn-sm"` / `.p-btn-sm`）：高度 `30px`，圆角 **`8px`**，`1px solid var(--p-brand)` 描边。
5. **表单与状态徽章**：
   - 文本输入框 / 下拉框最小高度 **`38px–40px`**，圆角 `8px`，禁止出现原生浏览器灰框按钮。
   - 业务状态标签（`.p-badge`：可购买/已完成用绿底，未使用/待服务/当前不支持用浅红底，已取消/已过期用浅灰底）**严禁**使用 `.status` 与状态栏重名，防止清洗误删。
   - 禁止在真实业务页面中出现「原型」「演示」「测试文案」等占位词，品牌 Logo 必须使用真实 `brand-logo.png` 资产。
6. **底栏与 4-Tab 底部导航（`.p-tabbar`）**：
   - 小程序 4-Tab（首页 / 分类 / 消息 / 我的）统一 `56px` 高与线性 SVG 图标，严禁混用旧 Unicode 字符（`⌂/▦/◔/♙`），且当前页高亮 Tab 必须与页面归属严格一致。

---

## 4. 同端跳转与可维护性约束
- 所有 `data-nav="page:<CODE>"` 必须指向**在用（`deleted_at IS NULL`）且同端**的精确页码（如 `page:C-057-v5`、`page:M-019-v1`），禁止指向已软删页面、旧目录 slug 或缺版本号的裸 `base_code`。
- 每次提交/清洗必须通过自动门禁：`0` 控制台/页面报错、`0` 破图、`0` 横向溢出、`0` 丢失业务字段/状态标签、`0` 断裂 `data-nav`。
