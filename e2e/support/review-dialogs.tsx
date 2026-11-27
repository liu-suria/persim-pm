import { createRoot } from 'react-dom/client';
import { CopyHumanizerModal } from '../../apps/web/src/components/ai-governance/CopyHumanizerModal';
import { AgentGuideModal } from '../../apps/web/src/review-site/AgentGuideModal';

const fixture = document.createElement('div');
document.body.appendChild(fixture);
const close = () => fixture.remove();
createRoot(fixture).render(location.hash === '#copy'
  ? <CopyHumanizerModal open pageId="fixture" onClose={close} />
  : <AgentGuideModal open projectId="fixture" brandColor="#555" onClose={close} />);
