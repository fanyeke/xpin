/**
 * Release rules of the card deck, kept out of the gesture callbacks so they can be tested without
 * a native gesture stream.
 *
 * The deck has two phases: TRACK (the top card follows the finger 1:1 through shared values, no
 * JS round trip) and RELEASE (the spring or the fly-out takes over from wherever the card is).
 * While the fly-out runs the deck is locked: another swipe would fight the same shared values, and
 * the verdict only belongs to the card that is actually flying out.
 */

import {swipeDecision} from '../inbox/swipe';
import type {SwipeDirection} from '../inbox/types';

export type DeckDragHooks = {
  /** Writes the finger position into the shared values (TRACK phase). */
  track: (dx: number, dy: number) => void;
  /** Starts the fly-out animation; `landed` has to be called when it finishes. */
  flyOut: (dir: SwipeDirection, dy: number) => void;
  /** Springs the card back to the middle. */
  springBack: () => void;
  /** The verdict, dispatched once the fly-out lands. */
  commit: (dir: SwipeDirection) => void;
};

export class DeckDrag {
  private locked = false;

  constructor(private readonly hooks: DeckDragHooks) {}

  /** True while a card is flying out; the deck ignores touches until then. */
  get flying(): boolean {
    return this.locked;
  }

  /** Finger down on the top card: the track phase starts from the centre. */
  begin(): void {
    if (this.locked) return;
    this.hooks.track(0, 0);
  }

  /** Finger moved. Ignored while locked so a fast second touch cannot steer the flying card. */
  update(dx: number, dy: number): void {
    if (this.locked) return;
    this.hooks.track(dx, dy);
  }

  /**
   * Finger up. Past the distance or velocity threshold the card flies out and the deck locks;
   * otherwise it springs back. `vx` is px/ms, `dy` px.
   */
  end(dx: number, dy: number, vx: number): void {
    if (this.locked) return;
    const dir = swipeDecision(dx, vx, dy);
    if (dir === null) {
      this.hooks.springBack();
      return;
    }
    this.locked = true;
    this.hooks.flyOut(dir, dy);
  }

  /** The fly-out animation landed or was cancelled: unlock, and read the verdict only if it landed. */
  landed(dir: SwipeDirection, finished: boolean): void {
    this.locked = false;
    if (finished) this.hooks.commit(dir);
  }

  /** Gesture cancelled by the system (another handler took over, the app went to background). */
  cancel(): void {
    if (this.locked) return;
    this.hooks.springBack();
  }
}
