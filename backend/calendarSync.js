const db = require('./db');
const ical = require('node-ical');

// חסימות שמקורן ביומן גוגל מסומנות בהערה שמתחילה בתגית הזו
const GCAL_MARKER = '[gcal]';
// חדרים מוסתרים שלא נחסמים (אותם מסתירים גם מטופס ההזמנה)
const HIDDEN_ROOMS = ['משרד פרטי', 'עמדת הטענה אופקית', 'אולם סדנאות'];

// חלון סנכרון: חודש אחורה עד ארבעה חודשים קדימה
function syncWindow() {
  const now = new Date();
  const start = new Date(now); start.setMonth(start.getMonth() - 1);
  const end = new Date(now); end.setMonth(end.getMonth() + 4);
  return { start, end };
}

// תאריך/שעה בשעון ישראל (כדי שהחסימה תיפול ביום ובשעה הנכונים)
function jlmParts(date) {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
  const p = Object.fromEntries(fmt.formatToParts(date).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

function utcDateStr(d) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

// מרחיב אירוע (כולל אירוע חוזר) לרשימת מופעים בתוך החלון
function expandEvent(ev, winStart, winEnd) {
  const out = [];
  if (ev.rrule) {
    const durationMs = ev.end - ev.start;
    const exdates = ev.exdate ? Object.values(ev.exdate).map(d => +new Date(d)) : [];
    for (const d of ev.rrule.between(winStart, winEnd, true)) {
      const key = utcDateStr(d);
      // מופע ששונה ידנית ביומן
      if (ev.recurrences && ev.recurrences[key]) {
        const r = ev.recurrences[key];
        out.push({ start: r.start, end: r.end, allday: r.datetype === 'date' });
        continue;
      }
      if (exdates.includes(+d)) continue; // מופע שבוטל
      out.push({ start: d, end: new Date(+d + durationMs), allday: ev.datetype === 'date' });
    }
  } else {
    out.push({ start: ev.start, end: ev.end, allday: ev.datetype === 'date' });
  }
  return out;
}

// ממיר מופע לרשומות יומיות {date,start,end}
function occurrenceToSlots(occ) {
  const slots = [];
  if (occ.allday) {
    // אירוע יום-שלם חוסם 08:00-20:00 בכל יום בטווח (end הוא בלעדי), בלי שבת
    const cur = new Date(Date.UTC(occ.start.getUTCFullYear(), occ.start.getUTCMonth(), occ.start.getUTCDate()));
    const end = new Date(Date.UTC(occ.end.getUTCFullYear(), occ.end.getUTCMonth(), occ.end.getUTCDate()));
    // אם אין end תקין — יום בודד
    if (!(end > cur)) end.setUTCDate(cur.getUTCDate() + 1);
    while (cur < end) {
      const dateStr = utcDateStr(cur);
      if (new Date(dateStr + 'T00:00:00').getDay() !== 6) {
        slots.push({ date: dateStr, start: '08:00', end: '20:00' });
      }
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
  } else {
    const s = jlmParts(occ.start);
    const e = jlmParts(occ.end);
    if (s.date === e.date) {
      slots.push({ date: s.date, start: s.time, end: e.time });
    } else {
      // אירוע שחוצה חצות — חוסם עד סוף היום הראשון
      slots.push({ date: s.date, start: s.time, end: '23:59' });
    }
  }
  return slots;
}

// בונה את רשימת פקודות הכתיבה מתוך נתוני ה-iCal שכבר נותחו (נבדק בנפרד)
async function buildStatements(data) {
  const admin = await db.prepare("SELECT id FROM users WHERE username = 'admin'").get();
  const placeholders = HIDDEN_ROOMS.map(() => '?').join(',');
  const rooms = await db.prepare(`SELECT id FROM rooms WHERE name NOT IN (${placeholders})`).all(...HIDDEN_ROOMS);
  if (!admin || rooms.length === 0) return { statements: [], count: 0 };

  const { start, end } = syncWindow();
  // מוחקים את כל החסימות הישנות מהיומן ובונים מחדש — כך מחיקה/שינוי ביומן מסתנכרן
  const statements = [{ sql: `DELETE FROM bookings WHERE notes LIKE '${GCAL_MARKER}%'`, args: [] }];

  let count = 0;
  for (const key of Object.keys(data)) {
    const ev = data[key];
    if (!ev || ev.type !== 'VEVENT') continue;
    const title = String(ev.summary || 'יומן גוגל').slice(0, 100);
    const note = `${GCAL_MARKER} ${ev.uid || ''}`.slice(0, 200);
    for (const occ of expandEvent(ev, start, end)) {
      if (!occ.start || !occ.end) continue;
      for (const slot of occurrenceToSlots(occ)) {
        if (slot.end <= slot.start) continue;
        for (const room of rooms) {
          statements.push({
            sql: `INSERT INTO bookings (room_id, user_id, booker_name, purpose, participants, date, start_time, end_time, status, notes)
                  VALUES (?, ?, 'הנהלה', ?, 1, ?, ?, ?, 'approved', ?)`,
            args: [room.id, admin.id, title, slot.date, slot.start, slot.end, note],
          });
          count++;
        }
      }
    }
  }
  return { statements, count };
}

// סנכרון מלא מול יומן גוגל (נקרא בהפעלה וכל כמה דקות)
async function syncGoogleCalendar() {
  const url = process.env.GOOGLE_ICAL_URL;
  if (!url) return { skipped: 'no GOOGLE_ICAL_URL' };

  const data = await ical.async.fromURL(url);
  const { statements, count } = await buildStatements(data);
  if (statements.length > 0) await db.batch(statements);
  return { count };
}

module.exports = { syncGoogleCalendar, buildStatements };
