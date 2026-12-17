import { useEffect, useState } from 'react';

interface AdUnitProps {
  children: React.ReactNode;
  className?: string;
}

export function AdUnit({ children, className }: AdUnitProps) {
  const [showAds, setShowAds] = useState(true);

  useEffect(() => {
    const checkStatus = () => {
      if (typeof window !== 'undefined' && window.RemoveAds?.isActive) {
        setShowAds(false);
      }
    };

    checkStatus();

    const handleReady = () => checkStatus();
    const handleActivated = () => setShowAds(false);
    const handleDeactivated = () => setShowAds(true);

    window.addEventListener('removeads:ready', handleReady);
    window.addEventListener('removeads:activated', handleActivated);
    window.addEventListener('removeads:deactivated', handleDeactivated);

    return () => {
      window.removeEventListener('removeads:ready', handleReady);
      window.removeEventListener('removeads:activated', handleActivated);
      window.removeEventListener('removeads:deactivated', handleDeactivated);
    };
  }, []);

  if (!showAds) return null;

  return <div className={className}>{children}</div>;
}
