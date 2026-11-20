'use client';

import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { THEME_STORAGE_KEY, readStoredTheme, resolveTheme, storeTheme, type V3Theme } from '@/lib/v3/theme';
import { useCspNonce } from '@/components/v3/CspNonce';

/**
 * Racine de thème du front v3 (parcours d'onboarding et app). Les tokens ne réagissent qu'à [data-theme]
 * (tokens.css) : ici, et ici seulement, il est posé — d'après le choix gardé sur l'appareil
 * (toggle des Réglages, src/lib/v3/theme.ts), et sans choix d'après prefers-color-scheme.
 *
 * - Premier chargement : le script inline s'exécute pendant l'analyse du HTML,
 *   donc avant la première peinture — pas de flash clair en dark. Le serveur ne
 *   connaît pas la préférence : l'attribut diffère forcément à l'hydratation,
 *   d'où suppressHydrationWarning.
 * - Navigation client vers le parcours : React n'exécute pas un script inséré
 *   après coup ; l'effet pose l'attribut, puis suit les changements du système
 *   tant qu'aucun choix n'est gardé.
 * - `useV3Theme()` : le thème appliqué (null avant le montage) et `setTheme`, qui l'applique et le garde.
 * - CSP : le script porte le nonce de la requête (`useCspNonce`) ; le navigateur le masque dans le
 *   DOM (attribut vide), d'où suppressHydrationWarning sur le script aussi.
 */
const THEME_SCRIPT = `(function(e){var s=null;try{s=localStorage.getItem('${THEME_STORAGE_KEY}')}catch(_){}e.setAttribute('data-theme',s==='dark'||s==='light'?s:(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'))})(document.currentScript.parentElement)`;

type ThemeContextValue = { theme: V3Theme | null; setTheme: (theme: V3Theme) => void };

const ThemeContext = createContext<ThemeContextValue>({ theme: null, setTheme: () => undefined });

export function useV3Theme(): ThemeContextValue {
  return useContext(ThemeContext);
}

export function ThemeRoot({ className, children }: { className?: string; children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [theme, setThemeState] = useState<V3Theme | null>(null);
  const nonce = useCspNonce();

  useLayoutEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const next = resolveTheme(readStoredTheme(), query.matches);
      rootRef.current?.setAttribute('data-theme', next);
      setThemeState(next);
    };
    apply();
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, []);

  const setTheme = useCallback((next: V3Theme) => {
    storeTheme(next);
    rootRef.current?.setAttribute('data-theme', next);
    setThemeState(next);
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, setTheme }}>
      <div ref={rootRef} className={className} suppressHydrationWarning>
        <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        {children}
      </div>
    </ThemeContext.Provider>
  );
}
