import { useEffect, useRef } from 'react';
import Lenis from 'lenis';
import 'lenis/dist/lenis.css';
import { useLocation } from 'react-router-dom';

export function SmoothScroll() {
  const { pathname, hash } = useLocation();
  const lenisRef = useRef<Lenis | null>(null);
  const previousPathnameRef = useRef(pathname);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

    const destroyLenis = () => {
      lenisRef.current?.destroy();
      lenisRef.current = null;
    };

    const initLenis = () => {
      if (mediaQuery.matches || lenisRef.current) return;

      lenisRef.current = new Lenis({
        autoRaf: true,
        lerp: 0.085,
        smoothWheel: true,
        wheelMultiplier: 0.95,
        allowNestedScroll: true,
        anchors: true,
        prevent: (node) =>
          document.documentElement.style.overflow === 'hidden' ||
          document.body.style.overflow === 'hidden' ||
          Boolean(node.closest('[aria-modal="true"], [role="dialog"]')),
      });
    };

    initLenis();

    const handleMotionChange = () => {
      if (mediaQuery.matches) {
        destroyLenis();
      } else {
        initLenis();
      }
    };

    mediaQuery.addEventListener('change', handleMotionChange);
    return () => {
      mediaQuery.removeEventListener('change', handleMotionChange);
      destroyLenis();
    };
  }, []);

  useEffect(() => {
    if (previousPathnameRef.current === pathname) return;
    previousPathnameRef.current = pathname;

    if (hash) return;
    if (lenisRef.current) {
      lenisRef.current.scrollTo(0, { immediate: true });
    } else {
      window.scrollTo(0, 0);
    }
  }, [pathname, hash]);

  return null;
}
