import assert from 'node:assert/strict';
import { test } from 'node:test';
import mongoose from 'mongoose';
import AcademicTerm from '../models/AcademicTerm.js';
import Course from '../models/Course.js';
import CourseOffering from '../models/CourseOffering.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import ScheduleTemplate from '../models/ScheduleTemplate.js';
import ScheduleTemplateOffering from '../models/ScheduleTemplateOffering.js';
import ScheduleSwapRequest from '../models/ScheduleSwapRequest.js';
import ScheduleSwapCircle from '../models/ScheduleSwapCircle.js';
import { Notification } from '../models/Notification.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { findCircleForStudent, decideCircle, refreshReservedCircle, serializeCircle } from '../services/scheduleSwapCircles.js';
import { completeSwapRequest, withdrawSwapRequest } from '../controllers/scheduleSwapController.js';

const uri = process.env.MONGO_CIRCLES_TEST_URI;
const oid = () => new mongoose.Types.ObjectId();

test('MongoDB circle lifecycle, atomic completion, reservations and rollback', { skip: !uri, timeout: 600000 }, async t => {
  const database = process.env.MONGO_CIRCLES_TEST_DATABASE;
  assert.match(database || '', /^px_circles_test_[a-f\d]{16}$/);
  const models = [AcademicTerm, Course, CourseOffering, Student, StudentSchedule, ScheduleTemplate, ScheduleTemplateOffering,
    ScheduleSwapRequest, ScheduleSwapCircle, Notification, ActivityEvent];
  try {
    await mongoose.connect(uri, { dbName: database, autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 10000 });
    assert.equal(mongoose.connection.db.databaseName, database);
    for (const model of models) { await model.createCollection(); await model.createIndexes(); }

    async function fixture() {
      const tag = oid().toString();
      const term = await AcademicTerm.create({ name: tag, termStart: '2026-01-01', termEnd: '2030-12-31',
        teachingStart: '2026-01-02', teachingEnd: '2030-12-30', advisingDeadline: '2030-12-01', swapDeadline: '2030-12-01' });
      const course = await Course.create({ code: `CIRCLE${tag}`, name: 'Circle course', creditHours: 4, contactHours: { lecture: 2 } });
      const students = await Student.create([1, 2, 3, 4].map((n) => ({
        fullName: `Circle student ${n}`, email: `circle.${tag}.${n}@student.guc.edu.eg`, studentId: `circle-${tag}-${n}`,
        passwordHash: 'test-fixture-only', type: 'Normal', role: 'NORMAL_STUDENT', active: true, accountStatus: 'ACTIVE',
        faculty: 'MET', major: 'CS', semester: 1, standing: 'Good Academic Standing', workflowStatus: 'Schedule Assigned',
      })));
      const groups = await ScheduleTemplate.create([1, 2, 3].map(n => ({ name: `${tag} Group ${n}`, groupNumber: String(n), major: 'CS', semester: 1, academicTerm: term._id, published: true })));
      const offering = await CourseOffering.create({ course: course._id, academicTerm: term._id, capacity: 4, enrolledCount: 4,
        scheduleSlots: groups.map((group, index) => ({ type: 'Lecture', group: group.groupNumber, meetingNumber: 1,
          day: ['Sunday', 'Monday', 'Tuesday'][index], period: 1, startTime: '08:15', endTime: '09:45', location: `H${index + 1}`,
          capacity: 2, enrolledCount: index === 0 ? 2 : 1 })) });
      const schedules = [];
      for (let i = 0; i < students.length; i++) {
        const index = i % 3, slot = offering.scheduleSlots[index];
        const schedule = await StudentSchedule.create({ student: students[i]._id, academicTerm: term._id, template: groups[index]._id,
          groupNumber: groups[index].groupNumber, status: 'Processed', complete: true, validationIssues: [], courses: [{
            offeringId: offering._id, courseCode: course.code, courseName: course.name, creditHours: 4,
            slots: [{ slotId: slot._id, type: slot.type, group: slot.group, meetingNumber: slot.meetingNumber, day: slot.day,
              period: slot.period, startTime: slot.startTime, endTime: slot.endTime, location: slot.location }],
          }] });
        schedules.push(schedule);
      }
      const requests = await ScheduleSwapRequest.create(students.slice(0, 3).map((student, index) => ({ requester: student._id,
        academicTerm: term._id, requesterSchedule: schedules[index]._id, circleOptIn: true,
        currentGroup: { templateId: groups[index]._id, name: groups[index].name, groupNumber: groups[index].groupNumber },
        currentSchedule: schedules[index].courses,
        desiredGroups: [{ templateId: groups[(index + 1) % 3]._id, name: groups[(index + 1) % 3].name, groupNumber: groups[(index + 1) % 3].groupNumber }],
      })));
      return { term, students, schedules, groups, offering, requests };
    }
    const invoke = async (handler, student, id, body = {}) => {
      const result = { status: 200 };
      await handler({ user: { id: String(student._id), role: 'NORMAL_STUDENT' }, params: { id: String(id) }, body, query: {} }, {
        status(code) { result.status = code; return this; }, json(value) { result.body = value; return this; },
      });
      return result;
    };

    await t.test('three confirmations rotate every schedule exactly once, preserve seats and notify participants', async () => {
      const f = await fixture();
      const beforeSeats = f.offering.scheduleSlots.map(slot => slot.enrolledCount);
      const proposals = await Promise.all([0, 1].map(index => findCircleForStudent(String(f.students[index]._id), String(f.term._id))));
      assert.ok(proposals.every(Boolean));
      assert.equal(String(proposals[0]._id), String(proposals[1]._id));
      const circle = proposals[0];
      await assert.rejects(decideCircle(String(f.students[3]._id), circle._id, 'accept'), /not found/);
      assert.equal((await decideCircle(String(f.students[0]._id), circle._id, 'accept')).status, 'Awaiting confirmations');
      const original = await StudentSchedule.findById(f.schedules[0]._id);
      assert.equal(original.groupNumber, '1');
      const responses = await Promise.all([1, 2].map(index => decideCircle(String(f.students[index]._id), circle._id, 'accept')));
      assert.ok(responses.some(item => item.status === 'Completed'));
      const records = await StudentSchedule.find({ _id: { $in: f.schedules.slice(0, 3).map(record => record._id) } }).sort('groupNumber');
      for (let i = 0; i < 3; i++) {
        const saved = records.find(record => String(record.student) === String(f.students[i]._id));
        assert.equal(saved.groupNumber, String((i + 1) % 3 + 1));
        assert.equal(String(saved.courses[0].slots[0].slotId), String(f.schedules[(i + 1) % 3].courses[0].slots[0].slotId));
      }
      assert.deepEqual((await CourseOffering.findById(f.offering._id)).scheduleSlots.map(slot => slot.enrolledCount), beforeSeats);
      assert.equal(await ScheduleSwapRequest.countDocuments({ academicTerm: f.term._id, status: 'Completed', completedCircle: circle._id, reservedCircle: null }), 3);
      assert.equal(await Notification.countDocuments({ relatedEntityId: circle._id, type: 'SWAP_CIRCLE_COMPLETED' }), 3);
      assert.equal((await decideCircle(String(f.students[0]._id), circle._id, 'accept')).status, 'Completed');
      assert.equal(await Notification.countDocuments({ relatedEntityId: circle._id, type: 'SWAP_CIRCLE_COMPLETED' }), 3);
      assert.ok(!JSON.stringify(serializeCircle(circle, f.students[0]._id)).includes(String(f.students[1]._id)));
    });

    await t.test('decline and withdrawal release reservations and direct swaps cannot take a reserved request', async () => {
      const f = await fixture();
      const circle = await findCircleForStudent(String(f.students[0]._id), String(f.term._id));
      const response = await invoke(completeSwapRequest, f.students[3], f.requests[2]._id, { termId: String(f.term._id) });
      assert.equal(response.status, 409);
      await decideCircle(String(f.students[1]._id), circle._id, 'decline');
      assert.equal(await ScheduleSwapRequest.countDocuments({ academicTerm: f.term._id, status: 'Open', reservedCircle: null }), 3);
      const second = await findCircleForStudent(String(f.students[0]._id), String(f.term._id));
      const withdrawn = await invoke(withdrawSwapRequest, f.students[0], f.requests[0]._id);
      assert.equal(withdrawn.status, 200);
      assert.equal((await ScheduleSwapCircle.findById(second._id)).status, 'Declined');
      assert.equal(await ScheduleSwapRequest.countDocuments({ reservedCircle: second._id }), 0);
      assert.equal(await findCircleForStudent(String(f.students[1]._id), String(f.term._id)), null);
    });

    await t.test('schedule changes and expiry invalidate consent before any schedule moves', async () => {
      const f = await fixture();
      const circle = await findCircleForStudent(String(f.students[0]._id), String(f.term._id));
      await StudentSchedule.updateOne({ _id: f.schedules[1]._id }, { $set: { 'courses.0.slots.0.location': 'H19' } });
      assert.equal((await decideCircle(String(f.students[0]._id), circle._id, 'accept')).status, 'Invalidated');
      assert.equal(await ScheduleSwapRequest.countDocuments({ reservedCircle: circle._id }), 0);
      assert.equal((await StudentSchedule.findById(f.schedules[0]._id)).groupNumber, '1');
      const g = await fixture();
      const expires = await findCircleForStudent(String(g.students[0]._id), String(g.term._id));
      await ScheduleSwapCircle.updateOne({ _id: expires._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      await refreshReservedCircle(expires._id);
      assert.equal((await ScheduleSwapCircle.findById(expires._id)).status, 'Expired');
      assert.equal(await ScheduleSwapRequest.countDocuments({ reservedCircle: expires._id }), 0);
    });

    await t.test('a failure during the second assignment rolls back the first assignment and final acceptance', async () => {
      const f = await fixture();
      const circle = await findCircleForStudent(String(f.students[0]._id), String(f.term._id));
      for (const index of [0, 1]) await decideCircle(String(f.students[index]._id), circle._id, 'accept');
      await mongoose.connection.db.command({
        collMod: StudentSchedule.collection.name,
        validator: { $nor: [{ student: f.students[1]._id, template: f.groups[2]._id }] }, validationLevel: 'strict', validationAction: 'error',
      });
      try { await assert.rejects(decideCircle(String(f.students[2]._id), circle._id, 'accept')); }
      finally { await mongoose.connection.db.command({ collMod: StudentSchedule.collection.name, validator: {} }); }
      for (let i = 0; i < 3; i++) assert.equal((await StudentSchedule.findById(f.schedules[i]._id)).groupNumber, String(i + 1));
      const pending = await ScheduleSwapCircle.findById(circle._id);
      assert.equal(pending.status, 'Awaiting confirmations');
      assert.equal(pending.participants.filter(item => item.acceptedAt).length, 2);
      assert.equal((await decideCircle(String(f.students[2]._id), circle._id, 'accept')).status, 'Completed');
    });
  } finally {
    // Only this uniquely named, explicitly selected disposable database is removed.
    try {
      if (mongoose.connection.db?.databaseName === database) await mongoose.connection.db.dropDatabase();
    } finally { await mongoose.disconnect(); }
  }
});
