import { Component, type ReactNode } from 'react';
import { Button } from './Button';

export function ReadError({ message, retry }: { message: string; retry: () => void }) {
  return <div role="alert" className="flex items-center justify-center gap-3 p-5 text-sm text-stone-600">
    {message}<Button onClick={retry}>重试</Button>
  </div>;
}

export class PageErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    // React.lazy caches rejected imports. A fresh document will request the current asset manifest.
    if (this.state.failed) return <ReadError message="页面加载失败，请重新加载。" retry={() => window.location.reload()} />;
    return this.props.children;
  }
}
