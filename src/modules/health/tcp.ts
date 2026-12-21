import { connect } from 'cloudflare:sockets';
import { tcpTarget } from '@/shared/validation';

export async function checkTcp(target: string, timeout: number) {
  const address = tcpTarget(target);
  const started = Date.now();
  let socket: ReturnType<typeof connect> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  try {
    socket = connect(address);
    void socket.closed.catch(() => {});
    await Promise.race([
      socket.opened,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new Error('Timeout'));
        }, timeout);
      }),
    ]);
    return { isHealthy: true, responseTime: Date.now() - started };
  } catch (err) {
    if (err instanceof Error && err.message.includes('Too many subrequests')) {
      return { isHealthy: false, responseTime: Date.now() - started, error: 'Too many subrequests by single Worker invocation' };
    }
    return { isHealthy: false, responseTime: Date.now() - started,
      error: timedOut ? 'TCP connection timed out' : 'TCP connection failed or blocked by Worker network policy' };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    void socket?.close().catch(() => {});
  }
}
