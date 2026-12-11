'use client';

import clsx from 'clsx';
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { FEED_VIDEO_PLAY_EVENTS, HLS_LIGHT_CONFIG, isHlsUrl, type FeedVideoNetwork } from '@/lib/v3/feedVideo';
import { trackUmami } from '@/lib/v3/umami';

/**
 * Lire une vidéo dans le feed (17/11 ; règles : `src/lib/v3/feedVideo.ts`). NON DESSINÉ :
 * le lecteur prend la place de l'image fixe, dans la même boîte.
 *
 * - **Un seul lecteur à la fois, dans toute l'app** : `FeedVideoPlaybackProvider` (posé par
 *   `FeedScreen` autour de la liste, et par `ProfilePostCard` : fiche d'un post, cartes de profil,
 *   recherche de posts, 30/11) garde la vidéo en cours ; en lancer une autre, sous n'importe
 *   quel provider, détruit la première. Sans provider (admin, vitrine), `useFeedVideo` rend null :
 *   l'image fixe et son rond Play, le tap ouvre le post.
 * - **Créé au tap, jamais avant** ; **détruit** quand il sort entièrement de l'écran (défilement,
 *   panneau replié ou caché), quand une autre vidéo part, quand la pastille change (le provider est
 *   recréé), quand on quitte l'écran. Détruire = `hls.destroy()`, la source retirée, `load()` :
 *   le navigateur libère le tampon.
 * - **Commandes du navigateur, son allumé** (le tap vaut accord) ; plein écran par ses commandes.
 *   Si le navigateur refuse de lancer le son, la vidéo attend un tap sur ▶, sans erreur.
 * - **Bluesky** : flux HLS ; Safari et l'iPhone le lisent seuls ; Chrome (qui dit savoir le lire
 *   mais refuse ce flux) et Firefox chargent `hls.js/light` au premier tap (tampon plafonné,
 *   `HLS_LIGHT_CONFIG`). **Mastodon** : le fichier de l'instance. **YouTube** :
 *   l'`iframe` de youtube-nocookie.com, créée au tap (avec le référent : YouTube refuse un lecteur
 *   intégré sans lui).
 * - **Échec** (fichier introuvable, flux illisible, navigateur sans HLS) : l'image revient, sans
 *   rond actif — le tap ouvre alors le post sur son réseau ; Umami `feed_video_play_error`
 *   `{network}`. Une `iframe` YouTube ne dit pas ses échecs : YouTube affiche les siens.
 */

type Playback = {
  active: string | null;
  failed: ReadonlySet<string>;
  play: (key: string) => void;
  stop: (key: string) => void;
  fail: (key: string) => void;
};

const PlaybackContext = createContext<Playback | null>(null);

/** Une vidéo lancée sous un provider arrête celle des autres (30/11) : une seule à la fois dans l'app. */
const PLAY_EVENT = 'v3-feed-video-play';

export function FeedVideoPlaybackProvider({ children }: { children: ReactNode }) {
  const id = useId();
  const [active, setActive] = useState<string | null>(null);
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const play = useCallback(
    (key: string) => {
      setActive(key);
      window.dispatchEvent(new CustomEvent(PLAY_EVENT, { detail: id }));
    },
    [id],
  );
  const stop = useCallback((key: string) => setActive((current) => (current === key ? null : current)), []);
  const fail = useCallback((key: string) => {
    setFailed((current) => new Set(current).add(key));
    setActive((current) => (current === key ? null : current));
  }, []);
  useEffect(() => {
    const onPlay = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== id) setActive(null);
    };
    window.addEventListener(PLAY_EVENT, onPlay);
    return () => window.removeEventListener(PLAY_EVENT, onPlay);
  }, [id]);
  const value = useMemo(() => ({ active, failed, play, stop, fail }), [active, failed, play, stop, fail]);
  return <PlaybackContext.Provider value={value}>{children}</PlaybackContext.Provider>;
}

export type FeedVideoSlot = {
  active: boolean;
  play: () => void;
  stop: () => void;
  fail: () => void;
};

/**
 * La place d'une vidéo dans le feed : null sans provider, sans adresse à lire, ou après un échec
 * (l'image fixe reste, le tap ouvre le post). `key` : unique dans la liste (post et rang du média).
 */
