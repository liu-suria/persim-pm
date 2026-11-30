import type { ProjectSummary } from '@persim/shared';

export function filterSwitcherProjects(projects: ProjectSummary[], query: string) {
  const term = query.trim().toLowerCase();
  if (!term) return projects;
  return projects.filter(p => [p.name, p.company, p.slug].some(value => value?.toLowerCase().includes(term)));
}
