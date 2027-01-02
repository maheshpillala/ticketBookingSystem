// Measure time to first response header. The HTTP span separately measures the full response.
export const responseTimeLogger = (req, res, next) => {
  const start = process.hrtime.bigint();

  const writeHead = res.writeHead;
  res.writeHead = function (...args) {
    if (!this.headersSent) {
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      this.setHeader('X-Response-Time', ms.toFixed(2) + 'ms');
    }
    return writeHead.apply(this, args);
  };
  next();
};
