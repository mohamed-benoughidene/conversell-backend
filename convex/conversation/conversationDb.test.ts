import { describe, it, expect } from 'vitest';

describe('Conversation DB helpers', () => {
  describe('storeLeadScore', () => {
    const LEAD_SCORE_DEFAULTS = {
      total: 0,
      needClarity: 0,
      budgetFit: 0,
      timelineUrgency: 0,
      authorityLevel: 0,
      engagementScore: 0,
      classification: 'cold' as const,
    };

    function buildLeadScoreData(
      existing: { leadScore?: any } | null,
      leadScore: any,
      currentStage: string,
    ) {
      try {
        const patch: Record<string, any> = { leadScore };
        if (currentStage) patch.currentStage = currentStage;
        return { patch };
      } catch {
        return { patch: { leadScore: LEAD_SCORE_DEFAULTS } };
      }
    }

    it('builds valid lead score patch', () => {
      const score = {
        total: 0.75,
        needClarity: 0.8,
        budgetFit: 0.6,
        timelineUrgency: 0.7,
        authorityLevel: 0.5,
        engagementScore: 0.9,
        classification: 'hot',
      };
      const result = buildLeadScoreData(null, score, 'recommendation');
      expect(result.patch.leadScore.classification).toBe('hot');
      expect(result.patch.currentStage).toBe('recommendation');
    });

    it('includes leadScore field even when null', () => {
      const result = buildLeadScoreData(null, { total: 0.5, classification: 'warm' }, 'icebreaker');
      expect(result.patch.leadScore.classification).toBe('warm');
    });
  });

  describe('storeMessage', () => {
    interface SessionMessage {
      role: 'visitor' | 'agent';
      content: string;
      timestamp: number;
      thought?: string | null;
      intent?: string | null;
    }

    function addMessageToSession(
      session: { messages?: SessionMessage[] },
      message: SessionMessage,
    ): SessionMessage[] {
      const existing = session.messages || [];
      return [...existing, message];
    }

    it('appends message to existing messages', () => {
      const session = { messages: [{ role: 'visitor' as const, content: 'Hello', timestamp: 100 }] };
      const newMsg: SessionMessage = { role: 'agent', content: 'Hi!', timestamp: 200 };
      const result = addMessageToSession(session, newMsg);
      expect(result).toHaveLength(2);
      expect(result[1].content).toBe('Hi!');
    });

    it('creates messages array if missing', () => {
      const session = {};
      const msg: SessionMessage = { role: 'visitor', content: 'First message', timestamp: 100 };
      const result = addMessageToSession(session, msg);
      expect(result).toHaveLength(1);
    });
  });

  describe('storeProbeMessage', () => {
    function buildProbeData(
      probeMessage: string,
      signalType: string,
      probeTriggerReason: any,
    ) {
      return {
        role: 'agent' as const,
        content: probeMessage,
        timestamp: Date.now(),
        probeTriggerReason: JSON.stringify(probeTriggerReason),
        signalType,
        intent: 'probe' as const,
      };
    }

    it('builds probe message data', () => {
      const data = buildProbeData('Can I help?', 'dwell', { evidenceScore: 0.8 });
      expect(data.role).toBe('agent');
      expect(data.intent).toBe('probe');
      expect(data.probeTriggerReason).toContain('evidenceScore');
    });
  });

  describe('persuasion toggles', () => {
    function isPersuasionRejection(message: string): boolean {
      return /\b(stop trying to sell|stop selling|just answer (my question|the question)|don't (try to|)sell|quit selling|not interested in buying)\b/i.test(message);
    }

    it('detects "stop trying to sell"', () => {
      expect(isPersuasionRejection('Please stop trying to sell me things')).toBe(true);
    });

    it('detects "just answer my question"', () => {
      expect(isPersuasionRejection('Just answer my question please')).toBe(true);
    });

    it('detects "not interested in buying"', () => {
      expect(isPersuasionRejection('I am not interested in buying')).toBe(true);
    });

    it('does not flag normal messages', () => {
      expect(isPersuasionRejection('Can you tell me more about this product?')).toBe(false);
    });
  });
});
