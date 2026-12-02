// Route-level error boundary around the lazy-route Suspense (Phase 2 round 2,
// B2). A chunk failure that survived lazyWithRetry's one reload, or any render
// crash in a route, lands here instead of a blank screen. Visual treatment
// follows RouteFallback: near-black, gold, 14px body, 48px target.

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { isChunkLoadError, reloadOnce } from '../lib/lazyWithRetry';

interface State { error: Error | null }

export class RouteErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[RouteErrorBoundary]', error, info.componentStack);
    if (isChunkLoadError(error)) reloadOnce();
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const stale = isChunkLoadError(error);
    return (
      <div
        role="alert"
        style={{
          minHeight: '100vh', background: '#0b0a0f', color: '#E3B341',
          display: 'flex', flexDirection: 'column', alignItems: 'center',
          justifyContent: 'center', gap: 16, padding: 24, textAlign: 'center',
          fontFamily: 'system-ui, sans-serif', fontSize: 14,
        }}
      >
        <div style={{ fontSize: 16, fontWeight: 700 }}>
          {stale ? 'A new version is live' : 'Something went wrong'}
        </div>
        <div style={{ color: '#d6d0e0', maxWidth: 320 }}>
          {stale ? 'Reload to pick up the latest build.' : 'Reload to get back to the yard.'}
        </div>
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{
            minHeight: 48, padding: '0 28px', borderRadius: 24, border: 'none',
            background: 'linear-gradient(180deg,#FFD700,#C9A227)', color: '#1a1206',
            fontWeight: 700, fontSize: 14, cursor: 'pointer',
          }}
        >
          RELOAD
        </button>
      </div>
    );
  }
}
