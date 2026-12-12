// Reference: https://www.gpa-converter.sherlemious.com/ (checked 2026-12-11).
// Preserve its percentage interpolation, including the 5.00 -> 2.00 endpoint.
export const GPA_SOURCE = 'https://www.gpa-converter.sherlemious.com/';
const gradeStandards = {
  'A+': 'Outstanding performance',
  A: 'Outstanding performance with minor errors',
  'A-': 'Excellent performance with minor errors',
  'B+': 'Above the average standard, with some errors',
  B: 'Above the average standard, with some errors',
  'B-': 'Above the average standard, with some errors',
  'C+': 'Generally sound work with notable errors',
  C: 'Generally sound work with notable errors',
  'C-': 'Generally sound work with notable errors',
  'D+': 'Fair performance with significant shortcomings',
  D: 'Fair performance with significant shortcomings',
  F: 'Considerable further work is required',
};
export const gradeBands = [
  [0.70, 0.99, 'A+', 100, 100],
  [1.00, 1.29, 'A', 95, 100],
  [1.30, 1.69, 'A-', 87.5, 95],
  [1.70, 1.99, 'B+', 82.5, 87.5],
  [2.00, 2.29, 'B', 77.5, 82.5],
  [2.30, 2.69, 'B-', 72.5, 77.5],
  [2.70, 2.99, 'C+', 67.5, 72.5],
  [3.00, 3.29, 'C', 62.5, 67.5],
  [3.30, 3.69, 'C-', 57.5, 62.5],
  [3.70, 3.99, 'D+', 52.5, 57.5],
  [4.00, 4.99, 'D', 50, 52.5],
  [5.00, 6.00, 'F', 0, 50],
];
export const performanceBands = [
  { min: 0.70, max: 1.54, label: 'Excellent' },
  { min: 1.55, max: 2.54, label: 'Very Good' },
  { min: 2.55, max: 3.54, label: 'Good' },
  { min: 3.55, max: 3.70, label: 'Satisfactory' },
  { min: 3.71, max: 5.00, label: 'Below Passing' },
];
export const honorsBands = [
  { min: 0.70, max: 0.99, label: 'Highest Honors' },
  { min: 1.00, max: 1.29, label: 'High Honors' },
  { min: 1.30, max: 1.69, label: 'Honors' },
  { min: 1.70, max: 5.00, label: 'No Honors' },
];
export function convertGpa(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0.7 || value > 5) {
    throw new RangeError('Enter a GUC/GIU GPA from 0.70 to 5.00.');
  }
  // The reference normalizes the input to two decimal places before converting.
  const gpa = Math.round((value + Number.EPSILON) * 100) / 100;
  const [min, max, letter, lowPercent, highPercent] = gradeBands.find(([min, max]) => gpa >= min && gpa <= max);
  const percent = ((max - gpa) * (highPercent - lowPercent)) / (max - min) + lowPercent;
  return {
    gpa,
    usGpa: Math.round(percent * 4) / 100,
    letter,
    performance: performanceBands.find(band => gpa <= band.max).label,
    honors: honorsBands.find(band => gpa <= band.max).label,
  };
}
export const gradingKey = {
  source: GPA_SOURCE,
  grades: gradeBands.map(([min, max, letter, low, high]) => ({ min, max: Math.min(5, max), letter, usMin: low / 25, usMax: high / 25, standard: gradeStandards[letter] })),
  performance: performanceBands.filter(band => band.max <= 3.7),
  honors: honorsBands.filter(band => band.max <= 1.69),
};
