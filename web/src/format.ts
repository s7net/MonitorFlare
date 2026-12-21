export const locale = 'en-US';
export const num = (n: number) => n.toLocaleString(locale);
export const ms = (n: number) => `${n} ms`;
export const percent = (n: number) => `${n.toFixed(2)}%`;
export const phrases = {
  servicesDown: (down: number, total: number) => `${down} of ${total} ${total === 1 ? 'service' : 'services'} down`,
  lastChecked: (ago: string) => `Last checked ${ago}`,
  peak: (value: number) => `Peak ${value} ms`,
  range: (from: string, to: string) => `${from} – ${to}`,
  ago: (amount: number, unit: 's' | 'm' | 'h' | 'd') => `${amount}${unit} ago`,
};
