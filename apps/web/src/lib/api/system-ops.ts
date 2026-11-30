import { normalizeAuditItem, normalizeIntegrationItem } from '../api-normalizers';
import type {
  AuditLogItem,
  AuthMeResponse,
  IntegrationItem,
  IntegrationTestResult,
  NotificationsResponse,
  ProvisionJob,
  SaveIntegrationInput,
  SiteContext,
  SystemDiagnostics,
  SystemSettings
} from '../api-types';
import type {
  AuditLogsListResponse,
  AuthMeApiResponse,
  AuthUserResponse,
  DbHealthResponse,
  DbMaintenanceResponse,
  DomainUnbindResponse,
  IntegrationResponse,
  IntegrationsListResponse,
  IntegrationTestResponse,
  NotificationsListResponse,
  NotificationsReadAllResponse,
  OkIdResponse,
  OkResponse,
  SystemDiagnosticsResponse,
  SystemProxyTestResponse,
  SystemSettingsResponse
} from '@persim/shared';
import { requestJson } from './client';

export interface DbBackupEntry {
  filename: string;
  sizeBytes: number;
  createdAt: string;
}

export interface DbHealthInfo {
  backupLabel: string;
  backupScope: string;
  ok: boolean;
  walMode: boolean;
  dbSizeBytes: number;
  walSizeBytes: number;
  shmSizeBytes: number;
  backupCount: number;
  backups: DbBackupEntry[];
}

export interface DbMaintenanceResult {
  backupLabel: string;
  backupScope: string;
  ok: boolean;
  dbSizeBytes: number;
  walSizeBytes: number;
  checkpointed: boolean;
  backupFile?: string;
  backupCount: number;
}

