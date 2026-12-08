const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET || 'room-booking-secret-key-2024';

const allowedOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',')
  : ['http://localhost:5173'];
app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json());

// JWT middleware
function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'נדרשת התחברות' });
  }
  const token = authHeader.slice(7);
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = payload;
    next();
  } catch {
    return res.status(401).json({ error: 'טוקן לא תקין' });
  }
}

function requireManager(req, res, next) {
  if (req.user.role !== 'manager') {
    return res.status(403).json({ error: 'הרשאת מנהל נדרשת' });
  }
  next();
}

app.set('jwtSecret', JWT_SECRET);
app.set('authenticate', authenticate);
app.set('requireManager', requireManager);

// Operating hours validation helper
function validateOperatingHours(date, startTime, endTime) {
  const d = new Date(date + 'T00:00:00');
  const dayOfWeek = d.getDay(); // 0=Sun, 6=Sat

  if (dayOfWeek === 6) {
    return 'אין הזמנות בשבת';
  }

  const [startH, startM] = startTime.split(':').map(Number);
  const [endH, endM] = endTime.split(':').map(Number);
  const startMinutes = startH * 60 + startM;
  const endMinutes = endH * 60 + endM;

  if (endMinutes <= startMinutes) {
    return 'שעת הסיום חייבת להיות אחרי שעת ההתחלה';
  }

  const openMinutes = 8 * 60;
  const closeMinutes = dayOfWeek === 5 ? 14 * 60 : 20 * 60;

  if (startMinutes < openMinutes || endMinutes > closeMinutes) {
    return dayOfWeek === 5
      ? 'ביום שישי שעות הפעילות הן 08:00-14:00'
      : 'שעות הפעילות הן 08:00-20:00 (ראשון-חמישי)';
  }

  return null;
}

app.set('validateOperatingHours', validateOperatingHours);

// Health check (used by uptime monitor to keep the free instance awake)
app.get('/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});
app.get('/', (req, res) => {
  res.send('Klika Rooms API');
});

const { syncGoogleCalendar } = require('./calendarSync');

// סנכרון ידני של יומן גוגל (למשל להרצה מיידית)
app.get('/sync-calendar', async (req, res) => {
  try {
    const result = await syncGoogleCalendar();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/rooms', require('./routes/rooms'));
app.use('/api/bookings', require('./routes/bookings'));

db.init()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Server running on http://localhost:${PORT}`);
    });
    // סנכרון יומן גוגל ברקע (לא חוסם את עליית השרת), ואז כל 15 דקות
    const runSync = () =>
      syncGoogleCalendar()
        .then(r => console.log('gcal sync:', JSON.stringify(r)))
        .catch(e => console.error('gcal sync failed:', e.message));
    runSync();
    setInterval(runSync, 15 * 60 * 1000);
  })
  .catch((err) => {
    console.error('Failed to initialize database:', err);
    process.exit(1);
  });
