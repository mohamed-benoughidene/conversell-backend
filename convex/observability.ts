"use node";

let _initialized = false;

export async function initLangfuse(): Promise<void> {
  if (_initialized) return;
  try {
    const { NodeSDK } = await import('@opentelemetry/sdk-node');
    const { LangfuseSpanProcessor } = await import('@langfuse/otel');

    const sdk = new NodeSDK({
      spanProcessors: [
        new LangfuseSpanProcessor({
          publicKey: process.env.LANGFUSE_PUBLIC_KEY,
          secretKey: process.env.LANGFUSE_SECRET_KEY,
          baseUrl: process.env.LANGFUSE_BASE_URL || 'https://cloud.langfuse.com',
          environment: process.env.SENTRY_ENVIRONMENT || 'development',
          exportMode: 'immediate',
        }),
      ],
    });

    sdk.start();
    _initialized = true;
  } catch (err) {
    console.warn('[Langfuse] Initialization failed:', err);
  }
}
