import type { PageFlowRule, PageNotificationRule, RequirementFlowView } from '@persim/shared';
import type { SavedPageSpec } from '../../components/PageSpecEditorDrawer';
import type { PendingPin, RelatedPageVersion, ReviewAnnotation, ReviewEndpoint, ReviewPage, ReviewPageLink, ReviewRequirement, ReviewRequirementPageRef, StatusContextMenuState } from '../types';

export interface PrototypeStageProps {
  projectId: string;
  page: ReviewPage;
  queryParams?: string;
  isInternalPreview: boolean;
  requirement: ReviewRequirement | null;
  endpoint: ReviewEndpoint | null;
  siblingPages: ReviewPage[];
  allPages?: ReviewPage[];
  requirementPageRefs?: ReviewRequirementPageRef[];
  pageLinks?: ReviewPageLink[];
  flowRules?: PageFlowRule[];
  requirementFlows?: RequirementFlowView[];
  preferredFlowId?: string;
  pageNotifications?: PageNotificationRule[];
  onPageNotificationsChanged?: (pageId: string, next: PageNotificationRule[]) => void;
  viewMode?: 'requirements' | 'pages' | 'version' | 'home';
  onOpenSpecialSpecs?: () => void;
  canEditSpec?: boolean;
  /** Whether this viewer may move, connect and add nodes on the flow board (workbench editors only). */
  canEditCanvas?: boolean;
  onSpecSaved?: (result: SavedPageSpec) => void;
  annotations: ReviewAnnotation[];
  allAnnotations?: ReviewAnnotation[];
  pinMode: boolean;
  canViewPrd: boolean;
  canDownloadPrd: boolean;
  canChangeStatus: boolean;
  readOnly?: boolean;
  canAnnotate?: boolean;
  hideStatus?: boolean;
  relatedPageVersions?: RelatedPageVersion[];
  onSelectPageVersion?: (pageId: string) => void;
  onTogglePinMode: (next: boolean) => void;
  onCapturePin: (pin: PendingPin) => void;
  onSelectPage: (pageId: string) => void;
  onSelectFlow?: (flow: RequirementFlowView, targetPageId?: string) => void;
  onOpenRequirementPrd: (requirementId: string) => void;
  onDownloadPrd: (requirement: ReviewRequirement) => void;
  onOpenAnnotations: () => void;
  onOpenStatusMenu: (menu: StatusContextMenuState) => void;
  onCopySuccess: (message: string) => void;
  /** Who is reviewing (used when recording a hero-variant preference). */
  reviewerName?: string;
  reviewerRole?: string;
}
