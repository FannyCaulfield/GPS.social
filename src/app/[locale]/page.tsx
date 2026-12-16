import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { getLocale } from 'next-intl/server';
import { v3EntryTarget } from '@/lib/v3/entry';

// Indiquer à Next.js que cette page est dynamique
export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

/** La home : Landing, /app ou choix du réseau, selon la session (`v3EntryTarget`). */
export default async function Home() {
  const session = await getSession();
  const locale = await getLocale();
  redirect(`/${locale}${v3EntryTarget(session?.user)}`);
}
