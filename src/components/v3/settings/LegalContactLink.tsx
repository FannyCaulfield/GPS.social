'use client';

import { useSession } from 'next-auth/react';
import { useState, type ReactNode } from 'react';
import { SupportSheet } from '@/components/v3/SupportSheet';
import { trackUmami } from '@/lib/v3/umami';

/**
 * « ici » de la rubrique « Nous écrire » des Mentions légales (10/11) : un lien dans le texte
 * qui ouvre la SupportSheet (`origin="contact"`, l'email de la session prérempli). Umami : `support_open`,
 * comme tout « Contacter le support ».
 */
export function LegalContactLink({ children, className }: { children: ReactNode; className?: string }) {
  const { data: session } = useSession();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => {
          trackUmami('support_open');
          setOpen(true);
        }}
      >
        {children}
      </button>
      <SupportSheet open={open} onOpenChange={setOpen} origin="contact" defaultEmail={session?.user?.email} />
    </>
  );
}
