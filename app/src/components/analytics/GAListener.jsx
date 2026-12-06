import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useStore } from '@/stores/store';

// Google Analytics listener: fires a page_view event on every route change.
// Assumes the GA bootstrap script in index.html initialized window.gtag with send_page_view: false.
export default function GAListener() {
  const location = useLocation();
  useEffect(() => {
    const GA_ID =  useStore.getState().env.googleAnalyticsId;
    if (!GA_ID || !window.gtag) return; // GA not configured or script not loaded yet
    window.gtag('event', 'page_view', {
      page_path: location.pathname + location.search,
      page_location: window.location.href,
      page_title: document.title
    });
  }, [location]);
  return null;
}
