import { ValidationError } from './errors';

export function tcpTarget(value: string) {
  const match = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+):(\d{1,5})$/i.exec(value.trim());
  const port = Number(match?.[2]);
  if (!match || !port || port > 65535) throw new ValidationError('Enter host:port, for example example.com:443');
  if (port === 25) throw new ValidationError('Workers block outbound TCP port 25');
  try {
    const host = new URL('http://' + match[1]).hostname;
    if (!host || host.includes('..') || host.startsWith('.')) throw new Error();
    return { hostname: host.replace(/^\[|\]$/g, ''), port };
  } catch {
    throw new ValidationError('Invalid TCP host');
  }
}

export class Validator {
  static isValidUrl(url: string): boolean {
    if (!url || !url.trim()) return false;
    const target = url.trim();
    try {
      new URL(target);
      return true;
    } catch {
      try {
        new URL(`https://${target}`);
        return true;
      } catch {
        return false;
      }
    }
  }

  static isValidMethod(method: string): boolean {
    return ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD'].includes(method.toUpperCase());
  }

  static validateServiceData(data: {
    name?: string;
    url?: string;
    method?: string;
    timeout?: number;
    expectedStatus?: number;
    checkType?: string;
  }): void {
    if (data.name !== undefined && !data.name.trim()) {
      throw new ValidationError('Service name cannot be empty');
    }

    if (data.checkType === 'tcp') {
      tcpTarget(data.url ?? '');
    } else if (data.checkType === 'node') {
      if (!/^node:[\w-]{1,64}$/.test(data.url ?? '')) throw new ValidationError('Choose a server');
    } else if (data.url !== undefined && !this.isValidUrl(data.url)) {
      throw new ValidationError('Invalid target URL or Host format');
    }

    // DNS services keep the record type (A, AAAA, …) in the method column.
    if (data.method !== undefined && data.checkType !== 'dns' && !this.isValidMethod(data.method)) {
      throw new ValidationError('Invalid HTTP method');
    }

    if (data.timeout !== undefined && (data.timeout <= 0 || data.timeout > 60000)) {
      throw new ValidationError('Timeout must be between 1 and 60000ms');
    }
  }
}
