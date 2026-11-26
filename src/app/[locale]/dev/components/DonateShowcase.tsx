'use client';

import { useState, type ReactNode } from 'react';
import { PublicLinks } from '@/components/v3/about/PublicLinks';
import { DonateScreen } from '@/components/v3/donate/DonateScreen';
import { DonateSheet } from '@/components/v3/donate/DonateSheet';
import { SupporterTag } from '@/components/v3/donate/SupporterTag';
import { ProfileSheetContent } from '@/components/v3/relations/ProfileSheet';
import { ProfilePreview } from '@/components/v3/settings/ProfilePreview';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import type { MyNetworkItem } from '@/lib/types/myNetwork';
import type { ApiResult } from '@/lib/v3/apiRequest';

/*
 * Le don (10/11 et 13/11 ; état : docs/etat/ETAT_don.md) : la page « Soutenir GPS.social », la
 * sheet « Autre → ISCPIF », le badge « Soutien » (non dessiné, proposition de la session). Données
 * fictives ; aucun envoi au support, aucun onglet ouvert vers la Fondation.
 */

const noop = () => undefined;
const fakeSend = async (): Promise<ApiResult<unknown>> => ({ ok: true, data: null });

const SUPPORTER: MyNetworkItem = {
  id: 'i:00000000-0000-4000-8000-000000000001',
  name: 'Camille Martin',
  avatarUrl: null,
  community: 1,
  relation: 'mutual',
  accounts: [
    { network: 'bluesky', accountId: 'did:plc:x', handle: 'camille.bsky.social', instance: null, followedViaGps: false },
    { network: 'mastodon', accountId: '1', handle: 'camille', instance: 'piaille.fr', followedViaGps: false },
  ],
  follow: null,
  becameFollowableAt: null,
  commonRelations: 12,
};

function Demo({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <code className="font-display text-micro leading-flat uppercase">{label}</code>
      {children}
      {note ? <p className="font-body text-caption leading-copy">{note}</p> : null}
    </div>
  );
}

function SheetDemo() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <PrimaryButton onClick={() => setOpen(true)}>Ouvrir la sheet</PrimaryButton>
      <DonateSheet open={open} onOpenChange={setOpen} openPlatform={noop} />
    </>
  );
}

export function DonateParts() {
  return (
    <div className="flex flex-col gap-8">
      <Demo
        label="DonateScreen — /app/soutenir"
        note="Mobile : l’en-tête d’une sous-page des Réglages (retour) ; desktop (à partir de 1024 px) : un titre, dans le panneau. « Faire un don » ouvre la sheet (aucun onglet ouvert ici) ; « écrivez-nous » ouvre la SupportSheet (envoi simulé)."
      >
        <div className="w-full max-w-[412px] rounded-tile border border-nav bg-page">
          <DonateScreen sendSupport={fakeSend} openPlatform={noop} />
        </div>
      </Demo>
      <Demo
        label="DonateScreen variant=public — /soutenir, sans compte (26/11)"
        note="Le texte seul : la page publique pose le titre, le logo et « Revenir à l’appli » (PublicPageFrame) ; ni en-tête des Réglages, ni ✕, ni Échap."
      >
        <div className="w-full max-w-[760px] rounded-panel border border-panel bg-(--color-panel-solid) px-6 py-8">
          <DonateScreen variant="public" sendSupport={fakeSend} openPlatform={noop} />
        </div>
      </Demo>
      <Demo
        label="PublicLinks — Landing et /discover (26/11)"
        note="Soutenir · Confidentialité · Mentions légales. Landing : même onglet, texte discret ; /discover : nouvel onglet, sur une pastille de verre (mobile) ou en bas du panneau (desktop)."
      >
        <div className="flex w-full max-w-[412px] flex-col gap-4 bg-page p-4">
          <PublicLinks from="landing" className="text-subtle" />
          <PublicLinks from="discover" newTab className="text-on-bg-muted" />
          <div className="flex justify-center">
            <PublicLinks from="discover" newTab className="rounded-pill border border-glass bg-glass px-3 py-0.5 text-on-bg backdrop-blur-glass" />
          </div>
        </div>
      </Demo>
      <Demo label="DonateSheet — « Autre », puis « ISCPIF » dans « Précisez »" note="Famille Publier / Signaler / Contacter : par le bas sur mobile, centrée sur desktop.">
        <SheetDemo />
      </Demo>
      <Demo label="SupporterTag — le badge « Soutien »" note="Non dessiné : forme de l’étiquette de communauté, pleine à la couleur de la marque, cœur de « Soutenir » (F1).">
        <div className="flex flex-wrap items-center gap-3 rounded-t-sheet bg-surface p-6">
          <SupporterTag />
        </div>
      </Demo>
      <Demo label="ProfileSheetContent — la carte de profil d’un membre qui a donné">
        <div className="w-full max-w-[412px] rounded-t-sheet bg-surface p-8 text-title shadow-sheet">
          <ProfileSheetContent item={SUPPORTER} supporter subCommunity={null} />
        </div>
      </Demo>
      <Demo label="ProfilePreview — l’aperçu « ma carte » des Réglages, avec le badge">
        <div className="flex w-full max-w-[412px] flex-col gap-4 bg-page p-4">
          <ProfilePreview name="Camille Martin" avatarUrl={null} community={null} supporter size="md" />
          <ProfilePreview name="Camille Martin" avatarUrl={null} community={{ state: 'hidden' }} supporter size="md" />
        </div>
      </Demo>
    </div>
  );
}
