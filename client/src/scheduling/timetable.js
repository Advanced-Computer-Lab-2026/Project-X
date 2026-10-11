export const TEACHING_DAYS = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'];
export const DAILY_PERIODS = [
  { period: 1, start: '08:15', end: '09:45' },
  { period: 2, start: '10:00', end: '11:30' },
  { period: 3, start: '11:45', end: '13:15' },
  { period: 4, start: '13:45', end: '15:15' },
  { period: 5, start: '15:45', end: '17:15' },
];
export const sectionOf = (slot) => slot.group || 'All';
export const periodOf = (slot) => DAILY_PERIODS.find(({ start, end }) => slot.startTime === start && slot.endTime === end)?.period || Number(slot.period);
export const slotsForSection = (offering, type, section) => offering.scheduleSlots
  .filter((slot) => slot.type === type && sectionOf(slot) === section);
