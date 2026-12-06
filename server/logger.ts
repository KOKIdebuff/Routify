const isProduction = process.env.NODE_ENV === 'production';

function stamp(): string {
  return new Date().toISOString();
}

export function logInfo(message: string, meta?: Record<string, unknown>): void {
  if (isProduction) {
    console.info(JSON.stringify({ level: 'info', time: stamp(), message, ...meta }));
    return;
  }
  const suffix = meta && Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : '';
  console.info(`[${stamp()}] INFO ${message}${suffix}`);
}

export function logError(message: string, meta?: Record<string, unknown>): void {
  if (isProduction) {
    console.error(JSON.stringify({ level: 'error', time: stamp(), message, ...meta }));
    return;
  }
  const suffix = meta && Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : '';
  console.error(`[${stamp()}] ERROR ${message}${suffix}`);
}