export function useFeedVideo(key: string, network: FeedVideoNetwork, source: string | null): FeedVideoSlot | null {
  const playback = useContext(PlaybackContext);
  if (!playback || !source || playback.failed.has(key)) return null;
  return {
    active: playback.active === key,
    play: () => {
      trackUmami(FEED_VIDEO_PLAY_EVENTS[network]);
      playback.play(key);
    },
    stop: () => playback.stop(key),
    fail: () => {
      trackUmami('feed_video_play_error', { network });
      playback.fail(key);
    },
  };
}

/** Détruit le lecteur quand sa boîte quitte entièrement l'écran (ou disparaît : `display: none`). */
function useStopWhenHidden(ref: React.RefObject<HTMLElement | null>, onHidden: () => void) {
  const onHiddenRef = useRef(onHidden);
  onHiddenRef.current = onHidden;
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => !entry.isIntersecting)) onHiddenRef.current();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
}

const BOX = 'pointer-events-auto relative z-10 block overflow-hidden rounded-tile bg-surface-sunken';

/** Comment lire : le fichier (Mastodon), le HLS du navigateur, ou `hls.js`. */
type Mode = 'file' | 'native' | 'hls';

/**
 * Le lecteur d'une vidéo Bluesky (HLS) ou Mastodon (fichier), à la place de son image fixe.
 *
 * HLS : d'abord le navigateur s'il dit savoir le lire (Safari, iPhone), puis `hls.js` au premier
 * échec — Chrome 157 répond « maybe » mais refuse le flux de Bluesky (erreur 4, relevé le 17/11) :
 * il bascule sur `hls.js` en une fraction de seconde. `hls.js` n'est chargé qu'à ce moment-là.
 */
export function FeedVideoPlayer({ src, label, slot, className }: { src: string; label: string; slot: FeedVideoSlot; className?: string }) {
  const boxRef = useRef<HTMLSpanElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const disposedRef = useRef(false);
  const failRef = useRef(slot.fail);
  failRef.current = slot.fail;
  const [mode, setMode] = useState<Mode | null>(null);
  useStopWhenHidden(boxRef, slot.stop);

  // Le mode se décide sur l'élément monté (canPlayType), une fois par adresse.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!isHlsUrl(src)) setMode('file');
    else setMode(video.canPlayType('application/vnd.apple.mpegurl') ? 'native' : 'hls');
  }, [src]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !mode) return;
    disposedRef.current = false;
    let hls: { destroy: () => void } | null = null;
    const start = () => void video.play().catch(() => undefined);
    const fail = () => {
      if (!disposedRef.current) failRef.current();
    };

    if (mode === 'hls') {
      void import('hls.js/light')
        .then(({ default: Hls }) => {
          if (disposedRef.current) return;
          if (!Hls.isSupported()) return fail();
          const player = new Hls(HLS_LIGHT_CONFIG);
          hls = player;
          player.on(Hls.Events.ERROR, (_event, data) => {
            if (data.fatal) fail();
          });
          player.on(Hls.Events.MANIFEST_PARSED, start);
          player.loadSource(src);
          player.attachMedia(video);
        })
        .catch(fail);
    } else {
      video.src = src;
      start();
    }
    video.focus({ preventScroll: true });

    return () => {
      disposedRef.current = true;
      hls?.destroy();
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [src, mode]);

  return (
    <span ref={boxRef} className={clsx(BOX, className)}>
      <video
        ref={videoRef}
        controls
        playsInline
        preload="none"
        aria-label={label}
        onError={() => {
          if (disposedRef.current || !videoRef.current?.getAttribute('src')) return;
          // Le HLS du navigateur a refusé le flux : `hls.js` prend le relais, une fois.
          if (mode === 'native') setMode('hls');
          else failRef.current();
        }}
        className="absolute inset-0 size-full object-contain"
      />
    </span>
  );
}

/** Le lecteur intégré d'une vidéo YouTube, créé au tap à la place de la vignette. */
export function FeedYoutubePlayer({ src, title, slot, className }: { src: string; title: string; slot: FeedVideoSlot; className?: string }) {
  const boxRef = useRef<HTMLSpanElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  useStopWhenHidden(boxRef, slot.stop);
  useEffect(() => frameRef.current?.focus({ preventScroll: true }), []);
  return (
    <span ref={boxRef} className={clsx(BOX, className)}>
      <iframe
        ref={frameRef}
        src={src}
        title={title}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
        className="absolute inset-0 size-full border-0"
      />
    </span>
  );
}

