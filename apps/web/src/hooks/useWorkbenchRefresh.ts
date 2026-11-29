import { useEffect } from 'react';

// Bring externally recorded progress into visible workbenches without interrupting a hidden tab.
export function useWorkbenchRefresh(refresh: () => void) {
  useEffect(() => {
    const refreshVisible = () => {
      if (!document.hidden) refresh();
    };
    window.addEventListener('focus', refreshVisible);
    window.addEventListener('persim:collaboration-changed', refreshVisible);
    document.addEventListener('visibilitychange', refreshVisible);
    const timer = window.setInterval(refreshVisible, 30000);
    return () => {
      window.removeEventListener('focus', refreshVisible);
      window.removeEventListener('persim:collaboration-changed', refreshVisible);
      document.removeEventListener('visibilitychange', refreshVisible);
      clearInterval(timer);
    };
  }, [refresh]);
}
