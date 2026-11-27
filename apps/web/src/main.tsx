import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';
import { installOverlayExitMotion } from './motion';
import { installOverlayBehavior } from './overlay-behavior';
import { FeedbackHost } from './components/ui/feedback';

installOverlayExitMotion();
installOverlayBehavior();

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
    <FeedbackHost />
  </StrictMode>
);
