import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findThreeWayMatch, scheduleFingerprint, serializeCircle } from '../services/scheduleSwapCircles.js';

const request = (id, from, desired) => ({ _id: id, requester: id, currentGroup: { templateId: from }, desiredGroups: desired.map(templateId => ({ templateId })) });

test('discovers three-way cycles from requests with several desired destinations', () => {
  const requests = [request('a', 'one', ['unmatched', 'two']), request('b', 'two', ['three']), request('c', 'three', ['one'])];
  for (const id of ['a', 'b', 'c']) {
    const circle = findThreeWayMatch(requests, id);
    assert.equal(circle[0].requester, id);
    assert.equal(new Set(circle.map(item => item.requester)).size, 3);
    for (let i = 0; i < 3; i++) assert.ok(circle[i].desiredGroups.some(group => group.templateId === circle[(i + 1) % 3].currentGroup.templateId));
  }
  assert.equal(findThreeWayMatch(requests.slice(0, 2), 'a'), null);
  assert.equal(findThreeWayMatch([request('a', 'one', ['two']), request('b', 'two', ['one'])], 'a'), null);
  assert.equal(findThreeWayMatch([request('a', 'one', ['two']), request('a', 'two', ['three']), request('c', 'three', ['one'])], 'a'), null);
});

test('schedule fingerprints ignore array order but bind consent to slots and rooms', () => {
  const record = { template: 'one', groupNumber: '1', courses: [
    { offeringId: 'offering', courseCode: 'CS101', courseName: 'CS', creditHours: 4,
      slots: [{ slotId: 'a', type: 'Lecture', day: 'Sunday', location: 'H1' }, { slotId: 'b', type: 'Lab', day: 'Monday', location: 'C1.101' }] },
    { offeringId: 'math', courseCode: 'MATH101', courseName: 'Math', creditHours: 4, slots: [] },
  ] };
  const reordered = structuredClone(record);
  reordered.courses.reverse();
  reordered.courses[1].slots.reverse();
  assert.equal(scheduleFingerprint(record), scheduleFingerprint(reordered));
  reordered.courses[1].slots[0].location = 'D1.101';
  assert.notEqual(scheduleFingerprint(record), scheduleFingerprint(reordered));
});

test('circle response hides identities, request IDs and other students’ timetables', () => {
  const circle = { _id: 'circle', academicTerm: 'term', status: 'Awaiting confirmations', participants: ['a', 'b', 'c'].map((student, index) => ({
    student, request: `private-request-${index}`, fingerprint: 'private-fingerprint',
    sourceGroup: { groupNumber: String(index + 1) }, destinationGroup: { groupNumber: String((index + 1) % 3 + 1) },
    destinationCourses: [{ courseCode: 'CS101', slots: [{ location: `ROOM${index}` }] }], acceptedAt: index === 0 ? new Date() : null,
  })) };
  const response = serializeCircle(circle, 'a');
  assert.equal(response.acceptedCount, 1);
  assert.equal(response.acceptedByYou, true);
  assert.deepEqual(response.movements.map(move => move.isYou), [true, false, false]);
  const json = JSON.stringify(response);
  assert.match(json, /ROOM0/);
  for (const privateValue of ['private-request', 'private-fingerprint', 'ROOM1', 'ROOM2', '"student"']) assert.ok(!json.includes(privateValue));
  assert.throws(() => serializeCircle(circle, 'outsider'), /not available to your account/);
});
