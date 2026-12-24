import type { ComponentProps } from 'react';
import { Input } from '@cloudflare/kumo';
import { CaretDownIcon } from '@phosphor-icons/react';
import { isFa } from '../i18n';
import { num } from '../format';

// Jalali <-> Gregorian, the arithmetic algorithm used by jalaali-js (exact for 1–3177 AP).
const div = (a: number, b: number) => ~~(a / b);
const mod = (a: number, b: number) => a - ~~(a / b) * b;
const BREAKS = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178];

function jalCal(jy: number) {
  const gy = jy + 621;
  let leapJ = -14, jp = BREAKS[0], jump = 0;
  for (let i = 1; i < BREAKS.length; i++) {
    const jm = BREAKS[i];
    jump = jm - jp;
    if (jy < jm) break;
    leapJ += div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }
  let n = jy - jp;
  leapJ += div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) leapJ += 1;
  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;
  if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33;
  let leap = mod(mod(n + 1, 33) - 1, 4);
  if (leap === -1) leap = 4;
  return { leap, gy, march };
}

const g2d = (gy: number, gm: number, gd: number) => {
  const d = div((gy + div(gm - 8, 6) + 100100) * 1461, 4) + div(153 * mod(gm + 9, 12) + 2, 5) + gd - 34840408;
  return d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
};

function d2g(jdn: number) {
  let j = 4 * jdn + 139361631;
  j += div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const gd = div(mod(i, 153), 5) + 1;
  const gm = mod(div(i, 153), 12) + 1;
  return { gy: div(j, 1461) - 100100 + div(8 - gm, 6), gm, gd };
}

export function toJalali(gy: number, gm: number, gd: number) {
  const jdn = g2d(gy, gm, gd);
  let jy = d2g(jdn).gy - 621;
  const r = jalCal(jy);
  let k = jdn - g2d(r.gy, 3, r.march);
  if (k >= 0) {
    if (k <= 185) return { jy, jm: 1 + div(k, 31), jd: mod(k, 31) + 1 };
    k -= 186;
  } else {
    jy -= 1;
    k += 179;
    if (r.leap === 1) k += 1;
  }
  return { jy, jm: 7 + div(k, 30), jd: mod(k, 30) + 1 };
}

export function toGregorian(jy: number, jm: number, jd: number) {
  const r = jalCal(jy);
  return d2g(g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1);
}

const monthDays = (jy: number, jm: number) => (jm <= 6 ? 31 : jm <= 11 ? 30 : jalCal(jy).leap === 0 ? 30 : 29);

// Self-check against known dates; a wrong table would silently shift every maintenance window.
const check = toJalali(2026, 12, 23), back = toGregorian(1403, 1, 1);
if (check.jy !== 1405 || check.jm !== 10 || check.jd !== 2 || back.gy !== 2024 || back.gm !== 3 || back.gd !== 20) {
  console.error('Jalali conversion self-check failed');
}

const MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
const pad = (n: number) => String(n).padStart(2, '0');
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** The browser puts its own arrow right against the border, so this one brings its own. */
function Select(props: ComponentProps<'select'>) {
  return (
    <span className="relative inline-flex">
      <select {...props} className="h-9 cursor-pointer appearance-none rounded-lg border border-kumo-line bg-kumo-control ps-3 pe-8 text-sm text-kumo-default focus:outline-2 focus:outline-kumo-focus" />
      <CaretDownIcon size={12} aria-hidden className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-kumo-subtle" />
    </span>
  );
}

/**
 * A date and time field with the same value as <input type="datetime-local"> ("YYYY-MM-DDTHH:mm",
 * local time). Persian shows the Solar Hijri calendar and a 24-hour clock; English keeps the native field.
 */
export function JalaliDateTime({ label, value, onChange, required }: { label: string; value: string; onChange: (v: string) => void; required?: boolean }) {
  if (!isFa) return <Input label={label} type="datetime-local" required={required} value={value} onChange={(e) => onChange(e.target.value)} />;

  const now = new Date();
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  const [gy, gm, gd, hh, mm] = m ? m.slice(1).map(Number) : [now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes()];
  const { jy, jm, jd } = toJalali(gy, gm, gd);
  const thisYear = toJalali(now.getFullYear(), now.getMonth() + 1, now.getDate()).jy;

  const set = (y: number, mo: number, d: number, h: number, mi: number) => {
    const g = toGregorian(y, mo, Math.min(d, monthDays(y, mo)));
    onChange(`${g.gy}-${pad(g.gm)}-${pad(g.gd)}T${pad(h)}:${pad(mi)}`);
  };

  return (
    <fieldset className="grid min-w-0 gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label="روز" value={jd} required={required} onChange={(e) => set(jy, jm, +e.target.value, hh, mm)}>
          {range(1, monthDays(jy, jm)).map((d) => <option key={d} value={d}>{num(d)}</option>)}
        </Select>
        <Select aria-label="ماه" value={jm} onChange={(e) => set(jy, +e.target.value, jd, hh, mm)}>
          {MONTHS.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
        </Select>
        <Select aria-label="سال" value={jy} onChange={(e) => set(+e.target.value, jm, jd, hh, mm)}>
          {range(Math.min(jy, thisYear - 1), Math.max(jy, thisYear + 2)).map((y) => <option key={y} value={y}>{num(y).replace(/٬|,/g, '')}</option>)}
        </Select>
        <span className="text-sm text-kumo-subtle">ساعت</span>
        <span className="flex items-center gap-1" dir="ltr">
          <Select aria-label="ساعت" value={hh} onChange={(e) => set(jy, jm, jd, +e.target.value, mm)}>
            {range(0, 23).map((h) => <option key={h} value={h}>{num(h).padStart(2, '۰')}</option>)}
          </Select>
          <span className="text-kumo-subtle">:</span>
          <Select aria-label="دقیقه" value={mm} onChange={(e) => set(jy, jm, jd, hh, +e.target.value)}>
            {range(0, 59).map((x) => <option key={x} value={x}>{num(x).padStart(2, '۰')}</option>)}
          </Select>
        </span>
      </div>
    </fieldset>
  );
}
