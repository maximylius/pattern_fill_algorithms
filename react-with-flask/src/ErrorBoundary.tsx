import { Component, type ErrorInfo, type ReactNode } from 'react';

/** Direct ask: "why don't I get the real error message in my console but instead only this 'An
 *  Error occurred...'" -- that line is React's own generic dev-mode console wrapper, printed
 *  whenever any component throws with no error boundary anywhere in the tree (there wasn't one).
 *  This boundary catches the crash and renders the actual `Error.message` + `error.stack` +
 *  React's own component stack directly on screen, copy-pastable, instead of relying on the
 *  browser console (which was hiding the real trace behind that wrapper for the exact case that
 *  reported this).*/
interface State { error: Error | null; info: ErrorInfo | null }

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, info: null };

  static getDerivedStateFromError(error: Error) {
    return { error, info: null };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    this.setState({ error, info });
    // eslint-disable-next-line no-console
    console.error('ErrorBoundary caught:', error, info.componentStack);
  }

  render() {
    const { error, info } = this.state;
    if (!error) return this.props.children;
    return (
      <div style={{
        position: 'fixed', inset: 0, zIndex: 999999, background: '#1a1a1a', color: '#f5f5f5',
        padding: 24, overflow: 'auto', fontFamily: 'monospace', fontSize: 13, whiteSpace: 'pre-wrap',
      }}>
        <h2 style={{ color: '#ff6b6b' }}>{error.name}: {error.message}</h2>
        <h3>Stack</h3>
        <div>{error.stack}</div>
        <h3>Component stack</h3>
        <div>{info?.componentStack}</div>
      </div>
    );
  }
}
