import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const envPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.env');
dotenv.config({ path: envPath });

import mongoose from 'mongoose';
import { Student } from '../models/Student.js';
import { hashPassword } from '../utils/password.js';
import { ROLES, ACCOUNT_STATUS } from '../constants/identity.js';

async function run() {
  if (!process.env.MONGO_URI) {
    throw new Error('MONGO_URI is required in server/.env');
  }

  await mongoose.connect(process.env.MONGO_URI, {
    serverSelectionTimeoutMS: 10000,
  });

  const dbName = mongoose.connection.name;
  console.log(`Connected to database: "${dbName}"`);

  if (dbName !== 'projectx_m2test_koks') {
    throw new Error(`Expected database "projectx_m2test_koks", but connected to "${dbName}"`);
  }

  const email = 'normal02@student.guc.edu.eg';
  const rawPassword = '12345678';

  const existing = await Student.findOne({ email });
  if (existing) {
    console.log(`Student with email ${email} already exists:`, existing.toJSON());
    await mongoose.disconnect();
    return;
  }

  // Find existing student IDs to ensure uniqueness
  const existingIds = new Set(await Student.distinct('studentId'));
  let candidateId = '61-00002';
  let counter = 2;
  while (existingIds.has(candidateId)) {
    counter++;
    candidateId = `61-${String(counter).padStart(5, '0')}`;
  }

  const passwordHash = await hashPassword(rawPassword);

  const student = new Student({
    fullName: 'Normal Student 02',
    email,
    passwordHash,
    studentId: candidateId,
    type: 'Normal',
    role: ROLES.NORMAL_STUDENT,
    accountStatus: ACCOUNT_STATUS.ACTIVE,
    faculty: 'MET',
    major: 'CS',
    semester: 1,
    standing: 'Good Academic Standing',
    active: true,
    workflowStatus: 'Not Started',
    advisor: null,
    blockingStep: '',
    pendingRequestType: 'None',
    preferences: [],
    authVersion: 0,
  });

  await student.validate();
  await student.save();

  console.log('✅ Normal student created successfully:');
  console.log({
    id: student._id.toString(),
    studentId: student.studentId,
    fullName: student.fullName,
    email: student.email,
    type: student.type,
    role: student.role,
    faculty: student.faculty,
    major: student.major,
    semester: student.semester,
    standing: student.standing,
    accountStatus: student.accountStatus,
    workflowStatus: student.workflowStatus,
    active: student.active,
  });

  await mongoose.disconnect();
}

run().catch((err) => {
  console.error('❌ Error creating student:', err);
  process.exit(1);
});
