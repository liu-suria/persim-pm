import { OverviewTab } from './requirement-overview/OverviewTab';
import { PagesTab } from './requirement-overview/PagesTab';
import { PrdTab } from './requirement-overview/PrdTab';
import { RequirementHeader } from './requirement-overview/RequirementHeader';
import {
  useRequirementOverviewModel,
  type RequirementOverviewViewProps,
} from './requirement-overview/useRequirementOverviewModel';

// v2.7.13: the requirement detail view is split into a model hook (state, fetches, derived data)
// and one section component per block: heading + tabs, overview, linked pages, PRD.
export function RequirementOverviewView(props: RequirementOverviewViewProps) {
  const m = useRequirementOverviewModel(props);
  return (
    <div className="flex-1 overflow-y-auto bg-[#f5f4f0] text-[#1c1917]">
      <div className="mx-auto max-w-[1440px] px-5 py-5 sm:px-7 sm:py-6">
        <RequirementHeader m={m} />
        <OverviewTab m={m} />
        <PagesTab m={m} />
        <PrdTab m={m} />
      </div>
    </div>
  );
}
