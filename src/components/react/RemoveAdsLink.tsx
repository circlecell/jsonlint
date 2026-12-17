import { useEffect, useState } from 'react';

export function RemoveAdsLink() {
  const [status, setStatus] = useState<'loading' | 'active' | 'inactive'>('loading');

  useEffect(() => {
    const checkStatus = () => {
      if (typeof window !== 'undefined' && window.RemoveAds) {
        setStatus(window.RemoveAds.isActive ? 'active' : 'inactive');
      }
    };

    checkStatus();

    const onActivated = () => setStatus('active');
    const onDeactivated = () => setStatus('inactive');

    window.addEventListener('removeads:ready', checkStatus);
    window.addEventListener('removeads:activated', onActivated);
    window.addEventListener('removeads:deactivated', onDeactivated);

    const timeout = setTimeout(() => {
      setStatus((prev) => (prev === 'loading' ? 'inactive' : prev));
    }, 3000);

    return () => {
      clearTimeout(timeout);
      window.removeEventListener('removeads:ready', checkStatus);
      window.removeEventListener('removeads:activated', onActivated);
      window.removeEventListener('removeads:deactivated', onDeactivated);
    };
  }, []);

  if (status === 'loading') return null;

  if (status === 'active') {
    return (
      <span
        className="text-xs px-2 py-1 rounded font-medium"
        style={{
          background: 'rgba(16, 185, 129, 0.1)',
          color: 'var(--accent-green)',
        }}
      >
        Pro
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={() => {
        if (window.RemoveAds?.showActivateModal) {
          window.RemoveAds.showActivateModal();
        } else {
          window.open('https://removeads.fullres.com?site=jsonlint.com', '_blank');
        }
      }}
      className="text-xs hover:underline transition-colors cursor-pointer"
      style={{ color: 'var(--text-muted)' }}
    >
      Remove Ads
    </button>
  );
}
