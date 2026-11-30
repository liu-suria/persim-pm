import type { ProjectSummary } from '@persim/shared';
import type { MilestoneItem } from '@persim/shared';
import type { PageItemWithMeta } from '../../lib/api';

export interface RequirementsWorkspacePageProps {
  project: ProjectSummary;
  onSelect?: (reqId: string, pageId?: string, section?: 'flows',flowId?:string) => void;
  initialFlowsTab?:boolean;
  initialFlowId?:string;
  initialRequirementId?: string;
  initialPageId?: string;
  onOpenIdeaWizard: () => void;
  onCreateWorkOrderForRequirement?: (reqId: string, pageId?: string) => void;
  /** v2.14.1: open 「发布、分享与交付」 to publish what was just finalized as the clients' formal version. */
  onOpenPublish?: () => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  onProjectStatsChanged: () => void;
}

export type WorkspaceTab = 'overview' | 'prd' | 'pages' | 'flows';
export type MilestoneWithContent = MilestoneItem & { content?: string };
export type PageWithOrder = PageItemWithMeta;

export const DEFAULT_PAGE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; margin: 0; background: #faf7f2; color: #1c1917; padding: 20px; }
    .card { background: #fff; border: 1px solid #e8dfd5; border-radius: 16px; padding: 20px; max-width: 480px; margin: 0 auto; box-shadow: 0 1px 3px rgba(28,25,23,.06); }
    .badge { display: inline-block; font-size: 12px; font-weight: 600; color: #c24b29; background: #fdf1ec; padding: 4px 10px; border-radius: 999px; }
    h1 { font-size: 18px; margin: 12px 0 6px; }
    p { font-size: 13px; color: #57534e; line-height: 1.6; margin: 0 0 16px; }
    button { width: 100%; border: none; border-radius: 10px; background: #d95d39; color: #fff; padding: 10px 16px; font-size: 14px; font-weight: 600; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">交互原型初稿</span>
    <h1>新页面原型</h1>
    <p>在下方 HTML 编辑器修改后点击「保存修改」即可实时预览，确认无误后点击「确认定稿」。</p>
    <button onclick="alert('原型交互正常')">主操作按钮</button>
  </div>
</body>
</html>`;
