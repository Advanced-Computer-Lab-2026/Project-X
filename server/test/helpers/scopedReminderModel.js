function scopedFilter(filter, scope) {
  return { $and: [filter || {}, scope] };
}

/** Restrict reminder test queries to one generated term and generated users. */
export function createScopedReminderModel({ ReminderModel, termId, userIds }) {
  const scope = { academicTerm: termId, recipientId: { $in: userIds } };
  const isGeneratedRecipient = (recipientId) => userIds.some((id) => String(id) === String(recipientId));

  return {
    find: (filter) => ReminderModel.find(scopedFilter(filter, scope)),
    findOne: (filter) => ReminderModel.findOne(scopedFilter(filter, scope)),
    findOneAndUpdate: (filter, update, options = {}) => {
      if (!options.upsert) return ReminderModel.findOneAndUpdate(scopedFilter(filter, scope), update, options);

      // Keep the exact unique identity as simple equalities. Wrapping it in $and
      // with scope repeats academicTerm, which MongoDB rejects for an upsert.
      if (!filter
        || Object.keys(filter).length !== 2
        || String(filter.academicTerm) !== String(termId)
        || !isGeneratedRecipient(filter.recipientId)) {
        throw new Error('FR-121 test refused an upsert outside its generated term and recipients.');
      }
      return ReminderModel.findOneAndUpdate(filter, update, options);
    },
    updateOne: (filter, update, options) => ReminderModel.updateOne(scopedFilter(filter, scope), update, options),
    updateMany: (filter, update, options) => ReminderModel.updateMany(scopedFilter(filter, scope), update, options),
    findById: (reminderId) => ReminderModel.findOne(scopedFilter({ _id: reminderId }, scope)),
  };
}
