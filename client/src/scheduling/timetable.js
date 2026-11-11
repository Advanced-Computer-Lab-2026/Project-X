export const TEACHING_DAYS = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'];
export const DAILY_PERIODS = [
  { period: 1, start: '08:15', end: '09:45' },
  { period: 2, start: '10:00', end: '11:30' },
  { period: 3, start: '11:45', end: '13:15' },
  { period: 4, start: '13:45', end: '15:15' },
  { period: 5, start: '15:45', end: '17:15' },
];
export const periodOf = (slot) => DAILY_PERIODS.find(({ start, end }) => slot.startTime === start && slot.endTime === end)?.period || Number(slot.period);

const minutes = (value) => {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value || '')) return null;
  const [hours, minute] = value.split(':').map(Number);
  return hours * 60 + minute;
};

export const slotIsComplete = (slot) => {
  const start = minutes(slot.startTime);
  const end = minutes(slot.endTime);
  return TEACHING_DAYS.includes(slot.day) && start !== null && end !== null && end > start && Boolean(slot.location?.trim());
};

const intervalOf = (slot) => {
  const start = minutes(slot.startTime);
  const end = minutes(slot.endTime);
  if (start !== null && end !== null && end > start) return { start, end };
  const period = DAILY_PERIODS.find((item) => item.period === periodOf(slot));
  if (!period) return null;
  return { start: minutes(period.start), end: minutes(period.end) };
};

export const slotsConflict = (left, right) => {
  if (!left?.day || left.day !== right?.day) return false;
  const a = intervalOf(left), b = intervalOf(right);
  return Boolean(a && b && a.start < b.end && b.start < a.end);
};
