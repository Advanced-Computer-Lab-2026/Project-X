import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMongoConnectionTarget, resolveMongoTestDatabase } from './helpers/mongoTestTarget.js';

test('parses a mongodb:// multi-host replica-set URI without retaining credentials', () => {
  const target = parseMongoConnectionTarget(
    'mongodb://test-user:do-not-log@db-a.example.net:27017,db-b.example.net:27018,db-c.example.net/projectx?replicaSet=rs0&authSource=admin',
  );

  assert.deepEqual(target, {
    scheme: 'mongodb',
    hosts: ['db-a.example.net:27017', 'db-b.example.net:27018', 'db-c.example.net:27017'],
    databaseName: 'projectx',
  });
  assert.equal(Object.hasOwn(target, 'username'), false);
  assert.equal(Object.hasOwn(target, 'password'), false);
});

test('parses a mongodb+srv:// URI and decodes the database name', () => {
  const target = parseMongoConnectionTarget('mongodb+srv://user:secret@cluster.example.net/project%2Dx?retryWrites=true');
  assert.deepEqual(target, {
    scheme: 'mongodb+srv',
    hosts: ['cluster.example.net:27017'],
    databaseName: 'project-x',
  });
});

test('allows an explicitly selected test URI to reuse the application credentials', () => {
  const uri = 'mongodb://app-user:private@db-a.example.net:27017,db-b.example.net/projectx?replicaSet=rs0';
  assert.equal(resolveMongoTestDatabase({ testUri: uri, applicationUri: uri }), 'projectx');
});

test('rejects malformed URIs with a message that omits the URI and credentials', () => {
  const malformed = 'mongodb://private-user:private-password@bad host/projectx';
  assert.throws(() => parseMongoConnectionTarget(malformed), (error) => {
    assert.match(error.message, /connection details are redacted/i);
    assert.equal(error.message.includes(malformed), false);
    assert.equal(error.message.includes('private-user'), false);
    assert.equal(error.message.includes('private-password'), false);
    return true;
  });
});

test('rejects missing opt-in, mismatched deployment, database, and system database safely', () => {
  const appUri = 'mongodb://u:p@db-a.example.net/projectx';
  assert.throws(() => resolveMongoTestDatabase({ applicationUri: appUri }), /MONGO_TEST_URI must be explicitly set/);
  assert.throws(() => resolveMongoTestDatabase({ testUri: 'mongodb://u:p@other.example.net/projectx', applicationUri: appUri }), /connection details are redacted/i);
  assert.throws(() => resolveMongoTestDatabase({ testUri: 'mongodb://u:p@db-a.example.net/other', applicationUri: appUri }), /connection details are redacted/i);
  assert.throws(() => resolveMongoTestDatabase({ testUri: 'mongodb://u:p@db-a.example.net/admin', applicationUri: 'mongodb://u:p@db-a.example.net/admin' }), /system database/);
});
