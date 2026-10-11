const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const clientRequire = createRequire(path.resolve(__dirname, '../client/package.json'));
const esbuild = clientRequire('esbuild');
const React = clientRequire('react');
const { renderToStaticMarkup } = clientRequire('react-dom/server');

async function loadComponent(file) {
  const result = await esbuild.build({
    entryPoints: [path.resolve(__dirname, '../client/src/scheduling', file)],
    bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react'],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(clientRequire, module, module.exports);
  return module.exports;
}

const slot = (id, type, group, day, period, startTime, endTime, location = 'H1') =>
  ({ _id: id, type, group, day, period, startTime, endTime, location });
const lecture = slot('l1', 'Lecture', '2', 'Sunday', 1, '08:15', '09:45');

test('time picker shows the five daily periods and the saved day, time and room', async () => {
  const Picker = (await loadComponent('CourseTimePicker.jsx')).default;
  const html = renderToStaticMarkup(React.createElement(Picker, {
    offering: { scheduleSlots: [lecture] }, type: 'Lecture', slotIds: ['l1'], onSelect() {},
  }));
  for (const time of ['08:15-09:45', '10:00-11:30', '11:45-13:15', '13:45-15:15', '15:45-17:15']) assert.ok(html.includes(time));
  assert.match(html, /value="Sunday" selected=""/);
  assert.match(html, /value="1" selected=""/);
  assert.match(html, /value="l1" selected="">H1/);
  assert.match(html, /Slot 1 08:15-09:45/);
  assert.equal((html.match(/disabled=""/g) || []).length, 4);
  assert.doesNotMatch(html, /Group 2|Section|1 slot/);
});

test('new components have no defaults; each time appears once with separate room choices', async () => {
  const Picker = (await loadComponent('CourseTimePicker.jsx')).default;
  const offering = { scheduleSlots: [lecture, { ...lecture, _id: 'l2', group: '3', location: 'H2' }] };
  const initial = renderToStaticMarkup(React.createElement(Picker, { offering, type: 'Lecture', onSelect() {} }));
  assert.equal((initial.match(/value="" selected=""/g) || []).length, 3);
  const saved = renderToStaticMarkup(React.createElement(Picker, { offering, type: 'Lecture', slotIds: ['l1'], onSelect() {} }));
  assert.equal((saved.match(/Slot 1 08:15-09:45/g) || []).length, 1);
  assert.match(saved, /value="l1" selected="">H1/);
  assert.match(saved, /value="l2">H2/);
  assert.doesNotMatch(saved, /Section/);
});

test('legacy multiple selections require choosing one slot and room before saving', async () => {
  const Picker = (await loadComponent('CourseTimePicker.jsx')).default;
  const additional = { ...lecture, _id: 'l2', day: 'Wednesday' };
  const tutorial = { ...lecture, _id: 't1', type: 'Tutorial' };
  const offering = { scheduleSlots: [lecture, additional, tutorial, { ...lecture, _id: 'l3', group: '3' }] };
  const html = renderToStaticMarkup(React.createElement(Picker, { offering, type: 'Lecture', slotIds: ['l1', 'l2'], onSelect() {} }));
  assert.match(html, /Choose one time slot and one room for this lecture/);
  assert.match(html, /value="" selected="">Select room/);
});

test('weekly calendar always contains five rows, places classes by time and keeps days off', async () => {
  const Calendar = (await loadComponent('WeeklyCalendar.jsx')).default;
  const html = renderToStaticMarkup(React.createElement(Calendar, { slots: [
    { ...lecture, courseCode: 'CSEN701' },
    { ...lecture, _id: 'overlap', startTime: '09:00', endTime: '10:30', courseCode: 'CSEN702' },
    { ...lecture, _id: 'invalid', startTime: '18:00', endTime: '19:00', courseCode: 'OUTSIDE' },
  ] }));
  assert.equal((html.match(/scope="row"/g) || []).length, 5);
  assert.equal((html.match(/<td /g) || []).length, 35);
  assert.equal((html.match(/CSEN701/g) || []).length, 1);
  assert.equal((html.match(/CSEN702/g) || []).length, 2);
  assert.match(html, /Friday<small class="table-muted">Day off/);
  assert.match(html, /Outside the daily timetable: OUTSIDE Sunday 18:00-19:00/);
  assert.doesNotMatch(html, /Section/);
});
