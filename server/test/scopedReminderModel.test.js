import assert from 'node:assert/strict';
import { test } from 'node:test';
import mongoose from 'mongoose';
import { AdvisorDeadlineReminder } from '../models/AdvisorDeadlineReminder.js';
import { createScopedReminderModel } from './helpers/scopedReminderModel.js';

test('FR-121 scoped upsert sends one academicTerm equality to Mongoose and MongoDB', async () => {
  const termId = new mongoose.Types.ObjectId();
  const recipientId = new mongoose.Types.ObjectId();
  let captured;
  const originalFindOneAndUpdate = AdvisorDeadlineReminder.collection.findOneAndUpdate;
  AdvisorDeadlineReminder.collection.findOneAndUpdate = async (filter, update, options) => {
    captured = { filter, update, options };
    return {
      _id: new mongoose.Types.ObjectId(),
      academicTerm: termId,
      recipientId,
      recipientRole: 'ADVISOR',
      deadlineAt: new Date('2026-01-15T12:00:00Z'),
      targetLocalDate: '2026-01-08',
      leadDays: 7,
      timeZone: 'Africa/Cairo',
      scheduleCount: 1,
    };
  };

  try {
    const scopedModel = createScopedReminderModel({
      ReminderModel: AdvisorDeadlineReminder,
      termId,
      userIds: [recipientId],
    });
    const insert = { $setOnInsert: {
      recipientRole: 'ADVISOR',
      deadlineAt: new Date('2026-01-15T12:00:00Z'),
      targetLocalDate: '2026-01-08',
      leadDays: 7,
      timeZone: 'Africa/Cairo',
      scheduleCount: 1,
    } };
    assert.throws(() => scopedModel.findOneAndUpdate({
      $and: [
        { academicTerm: termId, recipientId },
        { academicTerm: termId, recipientId: { $in: [recipientId] } },
      ],
    }, insert, { upsert: true }), /refused an upsert/);
    await scopedModel.findOneAndUpdate(
      { academicTerm: termId, recipientId },
      insert,
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
    ).lean();
  } finally {
    AdvisorDeadlineReminder.collection.findOneAndUpdate = originalFindOneAndUpdate;
  }

  assert.ok(captured);
  assert.equal(captured.filter instanceof Object, true);
  assert.equal('$and' in captured.filter, false);
  assert.deepEqual(Object.keys(captured.filter).sort(), ['academicTerm', 'recipientId']);
  assert.equal(String(captured.filter.academicTerm), String(termId));
  assert.equal(String(captured.filter.recipientId), String(recipientId));
  assert.equal(Object.hasOwn(captured.update.$setOnInsert, 'academicTerm'), false);
  assert.equal(Object.hasOwn(captured.update.$setOnInsert, 'recipientId'), false);
  assert.equal(captured.options.upsert, true);
});
