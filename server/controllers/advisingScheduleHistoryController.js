import mongoose from 'mongoose';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import AcademicTerm from '../models/AcademicTerm.js';
import { resolveWorkflowHistoryVersions } from '../services/scheduleVersion.js';
import {
  matchesScheduleHistoryEntry,
  parseScheduleHistoryFilters,
  scheduleHistoryCsvHeader,
  scheduleHistoryCsvRow,
  scheduleHistoryMatch,
} from '../services/scheduleHistoryFilters.js';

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
  const history = scheduleHistory || [];
  const resolved = resolveWorkflowHistoryVersions(history);
  const index = history.findIndex((item) => String(item._id) === String(entry._id));
  const version = index >= 0 ? resolved[index].scheduleVersion : null;
  const systemActor = entry.byRole === 'SYSTEM';
  const hasProcessedVersion = index >= 0 && history.slice(0, index).some((item) => item.action === 'Processed');
  const notYetProcessed = systemActor && entry.action === 'Reopened' && !hasProcessedVersion;
  return {
    studentId,
    scheduleId: String(scheduleId),
    academicTerm: academicTerm?.name || null,
    action: entry.action,
    scheduleVersion: version,
    scheduleVersionLabel: version == null ? (notYetProcessed ? 'Not yet processed' : 'Not recorded') : String(version),
    staffFullName: entry.byName || null,
    staffEmail: entry.byEmail || null,
    staffEmailStatus: systemActor ? 'NOT_APPLICABLE' : null,
    staffRole: systemActor ? 'System' : (entry.byRole || null),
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

function globalHistoryPipeline(filters) {
  return [
    { $lookup: { from: Student.collection.name, localField: 'student', foreignField: '_id', as: 'studentRecord' } },
    { $unwind: '$studentRecord' },
    { $match: { 'studentRecord.type': 'Advising' } },
    { $set: { fullHistory: '$workflowHistory' } },
    { $unwind: { path: '$workflowHistory', includeArrayIndex: 'historyIndex' } },
    { $match: scheduleHistoryMatch(filters) },
    { $sort: { 'workflowHistory.at': -1, _id: 1, historyIndex: -1 } },
  ];
}

function globalHistoryExportPipeline(filters) {
  return [...globalHistoryPipeline(filters), {
    $project: {
      studentId: '$studentRecord.studentId', scheduleId: '$_id', academicTerm: 1,
      entry: '$workflowHistory', fullHistory: 1,
    },
  }];
}

function globalEntry(item, termNames) {
  return publicEntry({
    studentId: item.studentId,
    scheduleId: item.scheduleId,
    academicTerm: { name: termNames.get(String(item.academicTerm)) },
    entry: item.entry,
    scheduleHistory: item.fullHistory,
  });
}

function selectedHistoryEntries(schedules, studentId, filters) {
  return schedules.flatMap((schedule) => {
    const history = schedule.workflowHistory || [];
    return history.flatMap((entry) => ACTIONS.has(entry.action) ? [publicEntry({
      studentId,
      scheduleId: schedule._id,
      academicTerm: schedule.academicTerm,
      entry,
      scheduleHistory: history,
    })] : []);
  }).filter((entry) => matchesScheduleHistoryEntry(entry, studentId, filters))
    .sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0) || a.scheduleId.localeCompare(b.scheduleId));
}

async function* historyCsvRows({ studentId, student, filters }) {
  // UTF-8 BOM keeps Arabic and other Unicode readable in common spreadsheet tools.
  yield `\uFEFF${scheduleHistoryCsvHeader()}\r\n`;
  if (studentId !== undefined) {
    const schedules = await StudentSchedule.find({ student: student._id })
      .select('_id academicTerm workflowHistory').populate('academicTerm', 'name').lean();
    for (const entry of selectedHistoryEntries(schedules, student.studentId, filters)) {
      yield `${scheduleHistoryCsvRow(entry)}\r\n`;
    }
    return;
  }

  const cursor = StudentSchedule.aggregate(globalHistoryExportPipeline(filters)).cursor({ batchSize: 500 });
  const termNameCache = new Map();
  try {
    for await (const item of cursor) {
      const termId = String(item.academicTerm || '');
      if (termId && !termNameCache.has(termId)) {
        const term = await AcademicTerm.findById(termId).select('_id name').lean();
        termNameCache.set(termId, term?.name || null);
      }
      yield `${scheduleHistoryCsvRow(globalEntry(item, termNameCache))}\r\n`;
    }
  } finally {
    await cursor.close();
  }
}

export async function exportStudentScheduleHistory(req, res, next) {
  return exportScheduleHistory(req, res, next, req.params.studentId);
}

export async function exportGlobalScheduleHistory(req, res, next) {
  return exportScheduleHistory(req, res, next);
}

async function exportScheduleHistory(req, res, next, studentId) {
  const parsedFilters = parseScheduleHistoryFilters(req.query);
  if (parsedFilters.error) return fail(res, 400, 'INVALID_HISTORY_FILTER', parsedFilters.error, 'Use an action from the list, valid YYYY-MM-DD dates, and a search of at most 100 characters.');

  let student;
  if (studentId !== undefined) {
    const identifier = validateStudentIdentifier(studentId);
    if (!identifier || identifier === false) return fail(res, 400, 'INVALID_STUDENT_ID', 'The advising student identifier is invalid.', 'Open an advising student from the directory and try again.');
    try {
      student = await Student.findOne(identifier).select('_id studentId type').lean();
    } catch (error) { return next(error); }
    if (!student) return fail(res, 404, 'ADVISING_STUDENT_NOT_FOUND', 'The advising student was not found.', 'Refresh the advising directory and select a current student.');
  }

  const filename = studentId === undefined ? 'schedule-activity-history.csv' : 'student-schedule-activity-history.csv';
  res.set('Cache-Control', 'no-store');
  res.attachment(filename);
  res.type('text/csv; charset=utf-8');
  try {
    await pipeline(Readable.from(historyCsvRows({ studentId, student, filters: parsedFilters.filters })), res);
  } catch (error) {
    if (res.headersSent) {
      if (!res.destroyed) res.destroy();
      return;
    }
    return next(error);
  }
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
    const entries = selectedHistoryEntries(schedules, student.studentId, filters);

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
      ...globalHistoryPipeline(filters),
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
    const entries = result.entries.map((item) => globalEntry(item, termNames));
    const total = result.total[0]?.value || 0;
    return res.json({ entries, page: page.page, pageSize: page.pageSize, total,
      hasMore: page.skip + entries.length < total });
  } catch (error) { return next(error); }
}
