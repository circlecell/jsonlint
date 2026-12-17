/// <reference types="astro/client" />

interface RemoveAdsSDK {
  isActive: boolean;
  siteId: string;
  showActivateModal: () => void;
  deactivate: () => void;
  checkStatus: () => Promise<boolean>;
}

interface OptimizeAdsGlobal {
  queue: Array<() => void>;
  push?: (id: string | string[]) => void;
  pushAll?: () => void;
  refresh?: (id: string | string[]) => void;
  refreshAll?: () => void;
  stopAutomaticRefresh?: (id?: string | string[]) => void;
  isInitialized?: boolean;
}

declare global {
  interface Window {
    RemoveAds?: RemoveAdsSDK;
    optimize?: OptimizeAdsGlobal;
    _bsa?: {
      init: (type: string, zoneKey: string, placement: string, options: Record<string, unknown>) => void;
    };
  }
}

export {};
