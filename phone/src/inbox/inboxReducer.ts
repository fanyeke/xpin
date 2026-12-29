/**
 * Pure state machine of the inbox (deck + feed). Everything the screens show is derived from
 * facts kept here, so the swipe / undo / finish rules can be tested without rendering.
 */

import type {Card, FeedbackValue, SwipeDirection} from './types';

export type InboxPhase = 'loading' | 'ready' | 'error';
export type InboxMode = 'deck' | 'feed';
export type FeedFilter = 'all' | 'answered';

export type UndoRecord = {cardId: string; dir: SwipeDirection; prevFeedback: FeedbackValue | null};

export type InboxState = {
  phase: InboxPhase;
  day: string;
  cards: Card[];
  /** Ids still in the deck, top first. */
  deck: string[];
  /** Local feedback overriding what the computer sent (`null` clears an earlier feedback). */
  decisions: Record<string, FeedbackValue | null>;
  undo: UndoRecord | null;
  mode: InboxMode;
  filter: FeedFilter;
  error: string | null;
};

export type InboxAction =
  | {type: 'load/start'; day: string}
  | {type: 'load/success'; cards: Card[]}
  | {type: 'load/failure'; error: string}
  | {type: 'mode'; mode: InboxMode}
  | {type: 'filter'; filter: FeedFilter}
  | {type: 'swipe'; id: string; dir: SwipeDirection}
  /**
   * Writes a verdict on any card, in the deck or in the feed. A card that is still in the deck
   * leaves it (and can be undone); one that is not only gets its feedback changed.
   */
  | {type: 'decide'; id: string; feedback: FeedbackValue}
  /** Undo the verdict of the card the undo bar belongs to; a stale cardId is a no-op. */
  | {type: 'undo'; cardId: string}
  /**
   * The computer refused a verdict: put that single card back where it was. `requeue` puts it on
   * top of the deck again (only for cards that came from the deck); it never depends on the undo
   * window, so an expired bar cannot swallow the rollback.
   */
  | {type: 'swipe/failed'; id: string; prevFeedback?: FeedbackValue | null; requeue?: boolean}
  | {type: 'undo/expire'};

/** A swipe direction is the gesture; the feedback value is what the computer stores. */
export const SWIPE_FEEDBACK: Record<SwipeDirection, FeedbackValue> = {
  left: 'not_useful',
  right: 'useful',
  dont: 'dont_show_again',
};

/** The gesture each verdict corresponds to, so a footer link can keep the undo bar consistent. */
export const FEEDBACK_SWIPE: Record<FeedbackValue, SwipeDirection> = {
  useful: 'right',
  not_useful: 'left',
  dont_show_again: 'dont',
};

export function initialInboxState(day: string): InboxState {
  return {
    phase: 'loading',
    day,
    cards: [],
    deck: [],
    decisions: {},
    undo: null,
    mode: 'deck',
    filter: 'all',
    error: null,
  };
}

function feedbackOf(state: InboxState, cardId: string): FeedbackValue | null {
  if (Object.prototype.hasOwnProperty.call(state.decisions, cardId)) {
    return state.decisions[cardId] ?? null;
  }
  return state.cards.find(card => card.id === cardId)?.feedback ?? null;
}

function clearDecision(state: InboxState, cardId: string): Record<string, FeedbackValue | null> {
  const next = {...state.decisions};
  delete next[cardId];
  return next;
}

export function inboxReducer(state: InboxState, action: InboxAction): InboxState {
  switch (action.type) {
    case 'load/start':
      return {...initialInboxState(action.day), mode: state.mode, filter: state.filter};

    case 'load/success':
      return {
        ...state,
        phase: 'ready',
        cards: action.cards,
        deck: action.cards.filter(card => card.feedback === null).map(card => card.id),
        decisions: {},
        undo: null,
        error: null,
      };

    case 'load/failure':
      return {...state, phase: 'error', error: action.error};

    case 'mode':
      return {...state, mode: action.mode};

    case 'filter':
      return {...state, filter: action.filter};

    case 'swipe': {
      if (!state.deck.includes(action.id)) return state;
      const previous = feedbackOf(state, action.id);
      return {
        ...state,
        deck: state.deck.filter(id => id !== action.id),
        decisions: {...state.decisions, [action.id]: SWIPE_FEEDBACK[action.dir]},
        undo: {cardId: action.id, dir: action.dir, prevFeedback: previous},
      };
    }

    case 'decide': {
      if (!state.cards.some(card => card.id === action.id)) return state;
      if (!state.deck.includes(action.id)) {
        return {...state, decisions: {...state.decisions, [action.id]: action.feedback}};
      }
      const previous = feedbackOf(state, action.id);
      return {
        ...state,
        deck: state.deck.filter(id => id !== action.id),
        decisions: {...state.decisions, [action.id]: action.feedback},
        undo: {cardId: action.id, dir: FEEDBACK_SWIPE[action.feedback], prevFeedback: previous},
      };
    }

    case 'undo': {
      if (state.undo === null || state.undo.cardId !== action.cardId) return state;
      const {cardId, prevFeedback} = state.undo;
      const serverValue = state.cards.find(card => card.id === cardId)?.feedback ?? null;
      const decisions =
        prevFeedback === serverValue
          ? clearDecision(state, cardId)
          : {...state.decisions, [cardId]: prevFeedback};
      return {
        ...state,
        decisions,
        deck: [cardId, ...state.deck.filter(id => id !== cardId)],
        undo: null,
      };
    }

    case 'swipe/failed': {
      if (!state.cards.some(card => card.id === action.id)) return state;
      const serverValue = state.cards.find(card => card.id === action.id)?.feedback ?? null;
      const previous = action.prevFeedback ?? serverValue;
      const decisions =
        previous === serverValue
          ? clearDecision(state, action.id)
          : {...state.decisions, [action.id]: previous};
      const requeue = action.requeue ?? true;
      const deck =
        requeue && !state.deck.includes(action.id) ? [action.id, ...state.deck] : state.deck;
      return {
        ...state,
        decisions,
        deck,
        undo: state.undo?.cardId === action.id ? null : state.undo,
      };
    }

    case 'undo/expire':
      return state.undo === null ? state : {...state, undo: null};

    default:
      return state;
  }
}

export function effectiveFeedback(state: InboxState, cardId: string): FeedbackValue | null {
  return feedbackOf(state, cardId);
}

export function deckCards(state: InboxState): Card[] {
  return state.deck
    .map(id => state.cards.find(card => card.id === id))
    .filter((card): card is Card => card !== undefined);
}

/** Cards in the order they arrived, with the feedback the phone will send for each. */
export function feedCards(
  state: InboxState,
  filter: FeedFilter = state.filter,
): Array<{card: Card; feedback: FeedbackValue | null}> {
  const entries = state.cards.map(card => ({card, feedback: feedbackOf(state, card.id)}));
  return filter === 'answered' ? entries.filter(entry => entry.feedback !== null) : entries;
}

/** Every card decided and there was at least one card to begin with. */
export function isFinished(state: InboxState): boolean {
  return state.phase === 'ready' && state.cards.length > 0 && state.deck.length === 0;
}

/** Cards still waiting in the deck; shown as "还剩 N 张". */
export function remainingCount(state: InboxState): number {
  return state.deck.length;
}
