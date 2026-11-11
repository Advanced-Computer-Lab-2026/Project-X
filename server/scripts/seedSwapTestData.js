import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const envPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.env');
dotenv.config({ path: envPath });

import mongoose from 'mongoose';
import Student from '../models/Student.js';
import AcademicTerm from '../models/AcademicTerm.js';
import StudentSchedule from '../models/StudentSchedule.js';
import ScheduleTemplate from '../models/ScheduleTemplate.js';

async function seed() {
  await mongoose.connect(process.env.MONGO_URI);
  console.log('Connected to database:', mongoose.connection.name);

  // 1. Find normal02
  const normal02 = await Student.findOne({ email: 'normal02@student.guc.edu.eg' });
  if (!normal02) {
    throw new Error('Student normal02@student.guc.edu.eg not found. Run createNormalStudent.js first.');
  }

  // 2. Find Winter 2026 term
  const term = await AcademicTerm.findOne({ name: 'Winter 2026' });
  if (!term) {
    throw new Error('Academic term "Winter 2026" not found.');
  }

  // Ensure swapDeadline is in the future
  const futureDate = new Date('2026-11-30T23:59:59.000Z');
  if (new Date(term.swapDeadline) < new Date()) {
    term.swapDeadline = futureDate;
    await term.save();
    console.log('Updated swapDeadline to future date:', term.swapDeadline);
  }

  // 3. Find template for Group 1
  const template1 = await ScheduleTemplate.findOne({
    academicTerm: term._id,
    groupNumber: '1',
  });
  if (!template1) {
    throw new Error('Group 1 template not found in Winter 2026.');
  }

  // 4. Find reference processed schedule from basmala
  const basmala = await Student.findOne({ email: 'basmala.aly@student.guc.edu.eg' });
  const basmalaSchedule = await StudentSchedule.findOne({
    student: basmala._id,
    academicTerm: term._id,
    status: 'Processed',
  });

  if (!basmalaSchedule || !basmalaSchedule.courses?.length) {
    throw new Error('Basmala processed schedule not found for copying course slots.');
  }

  // 5. Upsert processed StudentSchedule for normal02
  let schedule = await StudentSchedule.findOne({
    student: normal02._id,
    academicTerm: term._id,
  });

  if (!schedule) {
    schedule = new StudentSchedule({
      student: normal02._id,
      academicTerm: term._id,
      template: template1._id,
      groupNumber: '1',
      status: 'Processed',
      complete: true,
      validationIssues: [],
      courses: basmalaSchedule.courses,
      processedAt: new Date(),
    });
  } else {
    schedule.template = template1._id;
    schedule.groupNumber = '1';
    schedule.status = 'Processed';
    schedule.complete = true;
    schedule.validationIssues = [];
    schedule.courses = basmalaSchedule.courses;
    schedule.processedAt = new Date();
  }

  await schedule.save();
  console.log('✅ Assigned processed schedule to normal02 in Group 1 (Winter 2026)');

  // 6. Update student workflow status
  normal02.workflowStatus = 'Schedule Assigned';
  await normal02.save();
  console.log('✅ Updated normal02 workflowStatus to "Schedule Assigned"');

  // 7. Check if Group 3 can also be seeded so student has multiple desired groups
  const template2 = await ScheduleTemplate.findOne({
    academicTerm: term._id,
    groupNumber: '2',
  });

  const existingGroup3 = await ScheduleTemplate.findOne({
    academicTerm: term._id,
    groupNumber: '3',
  });

  if (!existingGroup3 && template2) {
    const t3 = new ScheduleTemplate({
      name: 'CS Semester 1 - Group 3 (TEST)',
      academicTerm: term._id,
      major: 'CS',
      semester: 1,
      groupNumber: '3',
      published: true,
      revision: 0,
    });
    await t3.save();

    // Copy template offerings from template 2 to template 3
    const t2Offerings = await mongoose.connection.db
      .collection('scheduletemplateofferings')
      .find({ template: template2._id })
      .toArray();

    if (t2Offerings.length > 0) {
      const t3Offerings = t2Offerings.map((o) => ({
        ...o,
        _id: new mongoose.Types.ObjectId(),
        template: t3._id,
        createdAt: new Date(),
        updatedAt: new Date(),
      }));
      await mongoose.connection.db.collection('scheduletemplateofferings').insertMany(t3Offerings);
      console.log('✅ Created published Group 3 template with same courses for multi-group selection test');
    }
  }

  console.log('\n--- Summary of Seeding ---');
  console.log(`Student: ${normal02.email} (${normal02.studentId})`);
  console.log(`Term: ${term.name} (Deadline: ${term.swapDeadline.toISOString()})`);
  console.log(`Current Group: 1 (Processed Schedule: ${schedule._id})`);
  console.log(`Available Eligible Groups to swap to: Group 2, Group 3`);

  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error('❌ Seeding failed:', err);
  process.exit(1);
});

