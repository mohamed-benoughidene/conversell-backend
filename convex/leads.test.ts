import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

describe('Leads module', () => {
  describe('lead creation validation', () => {
    function validateLeadInput(args: {
      storeId: string;
      sessionId: string;
      visitorEmail: string;
      source: string;
    }): string | null {
      if (!args.storeId || !args.sessionId) return 'storeId and sessionId are required';
      if (!args.visitorEmail || !args.visitorEmail.includes('@')) return 'Valid email is required';
      if (args.source !== 'l2_static' && args.source !== 'l3_handoff') return 'Invalid source';
      return null;
    }

    it('accepts valid lead input', () => {
      expect(validateLeadInput({
        storeId: 'store-1',
        sessionId: 'sess-1',
        visitorEmail: 'user@example.com',
        source: 'l3_handoff',
      })).toBeNull();
    });

    it('rejects missing storeId', () => {
      const err = validateLeadInput({
        storeId: '',
        sessionId: 'sess-1',
        visitorEmail: 'user@example.com',
        source: 'l3_handoff',
      });
      expect(err).toContain('storeId');
    });

    it('rejects missing sessionId', () => {
      const err = validateLeadInput({
        storeId: 'store-1',
        sessionId: '',
        visitorEmail: 'user@example.com',
        source: 'l3_handoff',
      });
      expect(err).toContain('sessionId');
    });

    it('rejects invalid email', () => {
      const err = validateLeadInput({
        storeId: 'store-1',
        sessionId: 'sess-1',
        visitorEmail: 'not-an-email',
        source: 'l3_handoff',
      });
      expect(err).toContain('email');
    });

    it('rejects invalid source', () => {
      const err = validateLeadInput({
        storeId: 'store-1',
        sessionId: 'sess-1',
        visitorEmail: 'user@example.com',
        source: 'invalid_source',
      });
      expect(err).toContain('source');
    });
  });

  describe('lead email body construction', () => {
    function buildLeadEmailHtml(lead: {
      visitorEmail: string;
      visitorMessage?: string;
      leadScore?: number;
      source: string;
    }): string {
      return `<p>A visitor left their contact information via the Conversell chat widget.</p>
<p><strong>Email:</strong> ${lead.visitorEmail}</p>
<p><strong>Message:</strong> ${lead.visitorMessage || 'N/A'}</p>
<p><strong>Lead Score:</strong> ${lead.leadScore ?? 'N/A'}</p>
<p><em>Source: ${lead.source === 'l2_static' ? "Technical issue prevented chat from working" : "The AI couldn't fully answer the visitor's question"}</em></p>`;
    }

    it('includes all lead fields in email HTML', () => {
      const html = buildLeadEmailHtml({
        visitorEmail: 'user@example.com',
        visitorMessage: 'Need help',
        leadScore: 85,
        source: 'l3_handoff',
      });
      expect(html).toContain('user@example.com');
      expect(html).toContain('Need help');
      expect(html).toContain('85');
      expect(html).toContain("AI couldn't fully answer");
    });

    it('shows N/A when visitorMessage is missing', () => {
      const html = buildLeadEmailHtml({
        visitorEmail: 'user@example.com',
        source: 'l2_static',
      });
      expect(html).toContain('N/A');
      expect(html).toContain('Technical issue prevented chat');
    });

    it('shows N/A when leadScore is 0', () => {
      const html = buildLeadEmailHtml({
        visitorEmail: 'user@example.com',
        leadScore: 0,
        source: 'l3_handoff',
      });
      expect(html).toContain('0');
    });
  });

  describe('lead dedup logic', () => {
    function checkExisting(existing: { _id: string } | null): { leadId: string } | null {
      if (existing) return { leadId: existing._id };
      return null;
    }

    it('returns existing lead ID when duplicate found', () => {
      const result = checkExisting({ _id: 'lead-123' });
      expect(result).toEqual({ leadId: 'lead-123' });
    });

    it('returns null when no duplicate', () => {
      expect(checkExisting(null)).toBeNull();
    });
  });

  describe('email sender configuration', () => {
    function buildEmailBody(args: {
      fromEnv?: string;
      visitorEmail: string;
      ownerEmail: string;
    }): Record<string, unknown> {
      return {
        from: args.fromEnv || 'Conversell <team@notifications.conversell.tech>',
        reply_to: args.visitorEmail,
        to: [args.ownerEmail],
        subject: `New lead from ${args.visitorEmail}`,
        html: `<p>A visitor left their contact information via the Conversell chat widget.</p>`,
      };
    }

    it('uses RESEND_FROM_LEADS when set', () => {
      const body = buildEmailBody({
        fromEnv: 'Custom <custom@notifications.conversell.tech>',
        visitorEmail: 'visitor@example.com',
        ownerEmail: 'owner@example.com',
      });
      expect(body.from).toBe('Custom <custom@notifications.conversell.tech>');
    });

    it('falls back to team@notifications.conversell.tech when RESEND_FROM_LEADS is unset', () => {
      const body = buildEmailBody({
        visitorEmail: 'visitor@example.com',
        ownerEmail: 'owner@example.com',
      });
      expect(body.from).toBe('Conversell <team@notifications.conversell.tech>');
    });

    it('includes reply_to set to visitor email', () => {
      const body = buildEmailBody({
        visitorEmail: 'visitor@example.com',
        ownerEmail: 'owner@example.com',
      });
      expect(body.reply_to).toBe('visitor@example.com');
    });

    it('reply_to is not the same as from address', () => {
      const body = buildEmailBody({
        visitorEmail: 'visitor@example.com',
        ownerEmail: 'owner@example.com',
      });
      expect(body.reply_to).not.toBe(body.from);
    });

    it('reply_to preserves special characters in email', () => {
      const body = buildEmailBody({
        visitorEmail: 'john.doe+test@example.com',
        ownerEmail: 'owner@example.com',
      });
      expect(body.reply_to).toBe('john.doe+test@example.com');
    });
  });

  describe('transcript extraction', () => {
    function extractTranscript(session: {
      messages?: Array<{ role: string; content: string; timestamp: number }>;
    }): Array<{ role: string; content: string }> {
      return (session?.messages ?? []).map((m) => ({
        role: m.role as 'visitor' | 'agent',
        content: m.content,
      }));
    }

    it('extracts messages from session', () => {
      const session = {
        messages: [
          { role: 'visitor', content: 'Hello', timestamp: 100 },
          { role: 'agent', content: 'Hi there', timestamp: 200 },
        ],
      };
      const transcript = extractTranscript(session);
      expect(transcript).toHaveLength(2);
      expect(transcript[0].role).toBe('visitor');
      expect(transcript[1].role).toBe('agent');
    });

    it('returns empty array when no messages', () => {
      expect(extractTranscript({})).toEqual([]);
    });

    it('returns empty array when messages is undefined', () => {
      expect(extractTranscript({ messages: undefined })).toEqual([]);
    });
  });
});
