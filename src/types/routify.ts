export type ItineraryStatus =
  | 'COLLECTING'
  | 'PLANNING'
  | 'SELECTING'
  | 'READY'
  | 'BLOCKED';

export type HotelTier = 'economy' | 'comfort' | 'luxury';
export type TravelPace = 'relaxed' | 'balanced' | 'compact';

export interface PrebookedFlightAnchor {
  enabled: boolean;
  arrival_time: string;
  departure_time: string;
  cost?: number;
}

export interface PrebookedHotelAnchor {
  enabled: boolean;
  district: string;
  cost_total?: number;
}

export interface PrebookedAnchors {
  flight?: PrebookedFlightAnchor;
  hotel?: PrebookedHotelAnchor;
}

export interface ConstraintsLedger {
  origin?: string;
  destination?: string;
  date_range?: [string, string];
  travelers?: number;
  total_budget?: number;
  dietary_restrictions: string[];
  custom_hard_rules: string[];
  hotel_tier?: HotelTier;
  pace?: TravelPace;
  prebooked?: PrebookedAnchors;
}

export type NodeCategory = 'flight' | 'hotel' | 'sight' | 'dining';

export interface ItineraryNode {
  node_id: string;
  title: string;
  category: NodeCategory;
  district: string;
  start_time: string; // HH:mm
  end_time: string;   // HH:mm
  open_hours?: [string, string];
  closed_weekdays?: number[]; // 0 = Sun, 1 = Mon ... 6 = Sat
  transit_minutes: number;
  cost: number; // total cost for current travelers
  dietary_tags?: string[]; // e.g., ['non-spicy', 'halal-friendly', 'vegetarian-friendly'] or ['spicy']
  description: string;
  is_pinned: boolean;
  is_just_updated?: boolean;
}

export interface DayPlan {
  day_index: number;
  date: string; // YYYY-MM-DD
  weekday_label: string; // e.g. '周一'
  weekday_num: number; // 0-6
  theme: string;
  nodes: ItineraryNode[];
}

export interface VerifierViolation {
  rule_id: string; // R01..R20
  rule_type: 'hours' | 'transit' | 'budget' | 'constraint';
  node_id?: string;
  day_index?: number;
  conflict_window?: string;
  detail: string;
}

export interface VerifierReport {
  passed: boolean;
  passed_count: number;
  total_rules: number;
  violations: VerifierViolation[];
}

export type OptionCompareMode = 'bundle' | 'hotel_only' | 'flight_only';

export interface OptionItem {
  id: string;
  mode?: OptionCompareMode;
  title: string;
  subtitle: string;
  flight_summary: string;
  hotel_summary: string;
  hotel_tier: HotelTier;
  total_price: number;
  arrival_time?: string;
  departure_time?: string;
  match_reason: string;
  highlights: string[];
}

export interface ConflictOption {
  id: string;
  label: string;
  apply_patch: Partial<ConstraintsLedger>;
  memory_action: 'keep_new' | 'keep_memory';
}

export interface ConflictPromptData {
  conflict_id: string;
  slot_key: string;
  summary: string;
  memory_content: string;
  current_request: string;
  options: [ConflictOption, ConflictOption];
}

export interface BlockedResolutionAction {
  id: string;
  label: string;
  description: string;
  patch_type: 'shift_closed_day' | 'increase_budget' | 'downgrade_package' | 'relax_dietary' | 'unpin_conflict';
  patch_value?: number | string;
}

export interface BlockedResolutionData {
  conflict_title: string;
  conflict_reason: string;
  rule_id: string;
  resolutions: [BlockedResolutionAction, BlockedResolutionAction];
}

export type CardType =
  | 'trip_param'
  | 'conflict_confirm'
  | 'option_compare'
  | 'itinerary'
  | 'blocked_resolve';

export type CardStatus = 'active' | 'submitted' | 'invalidated' | 'superseded';

export interface TripParamCardData {
  initial_ledger: ConstraintsLedger;
  submitted_ledger?: ConstraintsLedger;
  missing_fields: string[];
}

export interface OptionCompareCardData {
  mode: OptionCompareMode;
  destination: string;
  locked_context_note?: string;
  options: OptionItem[];
  selected_option_id?: string;
}

export interface ItineraryCardData {
  destination: string;
  cover_image?: string;
  days: DayPlan[];
  total_budget: number;
  package_cost: number;
  total_cost: number;
  verifier_report: VerifierReport;
  selected_option?: OptionItem;
  prebooked_summary?: string;
}

export interface EmbeddedCard {
  card_id: string;
  card_type: CardType;
  card_version: number;
  base_version: number;
  status: CardStatus;
  invalidated_reason?: string;
  trip_param?: TripParamCardData;
  conflict_confirm?: ConflictPromptData;
  option_compare?: OptionCompareCardData;
  itinerary?: ItineraryCardData;
  blocked_resolve?: BlockedResolutionData;
}

export interface StreamingStage {
  id: string;
  label: string;
  status: 'pending' | 'active' | 'done';
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  streaming_stages?: StreamingStage[];
  is_streaming?: boolean;
  card?: EmbeddedCard;
  created_at: number;
}

export interface MemoryAtom {
  id: string;
  user_id: string;
  memory_type: 'semantic' | 'episodic';
  scope: string; // 'global' | 'dest:北京' | etc.
  slot_key: string;
  label: string;
  content: string;
  value: string;
  confidence: number;
  status: 'active' | 'superseded' | 'conflicted';
  valid_until?: string;
  updated_at: string;
}

export interface ItineraryState {
  session_id: string;
  version: number; // OCC version
  fencing_token: number; // Drift guard token
  status: ItineraryStatus;
  memory_snapshot_id: string;
  scope_hash: string;
  constraints_ledger: ConstraintsLedger;
  selected_option?: OptionItem;
  days: DayPlan[];
  last_verifier_result?: VerifierReport;
  resolved_conflicts: string[];
}

export interface CardActionPayload {
  action_id: string;
  session_id: string;
  card_id: string;
  card_type: CardType;
  card_version: number;
  base_version: number;
  payload: Record<string, unknown>;
}

export interface SwapCandidateOption {
  candidate_id: string;
  spot_id: string;
  node: ItineraryNode;
  cost_delta: number;
  transit_delta: number;
  causes_shift: boolean;
  has_budget_overrun: boolean;
  impact_note?: string;
}

export interface UndoEntry {
  id: string;
  summary_text: string;
  remaining_budget: number;
  total_budget: number;
  state_snapshot: ItineraryState;
  messages_snapshot: ChatMessage[];
  created_at: number;
}

export interface PendingDryRunPreview {
  preview_id: string;
  card_id: string;
  day_index: number;
  node_id: string;
  requested_title: string;
  impact_summary: string;
  commit_summary: string;
  proposed_state: ItineraryState;
  proposed_report: VerifierReport;
  blocked_data?: BlockedResolutionData;
}

export interface TripDraft {
  id: string;
  updated_at: number;
  state: ItineraryState;
  messages: ChatMessage[];
  undo_stack?: UndoEntry[];
}

export interface TripDraftSummary {
  id: string;
  title: string;
  subtitle: string;
  status_label: string;
  updated_at: number;
  is_empty: boolean;
}
