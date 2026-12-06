import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  actionId,
  bootstrap,
  createTestServer,
  latestActiveCard,
  latestCard,
  request,
  type TestServer,
} from './helpers';

describe('end-to-end planning journey', () => {
  let server: TestServer;

  beforeEach(async () => {
    server = await createTestServer();
  });

  afterEach(async () => {
    await server.close();
  });

  it('turns one natural-language sentence into a verified itinerary', async () => {
    const start = await bootstrap(server);
    const prompt = await request(server, 'POST', `/api/drafts/${start.active_draft_id}/messages`, {
      action_id: actionId(),
      expected_version: start.draft.state.version,
      text: '从上海去成都，玩4天，2人，预算8000',
    });

    expect(prompt.status).toBe(200);
    expect(prompt.body.draft.state.status).toBe('SELECTING');
    expect(prompt.body.draft.state.version).toBe(2);
    const optionCard = latestActiveCard(prompt.body, 'option_compare');
    expect(optionCard).toBeDefined();
    expect(optionCard?.option_compare?.options).toHaveLength(3);

    const locked = await request(
      server,
      'POST',
      `/api/drafts/${start.active_draft_id}/cards/option-compare`,
      {
        action_id: actionId(),
        expected_version: prompt.body.draft.state.version,
        card_id: optionCard!.card_id,
        card_version: optionCard!.card_version,
        option_id: 'cd-pkg-comfort',
      }
    );

    expect(locked.status).toBe(200);
    expect(locked.body.draft.state.status).toBe('READY');
    expect(locked.body.draft.undo_stack).toEqual([]);

    const itinerary = latestActiveCard(locked.body, 'itinerary');
    expect(itinerary).toBeDefined();
    expect(itinerary?.itinerary?.verifier_report.total_rules).toBe(20);
    expect(itinerary?.itinerary?.verifier_report.passed).toBe(true);
    expect(itinerary?.itinerary?.destination).toBe('成都');
    expect(itinerary?.itinerary?.days).toHaveLength(4);
    expect(itinerary?.itinerary?.days.map((day) => day.date)).toEqual([
      '2026-10-01',
      '2026-10-02',
      '2026-10-03',
      '2026-10-04',
    ]);
    expect(itinerary?.itinerary?.days.map((day) => day.weekday_label)).toEqual([
      '周四',
      '周五',
      '周六',
      '周日',
    ]);
    expect(itinerary?.itinerary?.total_cost).toBeGreaterThan(0);
    expect(itinerary?.itinerary?.days).toEqual(locked.body.draft.state.days);
    expect(itinerary?.itinerary?.verifier_report).toEqual(
      locked.body.draft.state.last_verifier_result
    );
  });

  it('collects missing trip parameters and then continues the flow', async () => {
    const start = await bootstrap(server);
    const incomplete = await request(
      server,
      'POST',
      `/api/drafts/${start.active_draft_id}/messages`,
      {
        action_id: actionId(),
        expected_version: 1,
        text: '我想去北京',
      }
    );
    expect(incomplete.status).toBe(200);
    const tripParam = latestActiveCard(incomplete.body, 'trip_param');
    expect(tripParam).toBeDefined();
    expect(tripParam?.trip_param?.missing_fields).toEqual(
      expect.arrayContaining(['origin', 'date_range', 'travelers', 'total_budget'])
    );

    const submitted = await request(
      server,
      'POST',
      `/api/drafts/${start.active_draft_id}/cards/trip-param`,
      {
        action_id: actionId(),
        expected_version: incomplete.body.draft.state.version,
        card_id: tripParam!.card_id,
        card_version: tripParam!.card_version,
        ledger: {
          origin: '上海',
          destination: '北京',
          date_range: ['2026-10-01', '2026-10-04'],
          travelers: 2,
          total_budget: 8000,
          dietary_restrictions: [],
          custom_hard_rules: [],
          hotel_tier: 'economy',
        },
      }
    );
    expect(submitted.status).toBe(200);
    expect(latestActiveCard(submitted.body, 'option_compare')).toBeDefined();
    expect(submitted.body.draft.state.status).toBe('SELECTING');
  });

  it('detects and resolves a remembered-preference conflict', async () => {
    const start = await bootstrap(server);
    const prompted = await request(
      server,
      'POST',
      `/api/drafts/${start.active_draft_id}/messages`,
      {
        action_id: actionId(),
        expected_version: 1,
        text: '从上海去北京，玩4天，2人，预算8000，住好点',
      }
    );
    expect(prompted.status).toBe(200);
    const conflictCard = latestActiveCard(prompted.body, 'conflict_confirm');
    expect(conflictCard).toBeDefined();
    expect(conflictCard?.conflict_confirm?.slot_key).toBe('hotel_tier');
    expect(conflictCard?.conflict_confirm?.options).toHaveLength(2);

    const resolved = await request(
      server,
      'POST',
      `/api/drafts/${start.active_draft_id}/cards/conflict-confirm`,
      {
        action_id: actionId(),
        expected_version: prompted.body.draft.state.version,
        card_id: conflictCard!.card_id,
        option_id: 'opt-keep-comfort',
      }
    );
    expect(resolved.status).toBe(200);
    expect(resolved.body.draft.state.resolved_conflicts).toContain(
      'conflict-hotel-tier'
    );
    expect(resolved.body.memories.find((memory) => memory.slot_key === 'hotel_tier')?.content).toContain(
      '近期确认偏好'
    );
    expect(latestActiveCard(resolved.body, 'option_compare')).toBeDefined();
    expect(latestCard(resolved.body, 'conflict_confirm')?.status).toBe('submitted');
  });
});
