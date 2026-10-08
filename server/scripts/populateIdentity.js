import 'dotenv/config';
import mongoose from 'mongoose';
import { randomInt } from 'node:crypto';
import { User } from '../src/models/User.js';
import { Student } from '../src/models/Student.js';
import { ROLES, ACCOUNT_STATUS, STAFF_ROLES, STUDENT_ROLES } from '../src/constants/identity.js';
import { hashPassword, comparePassword } from '../src/utils/password.js';

const staff = [
  { fullName: 'Evaluation Coordinator', email: 'evaluation.coordinator@guc.edu.eg', role: ROLES.COORDINATOR },
  { fullName: 'Evaluation Administrator', email: 'evaluation.administrator@guc.edu.eg', role: ROLES.ADMINISTRATOR },
];
const validHash = (value) => typeof value === 'string' && /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(value);
function references(value, ids) {
  if (value?.toHexString) return ids.has(value.toHexString());
  if (Array.isArray(value)) return value.some((item) => references(item, ids));
  return value && typeof value === 'object' && Object.values(value).some((item) => references(item, ids));
}

async function populate() {
  if (!process.env.MONGO_URI || !process.env.SEED_INITIAL_PASSWORD) throw new Error('Set MONGO_URI and SEED_INITIAL_PASSWORD in server/.env.');
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });
  const initialHash = await hashPassword(process.env.SEED_INITIAL_PASSWORD);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const db = mongoose.connection.db;
      const users = db.collection('users');
      const students = db.collection('students');
      const allUsers = await users.find({}, { session }).toArray();
      const allStudents = await students.find({}, { session }).toArray();
      const oldStudents = allUsers.filter((u) => STUDENT_ROLES.includes(u.role));
      const staffUsers = allUsers.filter((u) => STAFF_ROLES.includes(u.role));
      if (oldStudents.length + staffUsers.length !== allUsers.length) throw new Error('Unknown User role; resolve before migration.');
      const removedIds = new Set(oldStudents.map((u) => String(u._id)));
      // Abort rather than remove identities referenced by another module.
      for (const c of await db.listCollections({}, { nameOnly: true }).toArray()) {
        if (['users', 'students'].includes(c.name)) continue;
        for await (const document of db.collection(c.name).find({}, { session })) {
          if (references(document, removedIds)) throw new Error(`${c.name} references a student User ID; coordinate migration first.`);
        }
      }
      if (staffUsers.some((u) => references(u, removedIds))) throw new Error('Staff references a student User ID.');
      const advising = allStudents.filter((s) => s.type === 'Advising');
      for (let i = advising.length - 1; i > 0; i--) {
        const j = randomInt(i + 1);
        [advising[i], advising[j]] = [advising[j], advising[i]];
      }
      const majors = new Map(advising.map((s, i) => [String(s._id), i % 2 ? 'DMET' : 'CS']));
      const emails = new Set();
      const studentIds = new Set();
      const consumed = new Set();
      const planned = [];
      for (const source of allStudents) {
        const account = source.userId ? oldStudents.find((u) => u._id.equals(source.userId))
          : oldStudents.find((u) => u.email === source.email);
        if (source.userId && !account) throw new Error('Student userId has no corresponding account.');
        if (account && account.email !== source.email) throw new Error('Student identity email mismatch.');
        if (account) consumed.add(String(account._id));
        const role = source.type === 'Advising' ? ROLES.ADVISING_STUDENT : source.type === 'Normal' ? ROLES.NORMAL_STUDENT : null;
        if (!role || (account && account.role !== role)) throw new Error('Student role/type mismatch.');
        if (source.passwordHash && account?.passwordHash && source.passwordHash !== account.passwordHash) throw new Error('Conflicting student password hashes.');
        const passwordHash = source.passwordHash || account?.passwordHash || initialHash;
        if (!validHash(passwordHash)) throw new Error('Invalid bcrypt hash; credentials were not overwritten.');
        const email = source.email.trim().toLowerCase();
        if (emails.has(email) || studentIds.has(source.studentId)) throw new Error('Duplicate student email or student ID.');
        emails.add(email);
        studentIds.add(source.studentId);
        const fields = {
          fullName: account?.fullName || source.fullName,
          email, passwordHash, role,
          accountStatus: account?.accountStatus || source.accountStatus || (source.active === false ? ACCOUNT_STATUS.INACTIVE : ACCOUNT_STATUS.ACTIVE),
          major: source.type === 'Advising' && account ? majors.get(String(source._id)) : source.major === 'MET' ? 'CS' : source.major,
        };
        const candidate = new Student({ ...source, ...fields });
        await candidate.validate();
        if (candidate.advisor && !staffUsers.some((u) => u.role === ROLES.ADVISOR && u._id.equals(candidate.advisor))) throw new Error('Assigned advisor is not an existing staff Advisor.');
        const retained = { ...source };
        delete retained.userId;
        if (references(retained, removedIds)) throw new Error('Student has another reference to a removed identity.');
        planned.push({ source, fields });
      }
      if (consumed.size !== oldStudents.length) throw new Error('Student account without a profile; no identities removed.');
      for (const entry of staff) {
        const match = staffUsers.find((u) => u.email === entry.email);
        if (match && match.role !== entry.role) throw new Error('Staff seed email has a conflicting role.');
        if (!match) staffUsers.push({ ...entry, _id: new mongoose.Types.ObjectId(), passwordHash: initialHash, accountStatus: ACCOUNT_STATUS.ACTIVE });
      }
      for (const account of staffUsers) {
        if (emails.has(account.email)) throw new Error('Duplicate email across staff and students.');
        emails.add(account.email);
        await new User(account).validate();
        if (!validHash(account.passwordHash)) throw new Error('Staff needs a valid bcrypt hash.');
      }
      const now = new Date();
      for (const { source, fields } of planned) await students.updateOne({ _id: source._id }, { $set: { ...fields, updatedAt: now }, $unset: { userId: '' } }, { session });
      for (const account of staffUsers) {
        const { _id, fullName, email, passwordHash, role, accountStatus } = account;
        await users.updateOne({ _id }, { $set: { fullName, email, passwordHash, role, accountStatus, updatedAt: now }, $setOnInsert: { createdAt: now, __v: 0 } }, { upsert: true, session });
      }
      if (oldStudents.length) await users.deleteMany({ _id: { $in: oldStudents.map((u) => u._id) } }, { session });
    });
  } finally { await session.endSession(); }
  await User.createIndexes();
  await Student.createIndexes();
  const accounts = [...await User.find({}).select('+passwordHash'), ...await Student.find({}).select('+passwordHash')];
  const counts = {};
  let initialPasswordAccounts = 0;
  for (const account of accounts) {
    await account.validate();
    counts[account.role] = (counts[account.role] || 0) + 1;
    if (await comparePassword(process.env.SEED_INITIAL_PASSWORD, account.passwordHash)) initialPasswordAccounts++;
  }
  console.log(JSON.stringify({ database: mongoose.connection.name, counts, initialPasswordAccounts }));
  console.log('Staff are in users; student credentials and profiles are in students. Password values are not printed.');
}
populate().catch((error) => {
  console.error('Population failed:', error.name);
  if (error.name === 'ValidationError') console.error('Review identity/academic fields. Invalid fields:', Object.keys(error.errors).join(', '));
  else if (error.name === 'MongoServerError') console.error('Check duplicates, database permissions and transaction support.');
  else if (error.name === 'MongooseServerSelectionError') console.error('Check MONGO_URI and Atlas network access.');
  else console.error(error.message);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
