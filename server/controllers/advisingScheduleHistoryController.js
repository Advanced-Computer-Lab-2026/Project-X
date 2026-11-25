import mongoose from 'mongoose';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import AcademicTerm from '../models/AcademicTerm.js';
import { resolveWorkflowHistoryVersions } from '../services/scheduleVersion.js';
import { matchesScheduleHistoryEntry, parseScheduleHistoryFilters, scheduleHistoryMatch } from '../services/scheduleHistoryFilters.js';

const ACTIONS = new Set(['Processed', 'Reopened']);
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

const fail = (res, status, code, message, hint) => res.status(status).json({
  success: false,
  error: { code, message, hint },
});

function pagination(query) {
  const rawPage = query.page ?? '1';
  const rawPageSize = query.pageSize ?? String(DEFAULT_PAGE_SIZE);
  if (typeof rawPage !== 'string' || !/^[1-9]\d{0,5}$/.test(rawPage)) return null;
  if (typeof rawPageSize !== 'string' || !/^[1-9]\d{0,2}$/.test(rawPageSize)) return null;
  const page = Number(rawPage);
  const pageSize = Number(rawPageSize);
  if (!Number.isSafeInteger(page) || !Number.isSafeInteger(pageSize) || pageSize > MAX_PAGE_SIZE) return null;
  return { page, pageSize, skip: (page - 1) * pageSize };
}

function publicEntry({ studentId, scheduleId, academicTerm, entry, scheduleHistory }) {
  const resolved = resolveWorkflowHistoryVersions(scheduleHistory || []);
  const index = (scheduleHistory || []).findIndex((item) => String(item._id) === String(entry._id));
  const version = index >= 0 ? resolved[index].scheduleVersion : null;
  return {
    studentId,
    scheduleId: String(scheduleId),
    academicTerm: academicTerm?.name || null,
    action: entry.action,
    scheduleVersion: version,
    staffFullName: entry.byName || null,
    staffEmail: entry.byEmail || null,
    staffRole: entry.byRole || null,
    at: entry.at || null,
    reason: entry.action === 'Reopened' ? (entry.reason || '') : null,
  };
}

function validateStudentIdentifier(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const identifier = value.trim();
  if (/^\d{2}-\d{4,5}$/.test(identifier)) return { studentId: identifier, type: 'Advising' };
  if (mongoose.isValidObjectId(identifier)) return { _id: identifier, type: 'Advising' };
  return false;
}

export async function getStudentScheduleHistory(req, res, next) {
  const page = pagination(req.query);
  if (!page) return fail(res, 400, 'INVALID_PAGINATION', 'The history page is invalid.', 'Use a positive page and a page size from 1 to 100.');
  const parsedFilters = parseScheduleHistoryFilters(req.query);
  if (parsedFilters.error) return fail(res, 400, 'INVALID_HISTORY_FILTER', parsedFilters.error, 'Use an action from the list, valid YYYY-MM-DD dates, and a search of at most 100 characters.');
  const { filters } = parsedFilters;
  const filter = validateStudentIdentifier(req.params.studentId);
  if (filter === false || !filter) return fail(res, 400, 'INVALID_STUDENT_ID', 'The advising student identifier is invalid.', 'Open an advising student from the directory and try again.');

  try {
    const student = await Student.findOne(filter).select('_id studentId type').lean();
    if (!student) return fail(res, 404, 'ADVISING_STUDENT_NOT_FOUND', 'The advising student was not found.', 'Refresh the advising directory and select a current student.');

    const schedules = await StudentSchedule.find({ student: student._id })
      .select('_id academicTerm workflowHistory')
      .populate('academicTerm', 'name')
      .lean();
    const entries = schedules.flatMap((schedule) => {
      const history = schedule.workflowHistory || [];
      const versioned = resolveWorkflowHistoryVersions(history);
      return history.flatMap((entry, index) => ACTIONS.has(entry.action) ? [{
        studentId: student.studentId,
        scheduleId: String(schedule._id),
        academicTerm: schedule.academicTerm?.name || null,
        action: entry.action,
        scheduleVersion: versioned[index]?.scheduleVersion ?? null,
        staffFullName: entry.byName || null,
        staffEmail: entry.byEmail || null,
        staffRole: entry.byRole || null,
        at: entry.at || null,
        reason: entry.action === 'Reopened' ? (entry.reason || '') : null,
      }] : []);
    }).filter((entry) => matchesScheduleHistoryEntry(entry, student.studentId, filters))
      .sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0) || a.scheduleId.localeCompare(b.scheduleId));

    return res.json({ entries: entries.slice(page.skip, page.skip + page.pageSize), page: page.page,
      pageSize: page.pageSize, total: entries.length, hasMore: page.skip + page.pageSize < entries.length });
  } catch (error) { return next(error); }
}

export async function getGlobalScheduleHistory(req, res, next) {
  const page = pagination(req.query);
  if (!page) return fail(res, 400, 'INVALID_PAGINATION', 'The history page is invalid.', 'Use a positive page and a page size from 1 to 100.');
  const parsedFilters = parseScheduleHistoryFilters(req.query);
  if (parsedFilters.error) return fail(res, 400, 'INVALID_HISTORY_FILTER', parsedFilters.error, 'Use an action from the list, valid YYYY-MM-DD dates, and a search of at most 100 characters.');
  const { filters } = parsedFilters;

  try {
    const pipeline = [
      { $lookup: { from: Student.collection.name, localField: 'student', foreignField: '_id', as: 'studentRecord' } },
      { $unwind: '$studentRecord' },
      { $match: { 'studentRecord.type': 'Advising' } },
      { $set: { fullHistory: '$workflowHistory' } },
      { $unwind: { path: '$workflowHistory', includeArrayIndex: 'historyIndex' } },
      { $match: scheduleHistoryMatch(filters) },
      { $sort: { 'workflowHistory.at': -1, _id: 1, historyIndex: -1 } },
      { $facet: {
        entries: [
          { $skip: page.skip }, { $limit: page.pageSize },
          { $project: {
            studentId: '$studentRecord.studentId', scheduleId: '$_id', academicTerm: 1,
            entry: '$workflowHistory', fullHistory: 1,
          } },
        ],
        total: [{ $count: 'value' }],
      } },
    ];
    const [result = { entries: [], total: [] }] = await StudentSchedule.aggregate(pipeline);
    const termIds = [...new Set(result.entries.map((item) => String(item.academicTerm)).filter(Boolean))];
    const terms = termIds.length
      ? await AcademicTerm.find({ _id: { $in: termIds } }).select('_id name').lean()
      : [];
    const termNames = new Map(terms.map((term) => [String(term._id), term.name]));
    const entries = result.entries.map((item) => {
      const output = publicEntry({
        studentId: item.studentId,
        scheduleId: item.scheduleId,
        academicTerm: { name: termNames.get(String(item.academicTerm)) },
        entry: item.entry,
        scheduleHistory: item.fullHistory,
      });
      return output;
    });
    const total = result.total[0]?.value || 0;
    return res.json({ entries, page: page.page, pageSize: page.pageSize, total,
      hasMore: page.skip + entries.length < total });
  } catch (error) { return next(error); }
}
