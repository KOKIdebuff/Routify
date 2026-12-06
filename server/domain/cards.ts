import type { DestinationCatalog } from '../../src/data/travelCatalog';
import { computeTripCostBreakdown } from '../../src/engine/verifier';
import type {
  ChatMessage,
  EmbeddedCard,
  ItineraryCardData,
  ItineraryState,
  OptionItem,
  VerifierReport,
} from '../../src/types/routify';
import { buildPrebookedSummary, newId } from './helpers';

export function makeCard(
  cardType: EmbeddedCard['card_type'],
  cardVersion: number,
  baseVersion: number
): EmbeddedCard {
  return {
    card_id: newId('card'),
    card_type: cardType,
    card_version: cardVersion,
    base_version: baseVersion,
    status: 'active',
  };
}

export function appendUserMessage(messages: ChatMessage[], text: string): ChatMessage[] {
  return [
    ...messages,
    {
      id: newId('usr'),
      role: 'user',
      text,
      created_at: Date.now(),
    },
  ];
}

export function appendAssistantMessage(
  messages: ChatMessage[],
  text: string,
  card?: EmbeddedCard
): ChatMessage[] {
  return [
    ...messages,
    {
      id: newId('msg'),
      role: 'assistant',
      text,
      created_at: Date.now(),
      card,
    },
  ];
}

export function findCardMessage(
  messages: ChatMessage[],
  cardId: string
): ChatMessage | undefined {
  return messages.find((message) => message.card?.card_id === cardId);
}

export function findLatestActiveItineraryMessage(
  messages: ChatMessage[]
): ChatMessage | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const card = messages[index].card;
    if (card?.card_type === 'itinerary' && card.status === 'active') {
      return messages[index];
    }
  }
  return undefined;
}

export function findLatestActiveItineraryCardId(
  messages: ChatMessage[]
): string | undefined {
  return findLatestActiveItineraryMessage(messages)?.card?.card_id;
}

export function hasActiveWaitingCard(messages: ChatMessage[]): boolean {
  return messages.some(
    (message) =>
      message.card &&
      message.card.status === 'active' &&
      message.card.card_type !== 'itinerary'
  );
}

export function invalidateWaitingCards(
  messages: ChatMessage[],
  reason: string
): ChatMessage[] {
  return messages.map((message) => {
    const card = message.card;
    if (!card || card.status !== 'active' || card.card_type === 'itinerary') {
      return message;
    }
    return {
      ...message,
      card: {
        ...card,
        status: 'invalidated',
        invalidated_reason: reason,
      },
    };
  });
}

export function supersedeActiveItineraries(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((message) => {
    const card = message.card;
    if (!card || card.card_type !== 'itinerary' || card.status !== 'active') {
      return message;
    }
    return { ...message, card: { ...card, status: 'superseded' } };
  });
}

export function markCardSubmitted(
  messages: ChatMessage[],
  cardId: string
): ChatMessage[] {
  return messages.map((message) => {
    if (message.card?.card_id !== cardId) return message;
    return { ...message, card: { ...message.card, status: 'submitted' } };
  });
}

export function updateCard(
  messages: ChatMessage[],
  cardId: string,
  updater: (card: EmbeddedCard) => EmbeddedCard
): ChatMessage[] {
  return messages.map((message) => {
    if (message.card?.card_id !== cardId) return message;
    return { ...message, card: updater(message.card) };
  });
}

export function buildItineraryCardData(
  state: ItineraryState,
  catalog: DestinationCatalog,
  report: VerifierReport,
  selectedOption?: OptionItem
): ItineraryCardData {
  const costs = computeTripCostBreakdown(state);
  return {
    destination: catalog.city,
    cover_image: catalog.cover_image,
    days: state.days,
    total_budget: state.constraints_ledger.total_budget || 8000,
    package_cost: costs.committedPackageCost,
    total_cost: costs.totalCost,
    verifier_report: report,
    selected_option: selectedOption,
    prebooked_summary: buildPrebookedSummary(state.constraints_ledger),
  };
}

export function syncActiveItineraryCard(
  messages: ChatMessage[],
  state: ItineraryState,
  report: VerifierReport | undefined,
  cardId?: string
): ChatMessage[] {
  const targetId = cardId || findLatestActiveItineraryCardId(messages);
  if (!targetId) return messages;

  const costs = computeTripCostBreakdown(state);
  const effectiveReport = report || state.last_verifier_result;

  return messages.map((message) => {
    const card = message.card;
    if (card?.card_id !== targetId || !card.itinerary) return message;
    const itinerary: ItineraryCardData = {
      ...card.itinerary,
      days: state.days,
      total_budget: state.constraints_ledger.total_budget || 8000,
      package_cost: costs.committedPackageCost,
      total_cost: costs.totalCost,
      verifier_report: effectiveReport || card.itinerary.verifier_report,
      selected_option: state.selected_option,
      prebooked_summary:
        buildPrebookedSummary(state.constraints_ledger) ||
        card.itinerary.prebooked_summary,
    };
    return { ...message, card: { ...card, itinerary } };
  });
}
