import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FR117_REFUND_TEST_DATABASE, resolveFr117RefundTestDatabase } from './helpers/isolatedMongoTestTarget.js';

const app = 'mongodb://db-a.example.test:27017,db-b.example.test:27017/projectx_app?replicaSet=rs0';
const testUri = `mongodb://db-a.example.test:27017,db-b.example.test:27017/${FR117_REFUND_TEST_DATABASE}?replicaSet=rs0`;

test('FR-117 refund target requires the explicit isolated database on the configured deployment', () => {
  assert.equal(resolveFr117RefundTestDatabase({ testUri, applicationUri: app }), FR117_REFUND_TEST_DATABASE);
  assert.throws(() => resolveFr117RefundTestDatabase({ applicationUri: app }), /MONGO_TEST_URI/);
  assert.throws(() => resolveFr117RefundTestDatabase({ testUri: app, applicationUri: app }), /allowlisted/);
  assert.throws(() => resolveFr117RefundTestDatabase({ testUri: 'mongodb://db-a.example.test:27017/admin', applicationUri: app }), /allowlisted/);
  assert.throws(() => resolveFr117RefundTestDatabase({ testUri: 'mongodb://elsewhere.example.test:27017/projectx_fr117_refund_test', applicationUri: app }), /configured MongoDB deployment/);
});