export const systemOpsApi = {
  // Optional Auth
  async getAuthMe(): Promise<AuthMeResponse> {
    const data = await requestJson<AuthMeApiResponse>('/api/auth/me');
    return { authRequired: data.authRequired, needsSetup: data.needsSetup, user: data.user };
  },

  async authSetup(input: {
    username: string;
    displayName?: string;
    password: string;
    setupToken?: string;
  }): Promise<AuthMeResponse> {
    const { setupToken, ...body } = input;
    const data = await requestJson<AuthUserResponse>('/api/auth/setup', {
      method: 'POST',
      headers: setupToken ? { 'X-Suria-Setup-Token': setupToken } : undefined,
      body: JSON.stringify(body),
    });
    return { authRequired: true, needsSetup: false, user: data.user };
  },

  async authLogin(input: { username: string; password: string; otp?: string }): Promise<AuthMeResponse> {
    const data = await requestJson<AuthUserResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return { authRequired: true, needsSetup: false, user: data.user };
  },

  async authLogout(): Promise<void> {
    await requestJson<OkResponse>('/api/auth/logout', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async changeAdminPassword(
    currentPassword: string,
    newPassword: string
  ): Promise<{ ok: boolean }> {
    return requestJson<OkResponse>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  },

  // Integrations & Audit Logs
  async listIntegrations(projectId?: string): Promise<IntegrationItem[]> {
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    const data = await requestJson<IntegrationsListResponse>(`/api/integrations${qs}`);
    return data.integrations.map(normalizeIntegrationItem);
  },

  async saveIntegration(input: SaveIntegrationInput): Promise<IntegrationItem> {
    const payload = {
      ...input,
      configJson: JSON.stringify(input.config ?? {}),
    };
    const data = await requestJson<IntegrationResponse>('/api/integrations', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return normalizeIntegrationItem(data.integration);
  },

  async deleteIntegration(id: string): Promise<{ ok: boolean }> {
    await requestJson<OkResponse>(`/api/integrations/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    return { ok: true };
  },

  async testIntegration(id: string): Promise<IntegrationTestResult> {
    return requestJson<IntegrationTestResponse>(
      `/api/integrations/${encodeURIComponent(id)}/test`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      }
    );
  },

  async searchAuditLogs(filters: {projectId?: string; entityType?: string; entityId?: string; cursor?: string}) {
    const query = new URLSearchParams(filters);
    const data = await requestJson<AuditLogsListResponse & {nextCursor?:string|null}>('/api/audit-logs?' + query);
    return {logs:data.logs.map(normalizeAuditItem), nextCursor:data.nextCursor ?? null};
  },

  async listAuditLogs(limit = 50): Promise<AuditLogItem[]> {
    const data = await requestJson<AuditLogsListResponse>(
      `/api/audit-logs?limit=${encodeURIComponent(String(limit))}`
    );
    return data.logs.map(normalizeAuditItem);
  },

  // Site Context, System Settings & Online Backup
  async getSiteContext(params?: {
    mode?: string | null;
    projectId?: string | null;
    guest?: string | null;
  }): Promise<SiteContext> {
    const qs = new URLSearchParams();
    if (params?.mode) qs.set('mode', params.mode);
    if (params?.projectId) qs.set('projectId', params.projectId);
    if (params?.guest) qs.set('guest', params.guest);
    const query = qs.toString();
    return requestJson<SiteContext>(`/api/site-context${query ? `?${query}` : ''}`);
  },

  async getSystemSettings(): Promise<SystemSettings> {
    return requestJson<SystemSettingsResponse>('/api/system/settings');
  },

  async updateSystemSettings(patch: Partial<SystemSettings>): Promise<SystemSettings> {
    return requestJson<SystemSettingsResponse>('/api/system/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  async testSystemProxy(proxyUrl?: string): Promise<SystemProxyTestResponse> {
    return requestJson<SystemProxyTestResponse>('/api/system/proxy-test', {
      method: 'POST',
      body: JSON.stringify(proxyUrl !== undefined ? { proxyUrl } : {}),
    });
  },

  getSystemBackupUrl(): string {
    return '/api/system/database-backup';
  },

  // In-App Notifications
  async listNotifications(params?: {
    unreadOnly?: boolean;
    limit?: number;
    projectId?: string;
  }): Promise<NotificationsResponse> {
    const qs = new URLSearchParams();
    if (params?.unreadOnly) qs.set('unreadOnly', '1');
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.projectId) qs.set('projectId', params.projectId);
    const query = qs.toString();
    const data = await requestJson<NotificationsListResponse>(
      `/api/notifications${query ? `?${query}` : ''}`
    );
    return { items: data.items, unreadCount: data.unreadCount };
  },

  async markNotificationRead(id: string): Promise<{ ok: boolean; id: string }> {
    return requestJson<OkIdResponse>(`/api/notifications/${encodeURIComponent(id)}/read`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async markAllNotificationsRead(): Promise<{ ok: boolean }> {
    const data = await requestJson<NotificationsReadAllResponse>('/api/notifications/read-all', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    return { ok: data.ok };
  },

  // Domain Provisioning
  async provisionProjectDomain(projectId: string, domain: string): Promise<ProvisionJob> {
    return requestJson<ProvisionJob>(
      `/api/projects/${encodeURIComponent(projectId)}/domain/provision`,
      {
        method: 'POST',
        body: JSON.stringify({ domain }),
      }
    );
  },

  async getDomainProvisionJob(projectId: string, jobId: string): Promise<ProvisionJob> {
    return requestJson<ProvisionJob>(
      `/api/projects/${encodeURIComponent(projectId)}/domain/provision/${encodeURIComponent(jobId)}`
    );
  },

  async unbindProjectDomain(projectId: string): Promise<{ ok: boolean }> {
    const data = await requestJson<DomainUnbindResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/domain`,
      { method: 'DELETE' }
    );
    return { ok: data.ok };
  },

  // SQLite Health & Rolling Snapshot Maintenance (v2.7.1)
  async getDbHealth(): Promise<DbHealthInfo> {
    return requestJson<DbHealthResponse>('/api/system/db-health');
  },

  async runDbMaintenance(createBackup = false): Promise<DbMaintenanceResult> {
    return requestJson<DbMaintenanceResponse>('/api/system/db-maintenance', {
      method: 'POST',
      body: JSON.stringify({ createBackup }),
    });
  },

  async getOffsiteBackup() {
    return requestJson<{
      encryptionEnabled: boolean;
      config: {
        enabled: boolean;
        provider: 's3' | 'webdav';
        endpoint: string;
        region: string;
        bucket: string;
        prefix: string;
        accessKeyId: string;
        secretAccessKey: string;
        webdavUrl: string;
        username: string;
        password: string;
        intervalHours: number;
      };
      status: {
        lastRunAt: string | null;
        lastStatus: 'ok' | 'error' | null;
        lastFilename: string | null;
        lastError: string | null;
      };
    }>('/api/system/offsite-backup');
  },

  async saveOffsiteBackup(patch: Record<string, unknown>) {
    return requestJson<{ ok: boolean; encryptionEnabled: boolean; config: Record<string, unknown>; status: Record<string, unknown> }>(
      '/api/system/offsite-backup',
      { method: 'PUT', body: JSON.stringify(patch) }
    );
  },

  async testOffsiteBackup() {
    return requestJson<{ ok: boolean; statusCode: number | null; latencyMs: number; message: string }>(
      '/api/system/offsite-backup/test',
      { method: 'POST', body: JSON.stringify({}) }
    );
  },

  async runOffsiteBackup() {
    return requestJson<{ ok: boolean; filename: string; sizeBytes: number; latencyMs: number }>(
      '/api/system/offsite-backup/run',
      { method: 'POST', body: JSON.stringify({}) }
    );
  },

  async restoreDatabase(input: { backupFilename?: string; sqliteBase64?: string }) {
    return requestJson<{ ok: boolean; restoredTables: number; safetyBackupFile: string | null; message: string }>(
      '/api/system/database-restore',
      { method: 'POST', body: JSON.stringify(input) }
    );
  },

  async getAiUsage() {
    return requestJson<{
      summary: { totalCalls: number; okCalls: number; fallbackCalls: number; errorCalls: number; totalTokens: number; avgLatencyMs: number };
      byModel: Array<{ model: string; calls: number; errors: number; fallbacks: number; totalTokens: number; avgLatencyMs: number }>;
      recent: Array<{ id: string; model: string; action: string; status: string; totalTokens: number; latencyMs: number; errorMessage: string; createdAt: string }>;
    }>('/api/system/ai-usage');
  },

  async getSystemStorage() {
    return requestJson<{
      disk: { totalBytes: number; freeBytes: number; freePct: number; lowSpaceAlert: boolean };
      databaseBytes: number;
      backups: { files: number; bytes: number };
      assets: { files: number; bytes: number };
      orphans: { count: number; bytes: number };
    }>('/api/system/storage');
  },

  async cleanupOrphanStorage() {
    return requestJson<{ ok: boolean; removedCount: number; freedBytes: number }>(
      '/api/system/storage/cleanup-orphans',
      { method: 'POST', body: JSON.stringify({}) }
    );
  },

  async getSystemLogs(params?: { level?: string; q?: string; limit?: number }) {
    const qs = new URLSearchParams();
    if (params?.level) qs.set('level', params.level);
    if (params?.q) qs.set('q', params.q);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{
      entries: Array<{ id: number; ts: string; level: 'info' | 'warn' | 'error'; reqId?: string; method?: string; route?: string; statusCode?: number; latencyMs?: number; message: string }>;
    }>(`/api/system/logs${suffix}`);
  },

  async listSystemSessions() {
    return requestJson<{
      sessions: Array<{
        id: string;
        userId: string;
        username: string;
        displayName: string;
        role: string;
        createdAt: string;
        expiresAt: string;
        isCurrent: boolean;
      }>;
    }>('/api/system/sessions');
  },

  async revokeSystemSession(sessionId: string) {
    return requestJson<{ ok: boolean; revokedCount: number }>(
      `/api/system/sessions/${encodeURIComponent(sessionId)}`,
      { method: 'DELETE' }
    );
  },

  async revokeAllSystemSessions(input?: { userId?: string; keepCurrent?: boolean }) {
    return requestJson<{ ok: boolean; revokedCount: number }>('/api/system/sessions/revoke-all', {
      method: 'POST',
      body: JSON.stringify(input ?? { keepCurrent: true }),
    });
  },

  getPortableProjectExportUrl(projectId: string) {
    return `/api/projects/${encodeURIComponent(projectId)}/export/portable`;
  },

  async importPortableProject(input: { bundle: unknown; newSlug?: string; newName?: string }) {
    return requestJson<{ ok: boolean; projectId: string; slug: string; name: string; counts: Record<string, number> }>(
      '/api/projects/import-portable',
      { method: 'POST', body: JSON.stringify(input) }
    );
  },

  async listWebhooks() {
    return requestJson<{
      eventTypes: string[];
      webhooks: Array<{
        id: string;
        name: string;
        url: string;
        hasSecret: boolean;
        events: string[];
        useProxy: boolean;
        enabled: boolean;
        lastStatus: number | null;
        lastError: string;
        lastTriggeredAt: string | null;
      }>;
    }>('/api/system/webhooks');
  },

  async saveWebhook(input: { id?: string; name: string; url: string; secret?: string; events?: string[]; useProxy?: boolean; enabled?: boolean }) {
    return requestJson<{ ok: boolean; id: string }>('/api/system/webhooks', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async deleteWebhook(id: string) {
    return requestJson<{ ok: boolean }>(`/api/system/webhooks/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  async testWebhook(id: string) {
    return requestJson<{ ok: boolean; statusCode: number | null; latencyMs: number; message: string }>(
      `/api/system/webhooks/${encodeURIComponent(id)}/test`,
      { method: 'POST', body: JSON.stringify({}) }
    );
  },

  async listWebhookDeliveries(limit = 20) {
    return requestJson<{
      deliveries: Array<{
        id: string;
        webhookName: string;
        event: string;
        status: 'pending' | 'delivered' | 'failed';
        canRetry: boolean;
        attempts: number;
        maxAttempts: number;
        lastStatusCode: number | null;
        lastError: string;
        createdAt: string;
      }>;
    }>(`/api/system/webhooks/deliveries?limit=${encodeURIComponent(String(limit))}`);
  },

  async retryWebhookDelivery(id: string) {
    return requestJson<{ delivery: { status: string } }>(
      `/api/system/webhooks/deliveries/${encodeURIComponent(id)}/retry`,
      { method: 'POST', body: '{}' }
    );
  },

  async listManualCleanup(params?: { status?: 'pending' | 'resolved' | 'all'; after?: number; limit?: number }) {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.after) qs.set('after', String(params.after));
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{
      items: Array<{
        id: number;
        kind: string;
        root: string;
        relativePath: string;
        sourceId: string;
        reason: string;
        recordedAt: string;
        disposition: 'cleaned' | 'retained' | null;
        resolvedAt: string | null;
        resolvedBy: string | null;
        note: string | null;
      }>;
      nextAfter: number | null;
    }>(`/api/system/manual-cleanup${suffix}`);
  },

  async resolveManualCleanup(id: number, input: { disposition: 'cleaned' | 'retained'; note: string }) {
    return requestJson<{ ok: boolean }>(`/api/system/manual-cleanup/${encodeURIComponent(String(id))}/resolve`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async setProjectArchived(projectId: string, archived: boolean) {
    return requestJson<{ id: string; status: 'active' | 'archived'; archived: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/archive-readonly`,
      { method: 'POST', body: JSON.stringify({ archived }) }
    );
  },

  async checkSystemUpdate(force = false) {
    return requestJson<{
      currentVersion: string;
      latestVersion: string | null;
      hasUpdate: boolean;
      releaseUrl: string | null;
      publishedAt: string | null;
      checkedAt: string;
      error?: string;
    }>(`/api/system/update-check${force ? '?force=1' : ''}`);
  },

  async getSystemDiagnostics(): Promise<SystemDiagnostics> {
    const raw = await requestJson<SystemDiagnosticsResponse>('/api/system/diagnostics');
    return {
      ok: raw.integrityOk,
      dbSizeBytes: raw.dbSizeBytes,
      journalMode: raw.walMode ? 'WAL' : 'DELETE',
      walMode: raw.walMode,
      integrityOk: raw.integrityOk,
      integrityMessage: raw.integrityMessage,
      counts: {
        projects: raw.counts.projects,
        requirements: raw.counts.requirements,
        pages: raw.counts.pages,
        milestones: raw.counts.milestones,
        workOrders: raw.counts.workOrders,
        prompts: raw.counts.prompts,
        knowledgeRules: raw.counts.rules,
        projectMembers: raw.counts.members,
      },
      boundDomains: raw.boundDomains.filter(d => Boolean(d.publicDomain)),
      doctor: raw.doctor,
      checkedAt: new Date().toISOString(),
    };
  },
};
