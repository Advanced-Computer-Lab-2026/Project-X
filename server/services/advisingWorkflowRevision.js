import Student from '../models/Student.js';

// All blocker-changing transitions write this Student document in the same
// transaction as their authoritative record. Schedule processing writes the
// same document, so snapshot transactions conflict instead of committing a
// readiness decision against stale request state. $inc also initializes the
// field for legacy students that predate workflowRevision.
export async function advanceAdvisingWorkflowRevision(studentId, session, set = null) {
  if (!session) throw new Error('Advising workflow revision requires a transaction session.');
  const update = { $inc: { workflowRevision: 1 } };
  if (set && Object.keys(set).length) update.$set = set;
  const result = await Student.updateOne({ _id: studentId }, update, { session });
  if (result.matchedCount !== 1) {
    throw new Error('The advising workflow changed, but its student revision could not be advanced.');
  }
  return result;
}
