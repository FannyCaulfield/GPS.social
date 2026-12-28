import { describe, expect, it } from 'vitest';
import { NEW_POSTS_TOAST_MS, NEW_POSTS_TOAST_TOP_PX, newPostsToastOpens, reachedListTop } from '@/lib/v3/newPostsToast';

describe('le bandeau « N nouveaux posts » (28/12)', () => {
  it('reste 5 s', () => expect(NEW_POSTS_TOAST_MS).toBe(5_000));

  it('revient seulement avec plus de posts qu’à son dernier affichage', () => {
    expect(newPostsToastOpens(3, 0)).toBe(true);
    expect(newPostsToastOpens(3, 3)).toBe(false);
    expect(newPostsToastOpens(2, 3)).toBe(false);
    expect(newPostsToastOpens(4, 3)).toBe(true);
    expect(newPostsToastOpens(0, 0)).toBe(false);
  });

  it('revient en arrivant en haut de la liste, une fois ; le rebond de Safari iOS ne compte pas', () => {
    expect(reachedListTop(400, 0)).toBe(true);
    expect(reachedListTop(400, NEW_POSTS_TOAST_TOP_PX)).toBe(true);
    expect(reachedListTop(400, NEW_POSTS_TOAST_TOP_PX + 1)).toBe(false);
    expect(reachedListTop(0, 0)).toBe(false);
    expect(reachedListTop(10, -30)).toBe(false);
    expect(reachedListTop(0, 400)).toBe(false);
  });
});
