'use client';

import { createContext, useContext, type ReactNode } from 'react';

/**
 * Le nonce de la CSP de la requête (`src/lib/security/csp.ts`), lu par le layout dans `x-nonce`
 * et donné ici aux composants client qui écrivent un script en ligne (`ThemeRoot`). Sans
 * fournisseur (vitrine, tests) : undefined, le script part sans nonce.
 */
const CspNonceContext = createContext<string | undefined>(undefined);

export function CspNonceProvider({ nonce, children }: { nonce: string | undefined; children: ReactNode }) {
  return <CspNonceContext.Provider value={nonce}>{children}</CspNonceContext.Provider>;
}

export function useCspNonce(): string | undefined {
  return useContext(CspNonceContext);
}
