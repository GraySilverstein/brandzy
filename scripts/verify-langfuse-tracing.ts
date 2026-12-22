/**
 * Offline verification of the Langfuse instrumentation.
 *
 * Starts a fake OTLP/HTTP collector on loopback, points the SDK at it with
 * dummy keys, drives the instrumented code path and inspects the exported
 * spans. No Langfuse account or real key is required, and nothing leaves the
 * machine — this is how tracing is regression-checked without credentials.
 *
 * Usage: npm run verify:tracing
 */
import http from 'node:http';
import zlib from 'node:zlib';

interface Captured {
  url?: string;
  auth?: string;
  type?: string;
  body: string;
}

const received: Captured[] = [];

const collector = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks);
    const encoding = String(req.headers['content-encoding'] || '');
    let body: string;
    try {
      body = encoding.includes('gzip') ? zlib.gunzipSync(raw).toString('utf8') : raw.toString('utf8');
    } catch {
      body = raw.toString('latin1');
    }
    received.push({
      url: req.url,
      auth: req.headers.authorization ? 'present' : 'missing',
      type: `${req.headers['content-type'] || ''} ${encoding}`.trim(),
      body,
    });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });
});

function listen(): Promise<number> {
  return new Promise((resolve) => {
    collector.listen(0, '127.0.0.1', () => {
      const addr = collector.address();
      resolve(typeof addr === 'object' && addr ? addr.port : 0);
    });
  });
}

async function main() {
  const port = await listen();

  // Configured before importing config, which reads the environment on load.
  process.env.NODE_ENV = 'development';
  process.env.LANGFUSE_PUBLIC_KEY = 'pk-lf-local-verify';
  process.env.LANGFUSE_SECRET_KEY = 'sk-lf-local-verify';
  process.env.LANGFUSE_BASE_URL = `http://127.0.0.1:${port}`;
  process.env.LANGFUSE_HOST = `http://127.0.0.1:${port}`;

  const { initLangfuseTracing, flushLangfuseTracing, shutdownLangfuseTracing } = await import(
    '../server/src/observability/langfuse.js'
  );
  const { aiObservabilityService } = await import('../server/src/services/ai-observability.service.js');

  const started = initLangfuseTracing();
  console.log('tracing started:', started);
  if (!started) throw new Error('tracing did not start');

  // Success path: one task with one generation carrying model/usage/cost.
  const result = await aiObservabilityService.traceAiCall(
    { organizationId: 'org_verify_123', kind: 'generateStructured', promptChars: 1234, correlationId: 'corr-abc' },
    async (scope) => {
      const value = await scope.generation(
        async () => ({ text: '{"ok":true}', provider: 'mock' }),
        () => ({
          provider: 'deterministic-mock',
          model: 'gemini-2.5-flash',
          promptTokens: 111,
          completionTokens: 22,
          totalTokens: 133,
          cachedTokens: 5,
          estimatedCostUsd: 0.00042,
        })
      );
      scope.succeed({ status: 'ok', model: 'gemini-2.5-flash' });
      return value;
    }
  );
  console.log('task result:', JSON.stringify(result));

  // Failure path: must record an error generation and rethrow unchanged while
  // keeping the raw message out of telemetry.
  let rethrown = '';
  await aiObservabilityService
    .traceAiCall({ organizationId: 'org_verify_123', kind: 'generateText' }, async (scope) => {
      await scope.generation(
        async () => {
          throw new Error('provider 429 for owner@example.com');
        },
        () => null
      );
      scope.succeed({});
    })
    .catch((e: Error) => {
      rethrown = e.message;
    });
  console.log('error path rethrew:', rethrown);

  await flushLangfuseTracing();
  await new Promise((r) => setTimeout(r, 1500));
  await shutdownLangfuseTracing();

  console.log('requests received:', received.length);
  for (const r of received) {
    console.log('---', r.url, 'auth:', r.auth, 'type:', r.type, 'bytes:', r.body.length);
  }

  const all = received.map((r) => r.body).join('\n');
  const expectations: [string, boolean][] = [
    ['root span name ai-generateStructured', all.includes('ai-generateStructured')],
    ['generation span name generateStructured', all.includes('generateStructured')],
    ['model attribute', all.includes('gemini-2.5-flash')],
    ['token usage details exported', all.includes('usage_details') && all.includes('111') && all.includes('133')],
    ['tag brandzy', all.includes('brandzy')],
    ['tag ai-generateStructured', all.includes('ai-generateStructured')],
    ['user id (tenant)', all.includes('org_verify_123')],
    ['correlation id metadata', all.includes('corr-abc')],
    ['correlation id as session', all.includes('session.id') || all.includes('sessionId')],
    ['redacted error status message', all.includes('provider 429 for [redacted-email]')],
    ['raw email never exported', !all.includes('owner@example.com')],
    ['caller still sees the raw error', rethrown === 'provider 429 for owner@example.com'],
  ];

  // Attribute names are printed for the audit trail; values stay out of the
  // log except where an expectation above already asserts them.
  const keys = [...new Set([...all.matchAll(/"key":"([^"]+)"/g)].map((m) => m[1]))].sort();
  console.log('attribute keys:', keys.join(', '));
  const sessionMatch = all.match(/"key":"(session\.id)","value":\{"stringValue":"([^"]*)"/);
  if (sessionMatch) console.log('session.id value:', sessionMatch[2]);

  let failures = 0;
  for (const [label, ok] of expectations) {
    if (!ok) failures += 1;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  }

  collector.close();
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('verification failed:', err);
  collector.close();
  process.exit(1);
});
