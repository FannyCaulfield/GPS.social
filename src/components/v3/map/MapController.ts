import { OrthographicController } from '@deck.gl/core';
import type { MjolnirGestureEvent, MjolnirWheelEvent } from 'mjolnir.js';

/**
 * Le contrôleur de la carte v3 : celui de deck.gl, avec trois retouches (14/10).
 *
 * - **Pas d'élan à la fin d'un pincement.** Avec l'élan, deck.gl prolonge le zoom 300 ms après
 *   qu'on a lâché ET ignore tous les gestes pendant ce temps (`blockEvents`) : en enchaînant les
 *   pincements sur téléphone, une partie était avalée et la carte « ne bougeait plus ». L'élan
 *   reste sur le glissé.
 * - **Trackpad : pincer zoome à vitesse normale** (`trackpadGesture`, posé par la carte : sans lui,
 *   le pincement arrivait en tout petits crans de molette qui zoomaient à peine).
 * - **Trackpad : défiler à deux doigts zoome aussi**, comme avant `trackpadGesture` (qui coupait ce
 *   geste). Un défilement avec Ctrl, c'est le pincement : il suit le chemin du pincement. Le
 *   déplacement à deux doigts du trackpad est coupé, pour qu'un même geste ne zoome et ne déplace
 *   pas à la fois ; au doigt (téléphone), rien ne change.
 */
export class MapController extends OrthographicController {
  protected _onPinchEnd(event: MjolnirGestureEvent): boolean {
    const inertia = this.inertia;
    this.inertia = 0;
    try {
      return super._onPinchEnd(event);
    } finally {
      this.inertia = inertia;
    }
  }

  protected _onWheel(event: MjolnirWheelEvent): boolean {
    const source = event.srcEvent as WheelEvent | undefined;
    if (source?.ctrlKey) return super._onWheel(event);
    const trackpadGesture = this.trackpadGesture;
    this.trackpadGesture = false;
    try {
      return super._onWheel(event);
    } finally {
      this.trackpadGesture = trackpadGesture;
    }
  }

  protected _onMultiPanStart(event: MjolnirGestureEvent): boolean {
    if ((event as { pointerType?: string }).pointerType === 'trackpad') return false;
    return super._onMultiPanStart(event);
  }
}
