'use client';

import Script from 'next/script';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

// Only public routing information belongs here. Unconfigured builds stay idle.
const pilot = { endpoint: 'https://frjl019ffc03c7b3184cfed7.white-smoke-f9b0.workers.dev/collect', start: '1797461845', end: '1798066645' };
const start = Number(pilot.start);
const end = Number(pilot.end);

function inWindow() {
  const now = Date.now() / 1000;
  return window.location.origin === 'https://jsonlint.com' &&
    window.self === window.top &&
    Number.isSafeInteger(start) && Number.isSafeInteger(end) &&
    end - start === 7 * 86400 && start <= now && now < end &&
    /^https:\/\/frjl[0-9a-f]{20}\.[a-z0-9-]{1,63}\.workers\.dev\/collect$/.test(pilot.endpoint);
}

export function recordPilotAction(action: 'validate' | 'format' | 'copy') {
  if (window.location.pathname !== '/' || !inWindow()) return;
  document.dispatchEvent(new CustomEvent('frnext:action', { detail: action }));
}

export function FullresPilot() {
  const pathname = usePathname();
  const previous = useRef(pathname);
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    const changed = previous.current !== pathname;
    previous.current = pathname;
    if (!inWindow()) return;
    setEnabled(true);
    // The tracker handles its own initial pageview. Never send the path itself.
    if (changed) document.dispatchEvent(new Event('frnext:navigate'));
  }, [pathname]);

  if (!enabled) return null;
  return (
    <Script
      id="fullres-next-pilot"
      src="/fullres-pilot.js"
      strategy="lazyOnload"
      referrerPolicy="no-referrer"
      data-endpoint={pilot.endpoint}
      data-start={pilot.start}
      data-end={pilot.end}
    />
  );
}
