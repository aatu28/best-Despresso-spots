import { Component, type ReactNode } from 'react';

/** Shown in place of the globe when WebGL is missing or the globe fails to start. */
export function GlobeUnavailable() {
  return (
    <div className="flex h-full w-full items-center justify-center p-6">
      <div className="flex max-w-[340px] flex-col items-center gap-3 text-center">
        <div aria-hidden className="h-[min(40vmin,220px)] w-[min(40vmin,220px)] rounded-full border border-dashed border-ink-faint" />
        <p className="text-[15px] leading-[1.5] text-ink-soft">
          This browser can't draw the 3D globe. Use the search or the country list to browse every city.
        </p>
      </div>
    </div>
  );
}

export function GlobeLoading() {
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <div className="flex h-[70vmin] w-[70vmin] items-center justify-center rounded-full border border-panel-border">
        <span role="status" className="text-[13px] text-ink-faint">
          Loading globe…
        </span>
      </div>
    </div>
  );
}

interface BoundaryState {
  failed: boolean;
}

/** Catches a globe crash (lost GPU, chunk load failure) so the rest of the page keeps working. */
export class GlobeBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  render() {
    return this.state.failed ? <GlobeUnavailable /> : this.props.children;
  }
}
