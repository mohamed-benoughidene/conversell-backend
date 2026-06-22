import { describe, it, expect } from 'vitest';

describe('Prompt Builder utilities', () => {
  describe('truncateMessage', () => {
    function truncateMessage(message: string): string {
      const maxLen = 2000;
      if (message.length <= maxLen) return message;
      return message.slice(0, maxLen) + '...';
    }

    it('returns short messages unchanged', () => {
      expect(truncateMessage('Hello')).toBe('Hello');
    });

    it('truncates long messages', () => {
      const long = 'a'.repeat(3000);
      const result = truncateMessage(long);
      expect(result.length).toBe(2003);
      expect(result.endsWith('...')).toBe(true);
    });

    it('handles empty message', () => {
      expect(truncateMessage('')).toBe('');
    });

    it('preserves messages exactly at boundary', () => {
      const msg = 'a'.repeat(2000);
      expect(truncateMessage(msg)).toBe(msg);
    });
  });

  describe('buildMessages', () => {
    function buildMessages(
      sessionMessages: Array<{ role: string; content: string; thought?: string | null }>,
      userInput: string,
    ) {
      const historyMessages: Array<{ role: 'user' | 'assistant'; content: string }> = [];

      for (const m of sessionMessages) {
        if (m.role === 'visitor') {
          historyMessages.push({ role: 'user', content: m.content });
        } else if (m.role === 'agent') {
          let content = m.content;
          if (m.thought) {
            content = `[Thought: ${m.thought}]\n${content}`;
          }
          historyMessages.push({ role: 'assistant', content });
        }
      }

      historyMessages.push({ role: 'user', content: userInput });
      return historyMessages;
    }

    it('converts visitor messages to user role', () => {
      const result = buildMessages(
        [{ role: 'visitor', content: 'Hello' }],
        'New message',
      );
      expect(result[0].role).toBe('user');
      expect(result[0].content).toBe('Hello');
    });

    it('converts agent messages with thought prefix', () => {
      const result = buildMessages(
        [{ role: 'agent', content: 'Hi there', thought: 'Greet user' }],
        'Question',
      );
      expect(result[0].role).toBe('assistant');
      expect(result[0].content).toContain('[Thought: Greet user]');
      expect(result[0].content).toContain('Hi there');
    });

    it('converts agent messages without thought', () => {
      const result = buildMessages(
        [{ role: 'agent', content: 'Hi there' }],
        'Question',
      );
      expect(result[0].content).toBe('Hi there');
    });

    it('appends user input as last message', () => {
      const result = buildMessages([], 'Final question');
      expect(result).toHaveLength(1);
      expect(result[0].role).toBe('user');
      expect(result[0].content).toBe('Final question');
    });

    it('handles mixed message history', () => {
      const msgs = [
        { role: 'visitor', content: 'Hi' },
        { role: 'agent', content: 'Hello!', thought: 'Friendly' },
        { role: 'visitor', content: 'Need help' },
      ];
      const result = buildMessages(msgs, 'Please help');
      expect(result).toHaveLength(4);
      expect(result[0].role).toBe('user');
      expect(result[1].role).toBe('assistant');
      expect(result[2].role).toBe('user');
      expect(result[3].role).toBe('user');
    });
  });

  describe('buildProbePrompt', () => {
    function buildProbePrompt(
      signalType: string,
      pageUrl: string,
      productContext: any,
      signalContext?: any,
    ): string {
      return `Generate a friendly, natural first message for a visitor on ${pageUrl}.
Signal: ${signalType}
Context: ${JSON.stringify({ signalContext })}`;
    }

    it('includes signal type in prompt', () => {
      const prompt = buildProbePrompt('dwell', 'https://store.com/product/1', {});
      expect(prompt).toContain('dwell');
      expect(prompt).toContain('https://store.com/product/1');
    });

    it('includes signal context when provided', () => {
      const prompt = buildProbePrompt('exitIntent', 'https://store.com', {}, { productName: 'Widget' });
      expect(prompt).toContain('Widget');
    });

    it('handles missing signal context', () => {
      const prompt = buildProbePrompt('dwell', 'https://store.com', {});
      expect(prompt).toContain('Signal: dwell');
      expect(prompt).toContain('https://store.com');
    });
  });
});
