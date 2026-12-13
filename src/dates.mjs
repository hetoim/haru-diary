const koreanDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
});
const longDate = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric', weekday: 'long',
});
const weekday = new Intl.DateTimeFormat('ko-KR', { timeZone: 'UTC', weekday: 'long' });
const monthName = new Intl.DateTimeFormat('ko-KR', { timeZone: 'UTC', year: 'numeric', month: 'long' });
const localTime = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit', hour12: true,
});

export function todayInSeoul() {
  const parts = Object.fromEntries(koreanDate.formatToParts().map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export const dateLabel = date => longDate.format(new Date(`${date}T00:00:00Z`));
export const weekdayLabel = date => weekday.format(new Date(`${date}T00:00:00Z`));
export const monthLabel = month => monthName.format(new Date(`${month}-01T00:00:00Z`));
export const saveTimeLabel = time => localTime.format(time);

export function monthDates(month) {
  const start = new Date(`${month}-01T00:00:00Z`);
  const next = new Date(start);
  next.setUTCMonth(start.getUTCMonth() + 1);
  const previous = new Date(start);
  previous.setUTCMonth(start.getUTCMonth() - 1);
  const count = Math.round((next.getTime() - start.getTime()) / 86400000);
  return {
    offset: start.getUTCDay(),
    days: Array.from({ length: count }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`),
    previous: previous.toISOString().slice(0, 7),
    next: next.toISOString().slice(0, 7),
  };
}
