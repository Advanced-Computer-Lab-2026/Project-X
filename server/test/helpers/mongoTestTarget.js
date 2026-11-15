import { isIP } from 'node:net';

const sanitizedPrefix = 'MongoDB test configuration is invalid; connection details are redacted.';

function invalidConfiguration() {
  return new Error(sanitizedPrefix);
}

function parseHostEntry(entry, srv) {
  let hostname;
  let portText = '';
  let hasPort = false;

  if (entry.startsWith('[')) {
    const closingBracket = entry.indexOf(']');
    if (closingBracket < 0) throw invalidConfiguration();
    hostname = entry.slice(1, closingBracket);
    const suffix = entry.slice(closingBracket + 1);
    if (suffix && !suffix.startsWith(':')) throw invalidConfiguration();
    hasPort = suffix.startsWith(':');
    portText = suffix.slice(1);
    if (isIP(hostname) !== 6) throw invalidConfiguration();
  } else {
    const colon = entry.lastIndexOf(':');
    if (colon >= 0) {
      hostname = entry.slice(0, colon);
      hasPort = true;
      portText = entry.slice(colon + 1);
      if (hostname.includes(':')) throw invalidConfiguration();
    } else {
      hostname = entry;
    }
    hostname = hostname.toLowerCase().replace(/\.$/, '');
    if (isIP(hostname) !== 4) {
      const labels = hostname.split('.');
      if (hostname.length > 253 || labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
        throw invalidConfiguration();
      }
    }
  }

  if (!hostname || (srv && hasPort) || (hasPort && !portText)) throw invalidConfiguration();
  const port = portText ? Number(portText) : 27017;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw invalidConfiguration();
  return `${hostname.toLowerCase()}:${port}`;
}

/** Parse only the non-secret target portion of a MongoDB URI. */
export function parseMongoConnectionTarget(uri) {
  if (typeof uri !== 'string' || !uri.trim()) throw invalidConfiguration();
  const schemeEnd = uri.indexOf('://');
  if (schemeEnd < 0) throw invalidConfiguration();
  const scheme = uri.slice(0, schemeEnd).toLowerCase();
  if (scheme !== 'mongodb' && scheme !== 'mongodb+srv') throw invalidConfiguration();

  const remainder = uri.slice(schemeEnd + 3);
  const delimiterPositions = ['/','?','#'].map((delimiter) => remainder.indexOf(delimiter)).filter((position) => position >= 0);
  const authorityEnd = delimiterPositions.length ? Math.min(...delimiterPositions) : remainder.length;
  const authority = remainder.slice(0, authorityEnd);
  const targetAuthority = authority.slice(authority.lastIndexOf('@') + 1);
  if (!targetAuthority) throw invalidConfiguration();

  const hosts = targetAuthority.split(',');
  const isSrv = scheme === 'mongodb+srv';
  if (isSrv && hosts.length !== 1) throw invalidConfiguration();
  const normalizedHosts = hosts.map((host) => parseHostEntry(host, isSrv)).sort();

  const suffix = remainder.slice(authorityEnd);
  if (suffix.includes('#')) throw invalidConfiguration();
  const queryStart = suffix.indexOf('?');
  const rawPath = queryStart < 0 ? suffix : suffix.slice(0, queryStart);
  if (rawPath && !rawPath.startsWith('/')) throw invalidConfiguration();
  if (rawPath.slice(1).includes('/')) throw invalidConfiguration();

  let databaseName = 'test';
  if (rawPath.length > 1) {
    try {
      databaseName = decodeURIComponent(rawPath.slice(1));
    } catch {
      throw invalidConfiguration();
    }
    if (!databaseName || databaseName.includes('/') || databaseName.includes('\\')) throw invalidConfiguration();
  }

  return Object.freeze({ scheme, hosts: Object.freeze(normalizedHosts), databaseName });
}

/** Require explicit opt-in, the same MongoDB deployment, and the same database. */
export function resolveMongoTestDatabase({ testUri, applicationUri }) {
  if (!testUri) throw new Error('MONGO_TEST_URI must be explicitly set; connection details are redacted.');
  if (!applicationUri) throw new Error('Application MongoDB configuration is unavailable; connection details are redacted.');
  const testTarget = parseMongoConnectionTarget(testUri);
  const applicationTarget = parseMongoConnectionTarget(applicationUri);
  if (JSON.stringify(testTarget.hosts) !== JSON.stringify(applicationTarget.hosts)) {
    throw new Error('MONGO_TEST_URI must target the configured MongoDB deployment; connection details are redacted.');
  }
  if (testTarget.databaseName !== applicationTarget.databaseName) {
    throw new Error('MONGO_TEST_URI must target the configured application database; connection details are redacted.');
  }
  if (['admin', 'local', 'config'].includes(applicationTarget.databaseName.toLowerCase())) {
    throw new Error('The configured application database cannot be a MongoDB system database.');
  }
  return applicationTarget.databaseName;
}
