// A tiny in-memory stand-in for the Mongoose model methods the library service uses, so the library rules
// can be tested without a database. It supports equality, $in, $ne, $lt/$lte/$gt/$gte, $regex, $and, $or,
// dotted paths, array "contains" matching, $set / $inc updates and optional unique indexes.
import mongoose from 'mongoose';

const { ObjectId } = mongoose.Types;

const isObjectId = (value) => value instanceof ObjectId;
const norm = (value) => (isObjectId(value) ? String(value) : value instanceof Date ? value.getTime() : value);

function clone(value) {
  if (Array.isArray(value)) return value.map(clone);
  if (value instanceof Date || isObjectId(value)) return value;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clone(v)]));
  return value;
}

const getPath = (doc, path) => path.split('.').reduce((current, key) => (current == null ? undefined : current[key]), doc);

function setPath(doc, path, value) {
  const keys = path.split('.');
  let target = doc;
  for (const key of keys.slice(0, -1)) {
    if (target[key] == null || typeof target[key] !== 'object') target[key] = {};
    target = target[key];
  }
  target[keys.at(-1)] = value;
}

function matchesValue(actual, condition) {
  const isOperatorObject =
    condition && typeof condition === 'object' && !isObjectId(condition) && !(condition instanceof Date) &&
    !Array.isArray(condition) && Object.keys(condition).some((key) => key.startsWith('$'));
  if (!isOperatorObject) {
    if (condition === null) return actual === null || actual === undefined;
    if (Array.isArray(actual)) return actual.some((item) => norm(item) === norm(condition));
    return norm(actual) === norm(condition);
  }
  return Object.entries(condition).every(([operator, expected]) => {
    switch (operator) {
      case '$in':
        return expected.some((item) => matchesValue(actual, item));
      case '$ne':
        return !matchesValue(actual, expected);
      case '$lt':
        return actual != null && norm(actual) < norm(expected);
      case '$lte':
        return actual != null && norm(actual) <= norm(expected);
      case '$gt':
        return actual != null && norm(actual) > norm(expected);
      case '$gte':
        return actual != null && norm(actual) >= norm(expected);
      case '$regex':
        return typeof actual === 'string' && new RegExp(expected, condition.$options || '').test(actual);
      case '$options':
        return true;
      default:
        throw new Error(`Fake collection does not support ${operator}`);
    }
  });
}

function matches(doc, filter = {}) {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === '$and') return condition.every((part) => matches(doc, part));
    if (key === '$or') return condition.some((part) => matches(doc, part));
    return matchesValue(getPath(doc, key), condition);
  });
}

function applyUpdate(doc, update) {
  for (const [path, value] of Object.entries(update.$set || {})) setPath(doc, path, clone(value));
  for (const [path, value] of Object.entries(update.$inc || {})) setPath(doc, path, (getPath(doc, path) || 0) + value);
}

const compareBy = (sort) => (a, b) => {
  for (const [key, direction] of Object.entries(sort)) {
    const left = norm(getPath(a, key));
    const right = norm(getPath(b, key));
    if (left < right) return -1 * direction;
    if (left > right) return 1 * direction;
  }
  return 0;
};

class Query {
  constructor(run) {
    this.run = run;
    this.options = {};
  }
  sort(value) { this.options.sort = value; return this; }
  skip(value) { this.options.skip = value; return this; }
  limit(value) { this.options.limit = value; return this; }
  lean() { return this; }
  select() { return this; }
  then(resolve, reject) {
    return Promise.resolve().then(() => this.run(this.options)).then(resolve, reject);
  }
}

export class FakeCollection {
  // defaults: fields filled in on create. unique: [{ fields, when(doc) }] mimics (partial) unique indexes.
  constructor({ defaults = () => ({}), unique = [] } = {}) {
    this.docs = [];
    this.defaults = defaults;
    this.unique = unique;
  }

  async create(data) {
    const doc = clone({ ...this.defaults(), ...data });
    doc._id = doc._id || new ObjectId();
    doc.createdAt = doc.createdAt || new Date();
    for (const rule of this.unique) {
      if (rule.when && !rule.when(doc)) continue;
      const clash = this.docs.some(
        (other) => (!rule.when || rule.when(other)) && rule.fields.every((field) => norm(getPath(other, field)) === norm(getPath(doc, field)))
      );
      if (clash) throw Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });
    }
    this.docs.push(doc);
    return clone(doc);
  }

  find(filter = {}) {
    return new Query((options) => {
      let result = this.docs.filter((doc) => matches(doc, filter));
      if (options.sort) result = [...result].sort(compareBy(options.sort));
      if (options.skip) result = result.slice(options.skip);
      if (options.limit) result = result.slice(0, options.limit);
      return result.map(clone);
    });
  }

  findOne(filter = {}) {
    return new Query((options) => {
      let result = this.docs.filter((doc) => matches(doc, filter));
      if (options.sort) result = [...result].sort(compareBy(options.sort));
      return result[0] ? clone(result[0]) : null;
    });
  }

  findOneAndUpdate(filter, update, { sort, new: returnNew = false } = {}) {
    return new Query(() => {
      let result = this.docs.filter((doc) => matches(doc, filter));
      if (sort) result = [...result].sort(compareBy(sort));
      const target = result[0];
      if (!target) return null;
      const before = clone(target);
      applyUpdate(target, update);
      return returnNew ? clone(target) : before;
    });
  }

  async updateOne(filter, update) {
    const target = this.docs.find((doc) => matches(doc, filter));
    if (target) applyUpdate(target, update);
    return { matchedCount: target ? 1 : 0, modifiedCount: target ? 1 : 0 };
  }

  async updateMany(filter, update) {
    const targets = this.docs.filter((doc) => matches(doc, filter));
    targets.forEach((doc) => applyUpdate(doc, update));
    return { matchedCount: targets.length, modifiedCount: targets.length };
  }

  async countDocuments(filter = {}) {
    return this.docs.filter((doc) => matches(doc, filter)).length;
  }

  async deleteOne(filter) {
    const index = this.docs.findIndex((doc) => matches(doc, filter));
    if (index >= 0) this.docs.splice(index, 1);
    return { deletedCount: index >= 0 ? 1 : 0 };
  }
}

export const newId = () => new ObjectId();
