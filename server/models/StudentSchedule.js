import mongoose from 'mongoose';
import { assertCompleteCourses } from '../services/schedulingRules.js';

const studentScheduleSchema = new mongoose.Schema(
  {
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
    template: { type: mongoose.Schema.Types.ObjectId, ref: 'ScheduleTemplate' },
    academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
    status: { type: String, enum: ['Draft', 'Ready for Student Review', 'Processed'], default: 'Draft' },
    validationIssues: [String],
    complete: { type: Boolean, default: false },
    groupNumber: String,
    processedAt: Date,
    courses: [{
      offeringId: { type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering', required: true },
      courseCode: { type: String, required: true },
      courseName: { type: String, required: true },
      creditHours: { type: Number, default: null },
      // Set by the advising draft flow (Req 63): failed/unattended courses selected as mandatory.
      mandatory: { type: Boolean, default: false },
      slots: [{ slotId: { type: mongoose.Schema.Types.ObjectId, required: true }, type: { type: String, enum: ['Lecture', 'Tutorial', 'Lab'], required: true },
        meetingNumber: Number, group: String, day: String, period: Number, startTime: String, endTime: String, location: String }],
    }],
    // FR60: the Bachelor Project of an eligible student and its additional courses. The additional courses are
    // extra hours: they stay here, outside `courses`, until the extra-hours request is approved and paid.
    bachelorProject: {
      type: new mongoose.Schema({
        // Chosen by the Advisor/Coordinator; it does not have to match this schedule's own term.
        season: { type: String, enum: ['Winter', 'Spring'], required: true },
        // The term of that season the additional courses were validated against (null when none exists yet).
        academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', default: null },
        academicTermName: { type: String, default: null },
        additionalCourses: [{
          offeringId: { type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering', required: true },
          courseCode: { type: String, required: true },
          courseName: { type: String, required: true },
          creditHours: { type: Number, required: true },
          category: { type: String, enum: ['Core', 'Humanities'], required: true },
        }],
        extraHours: {
          requestedHours: { type: Number, min: 0, default: 0 },
          approvalStatus: { type: String, enum: ['Not Required', 'Pending Approval', 'Approved', 'Rejected'], default: 'Not Required' },
          paymentStatus: { type: String, enum: ['Not Required', 'Not Started', 'Awaiting Payment', 'Paid'], default: 'Not Required' },
        },
        addedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        addedByRole: String,
        updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        addedAt: Date,
        updatedAt: Date,
      }, { _id: false }),
      default: null,
    },
    // FR80-82: every review, processing and reopening action, who did it, and the reopening reason.
    workflowHistory: [{
      action: { type: String, enum: ['Ready for Student Review', 'Processed', 'Reopened'], required: true },
      reason: { type: String, trim: true, maxlength: 500 },
      by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      byName: String,
      byEmail: String,
      byRole: String,
      at: { type: Date, default: Date.now },
    }],
  },
  { timestamps: true }
);

// Compound unique constraint: a student can only have one schedule per academic term
studentScheduleSchema.pre('validate', function () {
  if (this.status === 'Draft') return;
  if (!this.complete || this.validationIssues.length) this.invalidate('status', 'Only complete schedules without blocking issues may be review-ready or processed.');
  try { assertCompleteCourses(this.courses); } catch (error) { this.invalidate('courses', error.message); }
});
studentScheduleSchema.index({ student: 1, academicTerm: 1 }, { unique: true });

const StudentSchedule = mongoose.model('StudentSchedule', studentScheduleSchema);

export default StudentSchedule;
