/**
 * Compact live clock for on-device chat (configured providers / Local OmniRoute).
 *
 * Cloud chat receives the full Asia/Dhaka temporal engine from the Worker.
 * On-device models never see that prompt, so they get a small, dependency-free
 * snapshot built from the device clock. It deliberately avoids locale data
 * because Hermes ICU support varies between Android builds.
 */

const ENGLISH_MONTHS = 'January February March April May June July August September October November December'.split(' ');
const ENGLISH_WEEKDAYS = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');
const BANGLA_MONTHS = 'জানুয়ারি ফেব্রুয়ারি মার্চ এপ্রিল মে জুন জুলাই আগস্ট সেপ্টেম্বর অক্টোবর নভেম্বর ডিসেম্বর'.split(' ');
const BANGLA_WEEKDAYS = 'রবিবার সোমবার মঙ্গলবার বুধবার বৃহস্পতিবার শুক্রবার শনিবার'.split(' ');
const BANGLA_CALENDAR_MONTHS = 'বৈশাখ জ্যৈষ্ঠ আষাঢ় শ্রাবণ ভাদ্র আশ্বিন কার্তিক অগ্রহায়ণ পৌষ মাঘ ফাল্গুন চৈত্র'.split(' ');
const BANGLA_CALENDAR_MONTHS_EN = 'Boishakh Joishtho Ashar Srabon Bhadro Ashwin Kartik Ogrohayon Poush Magh Falgun Choitro'.split(' ');
// Bangladesh's revised calendar. Falgun gains one day in a Gregorian leap year.
const BANGLA_CALENDAR_DAYS = [31, 31, 31, 31, 31, 30, 30, 30, 31, 30, 29, 30];
const BANGLA_DIGITS = '০১২৩৪৫৬৭৮৯';

export interface DeviceClock {
  isoUtc: string;
  unixMs: number;
  timeZone: string;
  englishDate: string;
  englishTime: string;
  englishMonth: string;
  banglaDate: string;
  banglaTime: string;
  banglaGregorianMonth: string;
  bengaliCalendarMonth: string;
  bengaliCalendarMonthEnglish: string;
  bengaliCalendarDate: string;
  bengaliCalendarDateEnglish: string;
  bengaliYear: number;
  englishWeekday: string;
  banglaWeekday: string;
}

function banglaNumber(value: number | string): string {
  let output = '';
  for (const character of String(value)) {
    const digit = character.charCodeAt(0) - 48;
    output += digit >= 0 && digit <= 9 ? BANGLA_DIGITS[digit] : character;
  }
  return output;
}

function clockTime(hour24: number, minute: number): string {
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${String(minute).padStart(2, '0')} ${hour24 < 12 ? 'AM' : 'PM'}`;
}

function isGregorianLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Bengali calendar date from local Gregorian parts. A Bengali year starts on
 * 14 April; month lengths are fixed except for Falgun in a leap year.
 */
function buildBengaliCalendarDate(day: number, monthIndex: number, year: number) {
  const gregorianMonth = monthIndex + 1;
  const beforeNewYear = gregorianMonth < 4 || (gregorianMonth === 4 && day < 14);
  const bengaliYear = beforeNewYear ? year - 594 : year - 593;
  const newYear = Date.UTC(bengaliYear + 593, 3, 14);
  let remaining = Math.floor((Date.UTC(year, monthIndex, day) - newYear) / 86_400_000);
  let selected = 0;
  for (let index = 0; index < BANGLA_CALENDAR_DAYS.length; index += 1) {
    const length = BANGLA_CALENDAR_DAYS[index] + (index === 10 && isGregorianLeapYear(bengaliYear + 594) ? 1 : 0);
    if (remaining < length) {
      selected = index;
      break;
    }
    remaining -= length;
  }
  return {
    bengaliYear,
    bengaliCalendarMonth: BANGLA_CALENDAR_MONTHS[selected],
    bengaliCalendarMonthEnglish: BANGLA_CALENDAR_MONTHS_EN[selected],
    bengaliCalendarDate: `${banglaNumber(remaining + 1)} ${BANGLA_CALENDAR_MONTHS[selected]} ${banglaNumber(bengaliYear)}`,
    bengaliCalendarDateEnglish: `${remaining + 1} ${BANGLA_CALENDAR_MONTHS_EN[selected]} ${bengaliYear}`,
  };
}

export function buildDeviceClock(now: Date = new Date()): DeviceClock {
  const monthIndex = now.getMonth();
  const weekdayIndex = now.getDay();
  const day = now.getDate();
  const year = now.getFullYear();
  const time = clockTime(now.getHours(), now.getMinutes());
  const hour12 = now.getHours() % 12 === 0 ? 12 : now.getHours() % 12;
  const suffix = now.getHours() < 12 ? 'AM' : 'PM';
  let timeZone = 'local';
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'local';
  } catch {
    // Keep the generic label when the runtime has no Intl time-zone data.
  }

  return {
    isoUtc: now.toISOString(),
    unixMs: now.getTime(),
    timeZone,
    englishDate: `${ENGLISH_WEEKDAYS[weekdayIndex]}, ${day} ${ENGLISH_MONTHS[monthIndex]} ${year}`,
    englishTime: time,
    englishMonth: ENGLISH_MONTHS[monthIndex],
    banglaDate: `${BANGLA_WEEKDAYS[weekdayIndex]}, ${banglaNumber(day)} ${BANGLA_MONTHS[monthIndex]}, ${banglaNumber(year)}`,
    banglaTime: `${banglaNumber(hour12)}:${banglaNumber(String(now.getMinutes()).padStart(2, '0'))} ${suffix}`,
    banglaGregorianMonth: BANGLA_MONTHS[monthIndex],
    ...buildBengaliCalendarDate(day, monthIndex, year),
    englishWeekday: ENGLISH_WEEKDAYS[weekdayIndex],
    banglaWeekday: BANGLA_WEEKDAYS[weekdayIndex],
  };
}

export function formatDeviceClockForPrompt(clock: DeviceClock = buildDeviceClock()): string {
  return [
    `Live device clock (authoritative, ${clock.timeZone}): ${clock.englishDate}, ${clock.englishTime} (${clock.banglaDate}, ${clock.banglaTime}).`,
    `English month: ${clock.englishMonth}. Bangla month (Gregorian): ${clock.banglaGregorianMonth}.`,
    `Bangla calendar: ${clock.bengaliCalendarMonthEnglish} (${clock.bengaliCalendarMonth}) ${clock.bengaliCalendarDateEnglish} / ${clock.bengaliCalendarDate}.`,
    'Use this live value for every current date, time, weekday, month, or year question instead of guessing.',
  ].join(' ');
}
