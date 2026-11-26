import mongoose from 'mongoose';
import Wallet from '../models/Wallet.js';
import WalletTransaction from '../models/WalletTransaction.js';

export class WalletLedgerError extends Error {
  constructor(code, message, hint, status = 400) {
    super(message);
    this.name = 'WalletLedgerError';
    this.code = code;
    this.hint = hint;
    this.status = status;
  }
}

const isSafePositiveInteger = (value) => Number.isSafeInteger(value) && value > 0;

const normalizePosting = ({ studentId, direction, amount, sourceType, sourceReference, sourceEventId, occurredAt }) => {
  if (!mongoose.isValidObjectId(studentId)) {
    throw new WalletLedgerError('INVALID_STUDENT', 'The wallet owner is not valid.', 'Use the authenticated student record.');
  }
  if (!['CREDIT', 'DEBIT'].includes(direction)) {
    throw new WalletLedgerError('INVALID_WALLET_DIRECTION', 'The wallet direction must be CREDIT or DEBIT.', 'Use the direction defined by the financial event.');
  }
  if (!isSafePositiveInteger(amount)) {
    throw new WalletLedgerError('INVALID_WALLET_AMOUNT', 'The wallet amount must be a positive whole number.', 'Provide the amount in the system’s smallest monetary unit.');
  }
  for (const [field, value] of Object.entries({ sourceType, sourceReference, sourceEventId })) {
    if (typeof value !== 'string' || !value.trim()) {
      throw new WalletLedgerError('INVALID_WALLET_SOURCE', `The wallet ${field} is required.`, 'Provide the source type, reference, and event identifier from the producing module.');
    }
  }
  if (occurredAt !== undefined && Number.isNaN(new Date(occurredAt).getTime())) {
    throw new WalletLedgerError('INVALID_WALLET_DATE', 'The wallet transaction date is not valid.', 'Provide a valid transaction date.');
  }
  return {
    student: new mongoose.Types.ObjectId(studentId), direction, amount,
    sourceType: sourceType.trim(), sourceReference: sourceReference.trim(), sourceEventId: sourceEventId.trim(),
    ...(occurredAt === undefined ? {} : { occurredAt: new Date(occurredAt) }),
  };
};

export async function getWalletOverview(studentId) {
  const [wallet, transactions] = await Promise.all([
    Wallet.findOne({ student: studentId }).lean(),
    WalletTransaction.find({ student: studentId }).sort({ occurredAt: -1, _id: -1 }).lean(),
  ]);
  return { balance: wallet?.balance ?? 0, transactions };
}

// This internal-only primitive is for future financial modules. There is no
// route that lets a client post ledger entries directly.
// Optional { session }: when a caller passes its own session it is already inside that caller's transaction, so the
// posting joins it (this function then neither starts a transaction nor ends the session) and the debit/credit
// commits or rolls back together with the caller's other writes. Without it the behaviour is unchanged.
export async function postWalletTransaction(posting, { session: callerSession } = {}) {
  const entry = normalizePosting(posting);
  if (callerSession) {
    try {
      return await applyPosting(entry, callerSession);
    } catch (error) {
      throw mapPostingError(error);
    }
  }
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      result = await applyPosting(entry, session);
    });
    return result;
  } catch (error) {
    throw mapPostingError(error);
  } finally {
    await session.endSession();
  }
}

async function applyPosting(entry, session) {
  const duplicate = await WalletTransaction.findOne({
    student: entry.student,
    sourceEventId: entry.sourceEventId,
  }).session(session).lean();
  if (duplicate) {
    throw new WalletLedgerError('DUPLICATE_WALLET_EVENT', 'This financial event has already been added to the wallet.', 'Do not post the same source event more than once.', 409);
  }

  const wallet = entry.direction === 'CREDIT'
    ? await creditWallet(entry, session)
    : await Wallet.findOneAndUpdate(
      { student: entry.student, balance: { $gte: entry.amount } },
      { $inc: { balance: -entry.amount } },
      { new: true, session },
    );

  if (!wallet) {
    throw new WalletLedgerError('INSUFFICIENT_WALLET_BALANCE', 'This debit would make the wallet balance negative.', 'Confirm that the student has enough wallet balance before posting the debit.', 409);
  }

  const [transaction] = await WalletTransaction.create([{
    ...entry,
    balanceAfter: wallet.balance,
  }], { session });
  return { balance: wallet.balance, transaction };
}

function mapPostingError(error) {
  if (error instanceof WalletLedgerError) return error;
  if (error?.code === 11000) {
    return new WalletLedgerError('DUPLICATE_WALLET_EVENT', 'This financial event has already been added to the wallet.', 'Do not post the same source event more than once.', 409);
  }
  if (error?.message?.includes('Transaction numbers are only allowed')) {
    return new WalletLedgerError('WALLET_TRANSACTION_UNAVAILABLE', 'Wallet posting requires MongoDB transaction support, which is unavailable on this database deployment.', 'Use a MongoDB replica set or compatible managed deployment before posting financial events.', 503);
  }
  return error;
}

async function creditWallet(entry, session) {
  // Create a projection only when a real event is posted. The bounded update
  // preserves safe-integer accounting even when a producer retries a credit.
  await Wallet.updateOne(
    { student: entry.student },
    { $setOnInsert: { balance: 0 } },
    { upsert: true, setDefaultsOnInsert: true, session },
  );
  const wallet = await Wallet.findOneAndUpdate(
    { student: entry.student, balance: { $lte: Number.MAX_SAFE_INTEGER - entry.amount } },
    { $inc: { balance: entry.amount } },
    { new: true, session },
  );
  if (!wallet) {
    throw new WalletLedgerError('WALLET_BALANCE_LIMIT', 'This credit would exceed the supported wallet balance.', 'Split or review the financial event before posting it.', 409);
  }
  return wallet;
}
