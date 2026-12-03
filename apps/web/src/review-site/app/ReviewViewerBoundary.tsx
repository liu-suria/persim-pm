import { useLayoutEffect, type ReactNode } from 'react';
import { mountReviewViewer } from '../review-session';
import { PrototypePrincipal } from '../../components/prototype-principal';
import type { SiteContextReview } from '../../lib/api-types';

export function ReviewViewerBoundary({ context, children }: { context: SiteContextReview; children: ReactNode }) {
  const { project, authenticated, authType, member, guest } = context;
  const viewer = context.viewer;
  useLayoutEffect(() => {
    if (viewer) return mountReviewViewer(project.id, viewer);
  }, [project.id, viewer]);
  const principal = authType === 'workbench' ? 'workbench:' + (member?.id ?? 'local')
    : authType === 'member' ? 'member:' + member?.id : 'guest:' + guest?.linkId;
  return (
    <PrototypePrincipal.Provider key={JSON.stringify([project.id, context.viewer, authenticated, authType, member, guest])} value={principal}>
      {children}
    </PrototypePrincipal.Provider>
  );
}
