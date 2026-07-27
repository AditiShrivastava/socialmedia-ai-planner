import React, { Component, ErrorInfo, ReactNode } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

// Global error handling for debugging on mobile
window.addEventListener('error', (event) => {
  console.error('Global error:', event.error);
});

window.addEventListener('unhandledrejection', (event) => {
  console.error('Unhandled promise rejection:', event.reason);
});

const ErrorFallback = ({ error }: { error: Error }) => (
  <div style={{ padding: '20px', color: '#ef4444', backgroundColor: '#1e293b', minHeight: '100vh', fontFamily: 'sans-serif' }}>
    <h1 style={{ fontSize: '24px', fontWeight: 'bold', marginBottom: '10px' }}>Something went wrong</h1>
    <p style={{ marginBottom: '20px' }}>The app failed to load correctly on this device.</p>
    <pre style={{ backgroundColor: '#0f172a', padding: '15px', borderRadius: '8px', overflowX: 'auto', fontSize: '14px' }}>
      {error.message}
    </pre>
    <button 
      onClick={() => window.location.reload()}
      style={{ marginTop: '20px', padding: '10px 20px', backgroundColor: '#3b82f6', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold' }}
    >
      Reload App
    </button>
  </div>
);

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundary extends Component<any, any> {
  public state: any = {
    hasError: false,
    error: null
  };

  public static getDerivedStateFromError(error: Error): any {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: any) {
    console.error('ErrorBoundary caught an error:', error, errorInfo);
  }

  public render() {
    if ((this as any).state.hasError && (this as any).state.error) {
      return <ErrorFallback error={(this as any).state.error} />;
    }

    return (this as any).props.children;
  }
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
