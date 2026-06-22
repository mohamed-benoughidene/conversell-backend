import { sanitize } from './lib/sanitize';

export interface SentryEventPayload {
  event_id: string;
  timestamp: string;
  platform: 'javascript';
  level: 'error' | 'warning' | 'info';
  environment?: string;
  release?: string;
  transaction?: string;
  exception: {
    values: Array<{
      type: string;
      value: string;
      stacktrace?: {
        frames: Array<{
          filename?: string;
          function?: string;
          lineno?: number;
          colno?: number;
          context_line?: string;
        }>;
      };
      mechanism?: {
        type: 'generic' | 'instrument';
        handled: boolean;
      };
    }>;
  };
  tags: Record<string, string | undefined>;
  contexts?: {
    runtime?: {
      name: 'convex';
      version?: string;
    };
  };
  extra?: Record<string, unknown>;
}

export function buildSentryEnvelope(event: SentryEventPayload): string {
  const envelopeHeader = JSON.stringify({
    event_id: event.event_id,
    dsn: process.env.SENTRY_DSN,
  });
  const itemPayload = JSON.stringify(event);
  const itemHeader = JSON.stringify({
    type: 'event',
    length: new TextEncoder().encode(itemPayload).length,
    content_type: 'application/json',
  });
  return `${envelopeHeader}\n${itemHeader}\n${itemPayload}\n`;
}

function parseDsn(dsn: string): { projectId: string } | null {
  const match = dsn.match(/(\d+)\/?$/);
  if (!match) return null;
  return { projectId: match[1] };
}

export async function reportErrorToSentry(
  err: Error,
  metadata: { functionName: string; storeId?: string; sessionId?: string; handled?: boolean; fallbackLevel?: string },
): Promise<void> {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return;

  const parsed = parseDsn(dsn);
  if (!parsed) return;

  const event: SentryEventPayload = {
    event_id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    platform: 'javascript',
    level: 'error',
    environment: process.env.SENTRY_ENVIRONMENT || 'development',
    transaction: metadata.functionName,
    exception: {
      values: [
        {
          type: err.name,
          value: sanitize(err.message),
          mechanism: {
            type: 'generic',
            handled: metadata.handled ?? false,
          },
        },
      ],
    },
    tags: {
      function: metadata.functionName,
      storeId: metadata.storeId,
      sessionId: metadata.sessionId,
      environment: process.env.SENTRY_ENVIRONMENT,
    },
    contexts: {
      runtime: { name: 'convex' },
    },
  };

  if (metadata.fallbackLevel) {
    event.tags['fallback.level'] = metadata.fallbackLevel;
  }

  const envelope = buildSentryEnvelope(event);
  try {
    await fetch(`https://sentry.io/api/${parsed.projectId}/envelope/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-sentry-envelope' },
      body: envelope,
    });
  } catch {
    // Fire-and-forget — Sentry failures never block
  }
}
