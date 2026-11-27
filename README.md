# Persim PM (`persim-pm`)

> **Grow ideas into real products. / 让想法，长成好产品。**

Persim PM is an open-source, **AI-native full-lifecycle product management & high-fidelity interactive prototyping workbench**. It connects discovery & chartering, requirements & interactive HTML prototypes, multi-endpoint design consistency, MCP-powered AI collaboration, immutable review snapshots, and release training manuals in one self-hosted workspace.

柿柿（Persim PM）是一款开源的 **AI 原生产品全生命周期工作台**：从立项规划、需求与高保真可交互原型、多端样式一致性、Product/Dev MCP 协同、不可变评审快照到图文发版培训手册，一站式闭环交付。

---

## Core Highlights · 核心特性

- **Requirement Isolation & Copy-on-Update**：每个页面强绑定所属需求，改版自动复制演化并保留完整血缘与历史版本对比。
- **Page Graph & Menu Tree**：以真实业务目录树（`menu_path`）与页面关系网串联全项目，自动体检孤岛页、死胡同与断链。
- **Multi-Endpoint Consistency**：支持桌面后台 / App / 小程序 / H5 / 平板多端管理，配合 Style Kit、UI Library 与 Auto-Lint 保证同端原型稳定不割裂。
- **Dual-Domain Isolated Review Site**：工作台与正式评审站彻底隔离，支持不可变发布快照、4D 画布批注、角色权限控制与带水印访客外链。
- **Product & Dev MCP Native**：内置设备短码配对（零明文 Token），无缝接入 Claude Code、Codex、Cursor 等 AI Agent。
- **Zero-Dependency Self-Hosting**：基于 Node.js (Fastify) + 内置 SQLite (WAL) + React + Tailwind CSS，开箱即用。

---

## Quick Start · 快速启动

### Prerequisites
- Node.js `>= 24.0.0` (recommended via `.nvmrc`)

### Local Development
```bash
# 1. Install dependencies
npm install

# 2. Copy environment template (optional for local dev)
cp .env.example .env

# 3. Start backend API (port 4200)
npm run dev:server

# 4. Start frontend workbench (port 5173) in another terminal
npm run dev:web
```

### Build & Test
```bash
# Typecheck all workspaces
npm run typecheck

# Run server unit & integration tests
npm test

# Run E2E tests (Playwright)
npm run test:e2e
```

---

## Architecture · 项目结构

```text
persim-pm/
├── packages/shared/   # Shared domain types, API contracts, statuses, prototype sandbox runtime
├── apps/server/       # Fastify API, SQLite WAL persistence, MCP server, review snapshots & exports
├── apps/web/          # React 19 + Tailwind CSS v4 workbench & isolated review site
├── e2e/               # Playwright E2E, auth & visual regression test suites
├── docs/              # Admin & review-site manuals, UI library format specification
└── tools/             # MCP stdio connector & web release verification tools
```

---

## Roadmap (`v1.0.x`)

- **`v1.0.0`**：Async non-blocking snapshot publishing (`worker_threads`) + clean open-source foundation
- **`v1.0.1`**：Explicit release-log visibility contracts + 9-item lifecycle navigation + Endpoints Hub & Apple-grade interruptible motion
- **`v1.0.2`**：Endpoint AppShell contract & golden reference pages + unified Skills ecosystem + zero-headless AI illustrated release manuals
- **`v1.0.3`**：Project charter (BRD/MRD & KPIs) + backlog triage + version retrospective flywheel

---

## License

Released under the [MIT License](./LICENSE).
