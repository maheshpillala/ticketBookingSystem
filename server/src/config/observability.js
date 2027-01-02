import { AsyncLocalStorage } from 'node:async_hooks';
export const requestActor = new AsyncLocalStorage();
import { resourceFromAttributes } from '@opentelemetry/resources';
import pino from 'pino';
import { Counter, Histogram, Gauge, register, collectDefaultMetrics } from 'prom-client';
import { trace, context, propagation, SpanStatusCode, ROOT_CONTEXT } from '@opentelemetry/api';
import { NodeTracerProvider, BatchSpanProcessor } from '@opentelemetry/sdk-trace-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';

const enabled = Boolean(process.env.OTEL_EXPORTER_OTLP_ENDPOINT);
export const provider = new NodeTracerProvider({
  resource: resourceFromAttributes({
    'service.name': process.env.OTEL_SERVICE_NAME || 'showtime',
    'service.instance.id': process.env.INSTANCE_ID || 'local',
  }),
  spanProcessors: enabled ? [new BatchSpanProcessor(new OTLPTraceExporter())] : [],
});
provider.register();
const tracer = trace.getTracer('showtime');
// Best-effort log forwarding uses a bounded buffer. A monitoring outage
// cannot stall checkout. Stdout remains available if the buffer fills.
const streams = [{ stream: process.stdout }];
if (process.env.LOKI_URL) {
  const batch = [];
  streams.push({
    stream: {
      write(line) {
        if (batch.length < 500) batch.push([String(Date.now()) + '000000', line.trim()]);
      },
    },
  });
  setInterval(async () => {
    if (!batch.length) return;
    const payload = {
      streams: [
        {
          stream: { app: 'showtime', instance: process.env.INSTANCE_ID || 'local' },
          values: batch.splice(0),
        },
      ],
    };
    await fetch(process.env.LOKI_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(1500),
    }).catch(() => {});
  }, 2000).unref();
}
export const log = pino(
  {
    base: { instance: process.env.INSTANCE_ID || 'local' },
    redact: ['password', 'authorization', 'token'],
  },
  pino.multistream(streams),
);
collectDefaultMetrics();
const latency = new Histogram({
  name: 'showtime_http_seconds',
  help: 'HTTP latency',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10],
});
export const events = new Counter({
  name: 'showtime_events_total',
  help: 'Booking, payment, cache and queue outcomes',
  labelNames: ['event'],
});
export const sockets = new Gauge({ name: 'showtime_sockets', help: 'Connected Socket.IO clients' });
export const traceId = () => trace.getActiveSpan()?.spanContext().traceId;
export function carrier() {
  const headers = {};
  propagation.inject(context.active(), headers);
  return headers;
}
export function span(name, work, headers) {
  const parent = headers ? propagation.extract(ROOT_CONTEXT, headers) : context.active();
  return tracer.startActiveSpan(name, {}, parent, async (s) => {
    try {
      return await work();
    } catch (e) {
      s.setStatus({ code: SpanStatusCode.ERROR });
      throw e;
    } finally {
      s.end();
    }
  });
}
// Only route templates become metric labels. User IDs, tokens, search strings
// and arbitrary paths must never create unbounded time series.
export function observe(req, res, next) {
  tracer.startActiveSpan('http.request', (s) => {
    const id = traceId(),
      start = performance.now();
    res.setHeader('X-Trace-Id', id);
    res.once('close', () => {
      const route = req.route?.path || 'unmatched',
        status = res.writableFinished ? res.statusCode : 499;
      const seconds = (performance.now() - start) / 1000;
      latency.observe({ method: req.method, route, status }, seconds);
      if (!req.path.startsWith('/health'))
        log.info(
          { traceId: id, method: req.method, route, status, ms: Math.round(seconds * 1000) },
          'HTTP',
        );
      s.updateName(req.method + ' ' + route);
      s.setAttribute('http.response.status_code', status);
      if (status >= 500) s.setStatus({ code: SpanStatusCode.ERROR });
      s.end();
    });
    requestActor.run(new Map(), next);
  });
}
export async function metrics(req, res, next) {
  try {
    res.type(register.contentType).send(await register.metrics());
  } catch (error) {
    next(error);
  }
}
export { Gauge };
