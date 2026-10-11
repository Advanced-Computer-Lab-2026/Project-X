import assert from 'node:assert/strict';
import { after, afterEach, before, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import advisingStudentRoutes from '../routes/advisingStudentRoutes.js';
import { Student } from '../models/Student.js';
import Wallet from '../models/Wallet.js';
import WalletTransaction from '../models/WalletTransaction.js';
import { RevokedToken } from '../models/RevokedToken.js';
import { WalletLedgerError, postWalletTransaction } from '../services/walletLedger.js';
import { errorHandler } from '../middleware/errorHandler.js';

const ownerId = '64b000000000000000000001';
const otherId = '64b000000000000000000002';
const originals = {
  studentFindById: Student.findById,
  walletFindOne: Wallet.findOne,
  walletFindOneAndUpdate: Wallet.findOneAndUpdate,
  walletUpdateOne: Wallet.updateOne,
  transactionFind: WalletTransaction.find,
  transactionFindOne: WalletTransaction.findOne,
  transactionCreate: WalletTransaction.create,
  revokedExists: RevokedToken.exists,
  startSession: mongoose.startSession,
};

before(() => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_EXPIRES_IN = '1h';
});
after(() => { mongoose.startSession = originals.startSession; });
afterEach(() => {
  Student.findById = originals.studentFindById;
  Wallet.findOne = originals.walletFindOne;
  Wallet.findOneAndUpdate = originals.walletFindOneAndUpdate;
  Wallet.updateOne = originals.walletUpdateOne;
  WalletTransaction.find = originals.transactionFind;
  WalletTransaction.findOne = originals.transactionFindOne;
  WalletTransaction.create = originals.transactionCreate;
  RevokedToken.exists = originals.revokedExists;
  mongoose.startSession = originals.startSession;
});

const token = (role, id = ownerId) => jwt.sign({ id, role }, process.env.JWT_SECRET, { expiresIn: '1h' });
const headers = (role, id = ownerId) => ({ Authorization: `Bearer ${token(role, id)}` });

function stubAuthenticatedStudent(role = 'ADVISING_STUDENT') {
  RevokedToken.exists = async () => null;
  Student.findById = (id) => {
    assert.equal(id, ownerId);
    return {
      select(selection) {
        assert.equal(selection, 'fullName email role accountStatus authVersion advisingStatus');
        return Promise.resolve({
          _id: ownerId,
          fullName: 'Wallet Owner',
          email: 'owner@student.guc.edu.eg',
          role,
          accountStatus: 'ACTIVE',
          authVersion: 0,
        });
      },
    };
  };
}

function stubWallet({ balance = 0, transactions = [], onLookup } = {}) {
  Wallet.findOne = (filter) => {
    onLookup?.(filter);
    return { lean: async () => balance === 0 && transactions.length === 0 ? null : { balance } };
  };
  WalletTransaction.find = (filter) => {
    onLookup?.(filter);
    return { sort: () => ({ lean: async () => transactions }) };
  };
}

async function withServer(run) {
  const app = express();
  app.use('/api/advising-students', advisingStudentRoutes);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try { await run(`http://127.0.0.1:${server.address().port}/api/advising-students`); }
  finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test('wallet endpoint rejects unauthenticated and non-Advising-Student requests', async () => {
  await withServer(async (base) => {
    assert.equal((await fetch(`${base}/me/wallet`)).status, 401);
    stubAuthenticatedStudent('NORMAL_STUDENT');
    assert.equal((await fetch(`${base}/me/wallet`, { headers: headers('NORMAL_STUDENT') })).status, 403);
  });
});

test('wallet endpoint uses the authenticated advising student only and returns zero without entries', async () => {
  stubAuthenticatedStudent();
  const lookups = [];
  stubWallet({ onLookup: (filter) => lookups.push(String(filter.student)) });
  await withServer(async (base) => {
    const response = await fetch(`${base}/me/wallet?studentId=${otherId}`, { headers: headers('ADVISING_STUDENT') });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { balance: 0, transactions: [] });
  });
  assert.deepEqual(lookups, [ownerId, ownerId]);
});

test('wallet endpoint returns the required transaction history shape', async () => {
  stubAuthenticatedStudent();
  stubWallet({
    balance: 150,
    transactions: [{
      _id: new mongoose.Types.ObjectId('64b000000000000000000011'), direction: 'CREDIT', amount: 50,
      occurredAt: new Date('2026-10-11T09:30:00.000Z'), sourceType: 'Refund',
      sourceReference: 'Request 64-12345', sourceEventId: 'refund-1', balanceAfter: 150,
    }],
  });
  await withServer(async (base) => {
    const response = await fetch(`${base}/me/wallet`, { headers: headers('ADVISING_STUDENT') });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.balance, 150);
    assert.deepEqual(body.transactions[0], {
      id: '64b000000000000000000011', direction: 'CREDIT', amount: 50,
      date: '2026-10-11T09:30:00.000Z', related: { type: 'Refund', reference: 'Request 64-12345' }, balanceAfter: 150,
    });
  });
});

function installSession() {
  mongoose.startSession = async () => ({
    withTransaction: async (work) => work(),
    endSession: async () => {},
  });
}

const posting = (overrides = {}) => ({
  studentId: ownerId, direction: 'CREDIT', amount: 125,
  sourceType: 'Payment', sourceReference: 'Payment 123', sourceEventId: 'event-123',
  ...overrides,
});

test('ledger posting prevents duplicate source events and insufficient debit balances', async () => {
  installSession();
  WalletTransaction.findOne = () => ({ session: () => ({ lean: async () => ({ _id: 'duplicate' }) }) });
  await assert.rejects(postWalletTransaction(posting()), (error) => error instanceof WalletLedgerError && error.code === 'DUPLICATE_WALLET_EVENT');

  WalletTransaction.findOne = () => ({ session: () => ({ lean: async () => null }) });
  Wallet.updateOne = async () => ({ acknowledged: true });
  Wallet.findOneAndUpdate = async () => null;
  await assert.rejects(postWalletTransaction(posting({ direction: 'DEBIT' })), (error) => error instanceof WalletLedgerError && error.code === 'INSUFFICIENT_WALLET_BALANCE');
});

test('ledger posting records credit and debit balances as immutable ledger entries', async () => {
  installSession();
  WalletTransaction.findOne = () => ({ session: () => ({ lean: async () => null }) });
  Wallet.updateOne = async () => ({ acknowledged: true });
  const updates = [];
  Wallet.findOneAndUpdate = async (filter, update) => {
    updates.push({ filter, update });
    return { balance: update.$inc.balance > 0 ? 125 : 75 };
  };
  WalletTransaction.create = async ([entry]) => [{ ...entry, _id: new mongoose.Types.ObjectId() }];

  const credit = await postWalletTransaction(posting());
  const debit = await postWalletTransaction(posting({ direction: 'DEBIT', amount: 50, sourceEventId: 'event-124' }));
  assert.equal(credit.balance, 125);
  assert.equal(credit.transaction.balanceAfter, 125);
  assert.equal(debit.balance, 75);
  assert.equal(debit.transaction.balanceAfter, 75);
  assert.deepEqual(updates.map(({ update }) => update.$inc.balance), [125, -50]);
});
