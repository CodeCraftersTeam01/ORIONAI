import React from 'react';

function isLightFallback() {
  if (typeof document !== 'undefined') {
    const theme = document.documentElement.getAttribute('data-theme');
    if (theme === 'light') return true;
    if (theme === 'dark') return false;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: light)').matches;
  }
  return false;
}

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
    this.handleReset = this.handleReset.bind(this);
    this.handleReload = this.handleReload.bind(this);
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('[ORION ErrorBoundary]', error, errorInfo);
  }

  handleReset() {
    this.setState({ hasError: false, error: null });
    if (typeof this.props.onReset === 'function') {
      this.props.onReset();
    }
  }

  handleReload() {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { variant = 'page', title } = this.props;
    const isPage = variant === 'page';
    const light = isLightFallback();
    const errorMessage =
      (this.state.error && typeof this.state.error.message === 'string' && this.state.error.message.trim()) ||
      'Komponen mengalami kesalahan tak terduga.';

    const bgApp = light ? '#f8f8f7' : '#111113';
    const bgCard = light ? '#ffffff' : '#18181b';
    const borderCol = light ? 'rgba(0, 0, 0, 0.12)' : 'rgba(255, 255, 255, 0.12)';
    const textPrimary = light ? '#18181b' : '#f4f4f5';
    const textSecondary = light ? '#52525b' : '#a1a1aa';
    const btnPrimaryBg = light ? '#18181b' : '#f4f4f5';
    const btnPrimaryFg = light ? '#ffffff' : '#111113';

    return (
      <div
        role="alert"
        className={`orion-error-boundary orion-error-boundary--${variant}`}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: '100%',
          minHeight: isPage ? '100vh' : '220px',
          padding: isPage ? '24px' : '16px',
          boxSizing: 'border-box',
          backgroundColor: isPage ? `var(--bg-app, ${bgApp})` : 'transparent',
          color: `var(--text-primary, ${textPrimary})`,
          fontFamily: "var(--font-sans, -apple-system, BlinkMacSystemFont, 'Inter', sans-serif)",
        }}
      >
        <div
          className="orion-error-boundary-card"
          style={{
            width: '100%',
            maxWidth: isPage ? '420px' : '360px',
            padding: isPage ? '24px' : '18px',
            borderRadius: '12px',
            backgroundColor: `var(--bg-surface, ${bgCard})`,
            border: `1px solid var(--border-subtle, ${borderCol})`,
            boxShadow: light ? '0 8px 24px rgba(0, 0, 0, 0.06)' : '0 8px 24px rgba(0, 0, 0, 0.35)',
          }}
        >
          <h2
            style={{
              margin: '0 0 8px 0',
              fontSize: isPage ? '1rem' : '0.92rem',
              fontWeight: 600,
              lineHeight: 1.35,
              color: `var(--text-primary, ${textPrimary})`,
            }}
          >
            {title || 'Terjadi kendala pada tampilan'}
          </h2>
          <p
            style={{
              margin: '0 0 16px 0',
              fontSize: '0.82rem',
              lineHeight: 1.5,
              color: `var(--text-secondary, ${textSecondary})`,
              wordBreak: 'break-word',
            }}
          >
            {errorMessage}
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={this.handleReset}
              style={{
                padding: '7px 14px',
                borderRadius: '8px',
                border: 'none',
                backgroundColor: `var(--text-primary, ${btnPrimaryBg})`,
                color: `var(--bg-app, ${btnPrimaryFg})`,
                fontSize: '0.8rem',
                fontWeight: 500,
                cursor: 'pointer',
              }}
            >
              Coba Lagi
            </button>
            {isPage && (
              <button
                type="button"
                onClick={this.handleReload}
                style={{
                  padding: '7px 14px',
                  borderRadius: '8px',
                  border: `1px solid var(--border-subtle, ${borderCol})`,
                  backgroundColor: 'transparent',
                  color: `var(--text-primary, ${textPrimary})`,
                  fontSize: '0.8rem',
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
              >
                Muat Ulang
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
