// קידוד צבעים לפי מזמין/ה. "הנהלה" מקבלת אדום מודגש.
export const BOOKER_COLORS = {
  'הנהלה': '#dc2626',            // אדום מודגש
  'Connect': '#2563eb',
  'אביב ואנונו': '#7c3aed',
  'אלון נבו': '#059669',
  'דניאל בלנקוביץ': '#ea580c',
  'הודיה בן חמו': '#0d9488',
  'יהודה וקנין': '#c026d3',
  'נתנאל פרץ': '#ca8a04',
  'צבי אופיר': '#4f46e5',
  'שחר עובדיה': '#0891b2',
  'יזם/יזמת חופשי': '#65a30d',
  'קליקה': '#6b7280',           // הפסקות צהריים
};

// המזמין/ה שמוצג בהדגשה (מודגש)
export const BOLD_BOOKER = 'הנהלה';

// פלטת גיבוי למזמינים שאינם ברשימה — צבע יציב לפי השם
const FALLBACK = ['#2563eb', '#7c3aed', '#059669', '#ea580c', '#0d9488', '#c026d3', '#ca8a04', '#4f46e5', '#0891b2', '#65a30d'];

export function colorForBooker(name) {
  if (BOOKER_COLORS[name]) return BOOKER_COLORS[name];
  let h = 0;
  for (const ch of String(name || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return FALLBACK[h % FALLBACK.length];
}

// שמות למקרא, לפי הסדר במפה
export const BOOKER_LEGEND = Object.keys(BOOKER_COLORS);
