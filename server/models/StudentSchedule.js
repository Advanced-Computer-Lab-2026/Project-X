import mongoose from 'mongoose';
import { assertCompleteCourses } from '../services/schedulingRules.js';

const studentScheduleSchema = new mongoose.Schema(
  {
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
    template: { type: mongoose.Schema.Types.ObjectId, ref: 'ScheduleTemplate' },
    academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
    status: { type: String, enum: ['Draft', 'Ready for Student Review', 'Processed'], default: 'Draft' },
    // FR-123 versioning is independent of Mongoose's __v document version key.
    // Older schedules intentionally remain unset until a tracked processing succeeds.
    scheduleVersion: { type: Number, min: 0 },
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
      // Reqs 90-95: set when the course was added by a paid/deferred extra-hours request. LOCKS the course: it can only
      // leave through a refund or cancellation (Req 102), never through the normal remove-course flow.
      extraHoursRequest: { type: mongoose.Schema.Types.ObjectId, ref: 'ExtraHoursRequest', default: null },
      slots: [{ slotId: { type: mongoose.Schema.Types.ObjectId, required: true }, type: { type: String, enum: ['Lecture', 'Tutorial', 'Lab'], required: true },
        meetingNumber: Number, group: String, day: String, period: Number, startTime: String, endTime: String, location: String }],
    }],
    // FR60: the Bachelor Project planned on this draft. Additional courses use the linked extra-hours request.
    bachelorProject: {
      type: new mongoose.Schema({
        season: { type: String, enum: ['Winter', 'Spring'], required: true },
        academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
        academicTermName: { type: String, default: '' },
        additionalCourses: [{
          _id: false,
          offeringId: { type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering', required: true },
          courseCode: { type: String, required: true },
          courseName: { type: String, required: true },
          creditHours: { type: Number, default: null, min: 0 },
          contactHours: { type: Number, default: null, min: 0 },
          category: { type: String, enum: ['Core', 'Humanities'], required: true },
        }],
        graduatingWithinOneYear: { type: Boolean, default: false },
        extraHoursRequest: { type: mongoose.Schema.Types.ObjectId, ref: 'ExtraHoursRequest', default: null },
        addedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        addedByRole: String,
        addedAt: Date,
        updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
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
      // Optional for historical entries created before FR-123.
      scheduleVersion: { type: Number, min: 1 },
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
