import mongoose from 'mongoose';
import AcademicTerm from '../models/AcademicTerm.js';

const termFields = ['name','termStart','termEnd','teachingStart','teachingEnd','advisingDeadline','swapDeadline'];
const pickTermFields = (source) => Object.fromEntries(termFields.filter((field) => source[field] !== undefined).map((field) => [field,source[field]]));
const sendError = (res,status,message,fields) => res.status(status).json({ error:{ message,...(fields ? {fields} : {}) } });

const validateTerm = (term) => {
  const fields = {};
  termFields.forEach((field) => { if (term[field] === undefined || term[field] === null || String(term[field]).trim() === '') fields[field] = 'This field is required.'; });
  const dates = Object.fromEntries(termFields.filter((field) => field !== 'name').map((field) => [field,new Date(term[field])]));
  Object.entries(dates).forEach(([field,date]) => { if (term[field] && Number.isNaN(date.getTime())) fields[field] = 'Enter a valid date.'; });
  if (!Object.keys(fields).length) {
    if (dates.termEnd < dates.termStart) fields.termEnd = 'Term end must be on or after term start.';
    if (dates.teachingEnd < dates.teachingStart) fields.teachingEnd = 'Teaching end must be on or after teaching start.';
    if (dates.teachingStart < dates.termStart || dates.teachingEnd > dates.termEnd) fields.teachingStart = 'Teaching dates must fall within the term dates.';
  }
  return fields;
};

export const getAcademicTerms = async (req,res) => {
  try { res.json(await AcademicTerm.find().sort({termStart:-1})); }
  catch { sendError(res,500,'Unable to load academic terms. Please try again later.'); }
};

export const createAcademicTerm = async (req,res) => {
  const term = pickTermFields(req.body);
  const fields = validateTerm(term);
  if (Object.keys(fields).length) return sendError(res,400,'Please correct the academic term details.',fields);
  try { res.status(201).json(await AcademicTerm.create(term)); }
  catch (error) {
    if (error?.name === 'ValidationError') return sendError(res,400,'Please correct the academic term details.',Object.fromEntries(Object.entries(error.errors).map(([field,item]) => [field,item.message])));
    sendError(res,500,'Unable to create the academic term. Please try again later.');
  }
};

export const updateAcademicTerm = async (req,res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return sendError(res,400,'The academic term id is invalid.');
  try {
    const existing = await AcademicTerm.findById(req.params.id);
    if (!existing) return sendError(res,404,'Academic term not found.');
    const fields = validateTerm({...existing.toObject(),...pickTermFields(req.body)});
    if (Object.keys(fields).length) return sendError(res,400,'Please correct the academic term details.',fields);
    Object.assign(existing,pickTermFields(req.body));
    res.json(await existing.save());
  } catch (error) {
    if (error?.name === 'ValidationError') return sendError(res,400,'Please correct the academic term details.',Object.fromEntries(Object.entries(error.errors).map(([field,item]) => [field,item.message])));
    sendError(res,500,'Unable to update the academic term. Please try again later.');
  }
};
