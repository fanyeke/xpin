/**
 * Swipe decision of the deck: a card flies out when the drag passes the distance threshold or the
 * release is fast enough (design/DESIGN.md「收件箱与卡片」: 松手回弹或飞出), and springs back when
 * the finger travelled too far up or down to call it a sideways swipe.
 */

import type {SwipeDirection} from './types';

/** Drag distance in px that commits a swipe. */
export const SWIPE_DISTANCE_PX = 120;
/** Release velocity in px/ms that commits a swipe even when the drag stayed short. */
export const SWIPE_VELOCITY_PX_PER_MS = 0.5;
/** Vertical travel in px past which the gesture is a scroll, not a left/right verdict. */
export const SWIPE_VERTICAL_PX = 80;

/**
 * `left` / `right` when the gesture commits, `null` when the card springs back. `dy` defaults to
 * 0 so a purely horizontal drag keeps the plain distance/velocity rule.
 */
export function swipeDecision(dx: number, vx: number, dy = 0): SwipeDirection | null {
  const distance = Number.isFinite(dx) ? dx : 0;
  const velocity = Number.isFinite(vx) ? vx : 0;
  const vertical = Number.isFinite(dy) ? dy : 0;
  if (Math.abs(vertical) >= SWIPE_VERTICAL_PX) return null;
  if (Math.abs(distance) >= SWIPE_DISTANCE_PX) return distance < 0 ? 'left' : 'right';
  if (Math.abs(velocity) >= SWIPE_VELOCITY_PX_PER_MS) return velocity < 0 ? 'left' : 'right';
  return null;
}
