// Reminders and alerts.
// In the store apps (Capacitor) they are scheduled as native local notifications, so they arrive with the
// app closed. In a browser, a web page cannot wake itself up, so alerts fire while the app is open
// (in the foreground or in a background tab), and "Add to calendar" gives a reminder that always works.
import { t } from './i18n.js';

const KEY = 'nightskypro.reminders';
const native = () => window.Capacitor?.Plugins?.LocalNotifications || null;
const timers = new Map();
let onFire = () => {};

function load() { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } }
function save(list) { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* storage full */ } }

export const reminders = () => load().filter(r => r.t > Date.now() - 3600e3).sort((a, b) => a.t - b.t);
export const hasReminder = id => load().some(r => r.id === id);

// numeric id for native notifications (stable for a given string id)
function nid(id) { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h) % 2147483000 + 1; }

export async function permission(ask) {
  const n = native();
  if (n) {
    const p = ask ? await n.requestPermissions() : await n.checkPermissions();
    return p.display === 'granted' ? 'granted' : p.display === 'denied' ? 'denied' : 'default';
  }
  if (!('Notification' in window)) return 'unsupported';
  if (ask && Notification.permission === 'default') return await Notification.requestPermission();
  return Notification.permission;
}

// r: { id, t (ms to alert at), title, body, at (event time, for display), kind, auto }
export async function addReminder(r, { replace = true } = {}) {
  let list = load();
  if (replace) list = list.filter(x => x.id !== r.id);
  list.push(r);
  save(list);
  await schedule(r);
}
export async function removeReminder(id) {
  save(load().filter(r => r.id !== id));
  const n = native();
  if (n) await n.cancel({ notifications: [{ id: nid(id) }] }).catch(() => {});
  clearTimeout(timers.get(id)); timers.delete(id);
}
// replace the automatic alerts (from the alert settings) with a fresh set
export async function setAutoAlerts(list) {
  const old = load();
  const keep = old.filter(r => !r.auto);
  const gone = old.filter(r => r.auto && !list.some(x => x.id === r.id));
  save([...keep, ...list.filter(x => !keep.some(k => k.id === x.id))]);
  const n = native();
  if (n && gone.length) await n.cancel({ notifications: gone.map(r => ({ id: nid(r.id) })) }).catch(() => {});
  for (const r of gone) { clearTimeout(timers.get(r.id)); timers.delete(r.id); }
  for (const r of list) await schedule(r);
}

async function schedule(r) {
  if (r.t < Date.now()) return;
  const n = native();
  if (n) {
    await n.schedule({ notifications: [{ id: nid(r.id), title: r.title, body: r.body, schedule: { at: new Date(r.t), allowWhileIdle: true }, extra: { id: r.id } }] }).catch(() => {});
    return;
  }
  clearTimeout(timers.get(r.id));
  const dt = r.t - Date.now();
  if (dt < 24 * 3600e3) timers.set(r.id, setTimeout(() => fire(r), dt));
}

async function fire(r) {
  timers.delete(r.id);
  onFire(r);
  if (('Notification' in window) && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
    const reg = await navigator.serviceWorker?.getRegistration?.().catch(() => null);
    const opts = { body: r.body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: r.id, data: { id: r.id } };
    if (reg) reg.showNotification(r.title, opts); else new Notification(r.title, opts);
  }
}

// cb(r): an alert came due while the app is open. open(r): the user tapped an alert notification (store apps).
export function initAlerts(cb, open) {
  onFire = cb || onFire;
  for (const r of reminders()) schedule(r);
  const n = native();
  if (n && open) n.addListener?.('localNotificationActionPerformed', a => {
    const id = a?.notification?.extra?.id, r = load().find(x => x.id === id);
    open(r || { kind: 'event' });
  });
  // a day-long page can outlive the 24 h window used for timers
  setInterval(() => { for (const r of reminders()) if (!timers.has(r.id) && !native()) schedule(r); }, 3600e3);
}

// ---- calendar file ----
const icsDate = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const esc = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
export function downloadIcs({ id, start, end, title, body, alarmMin = 15 }) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Night Sky//Sky events//EN', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
    `UID:${id.replace(/[^\w.-]/g, '')}@night-sky`, `DTSTAMP:${icsDate(Date.now())}`, `DTSTART:${icsDate(start)}`, `DTEND:${icsDate(end || start + 30 * 60e3)}`,
    `SUMMARY:${esc(title)}`, `DESCRIPTION:${esc(body || '')}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(title)}`, `TRIGGER:-PT${alarmMin}M`, 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = (title.replace(/[^\w ]+/g, '').trim().slice(0, 40) || 'sky-event') + '.ics';
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export const alertsAreNative = () => !!native();
export { t as _t };
