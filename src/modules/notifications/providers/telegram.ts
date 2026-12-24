export interface AlertCard {
  /** The first line, with its own emoji. */
  title: string;
  error?: string;
  url?: string;
  statusCode?: number;
  responseTime?: number;
  checkType?: string;
  region?: string;
  brand?: string;
  at?: Date;
}

const esc = (v: unknown) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function faDuration(minutes: number): string {
  const fa = (n: number) => n.toLocaleString('fa-IR');
  const parts = [[Math.floor(minutes / 1440), 'روز'], [Math.floor(minutes / 60) % 24, 'ساعت'], [minutes % 60, 'دقیقه']] as const;
  return parts.filter(([n]) => n > 0).map(([n, unit]) => `${fa(n)} ${unit}`).join(' و ') || 'کمتر از یک دقیقه';
}

/** A Telegram rich message (Bot API sendRichMessage), in its HTML style. */
export function alertHtml(card: AlertCard): string {
  const at = card.at ?? new Date();
  const time = at.toLocaleString('fa-IR', { timeZone: 'Asia/Tehran', dateStyle: 'medium', timeStyle: 'short' });
  const rows = [
    ['آدرس', card.url && `<code>${esc(card.url)}</code>`],
    ['کد پاسخ', card.statusCode && `<code>${esc(card.statusCode)}</code>`],
    ['زمان پاسخ', card.responseTime && `${card.responseTime.toLocaleString('fa-IR')} میلی‌ثانیه`],
    ['نوع بررسی', card.checkType && esc([card.checkType, card.region].filter(Boolean).join(' · '))],
    // Shown in the reader's own time zone.
    ['زمان', `<tg-time unix="${Math.floor(+at / 1000)}" format="wDT">${esc(time)}</tg-time>`],
  ].filter(([, value]) => value);
  return `<h3>${esc(card.title)}</h3>`
    + (card.error ? `<blockquote>${esc(card.error)}</blockquote>` : '')
    + `<table striped compact>${rows.map(([name, value]) => `<tr><td>${name}</td><td>${value}</td></tr>`).join('')}</table>`
    + (card.brand ? `<footer>${esc(card.brand)}</footer>` : '');
}

export class TelegramProvider {
  /** With a card it goes out as a rich message; `message` is what is sent when Telegram does not accept that. */
  static async sendMessage(
    botToken: string,
    chatId: string,
    message: string,
    baseUrl?: string,
    serviceId?: string,
    serviceUrl?: string,
    card?: AlertCard
  ): Promise<void> {
    const rows: { text: string; url: string }[][] = [];
    const web = (url?: string) => /^https?:\/\//i.test(url ?? '');
    const site = baseUrl?.replace(/\/$/, '');
    if (web(site) && serviceId) rows.push([{ text: '📊 جزئیات سرویس', url: `${site}/monitoring/${serviceId}` }]);
    const more = [...(web(serviceUrl) ? [{ text: '🌐 باز کردن', url: serviceUrl! }] : []), ...(web(site) ? [{ text: '📈 صفحه وضعیت', url: site! }] : [])];
    if (more.length) rows.push(more);

    const text = { text: message, disable_web_page_preview: true };
    const attempts: [string, object][] = [
      ...(card ? [['sendRichMessage', { rich_message: { html: alertHtml(card), is_rtl: true, skip_entity_detection: true } }] as [string, object]] : []),
      ['sendMessage', { ...text, parse_mode: 'Markdown' }],
      // A name or error with a stray * or _ is not valid Markdown; the alert matters more than its bold.
      ['sendMessage', text],
    ];
    let failure = '';
    for (const [method, content] of attempts) {
      const response = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, ...content, ...(rows.length && { reply_markup: { inline_keyboard: rows } }) }),
      });
      if (response.ok) return;
      failure = `${response.status} - ${await response.text()}`;
      // Only a refused format is worth another try, not a wrong token or chat.
      if (![400, 404].includes(response.status) || /chat not found/i.test(failure)) break;
    }
    throw new Error(`Telegram API error: ${failure}`);
  }

  static async sendDocument(
    botToken: string,
    chatId: string,
    documentContent: string,
    filename: string = 'monitorflare-backup.json',
    caption: string = '📦 MonitorFlare System Backup'
  ): Promise<void> {
    const formData = new FormData();
    formData.append('chat_id', chatId);
    formData.append('caption', caption);

    const file = new File([documentContent], filename, { type: 'application/json' });
    formData.append('document', file);

    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendDocument`, {
      method: 'POST',
      body: formData,
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Telegram sendDocument error: ${response.status} - ${errorText}`);
    }
  }
}
