import { useServerSocket } from './lib/useServerSocket';

const CONN_LABEL = { connecting: 'connecting', open: 'connected', closed: 'disconnected' } as const;

export function App() {
  const conn = useServerSocket();

  return (
    <div className="app">
      <header className="tabbar">
        <nav className="tabs">
          <button className="tab fixed active" type="button">
            <svg className="ico" viewBox="0 0 16 16" aria-hidden="true">
              <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" />
              <rect x="9" y="2.5" width="4.5" height="4.5" rx="1" />
              <rect x="2.5" y="9" width="4.5" height="4.5" rx="1" />
              <rect x="9" y="9" width="4.5" height="4.5" rx="1" />
            </svg>
            <span>Graph</span>
          </button>
        </nav>
        <div className="tabbar-right">
          <span className="conn" data-state={conn} title="WebSocket connection to the server">
            <i className="dot" />
            {CONN_LABEL[conn]}
          </span>
        </div>
      </header>

      <main className="main">
        <div className="canvas" />
      </main>

      <footer className="usage">
        <span className="u-l">Week</span>
        <div className="u-track">
          <div className="u-fill" />
        </div>
        <span className="u-v">
          <span>--</span>
        </span>
        <span className="u-div" />
        <span className="u-l">Past hour</span>
        <span className="u-v">
          <span>--</span>
        </span>
      </footer>
    </div>
  );
}
