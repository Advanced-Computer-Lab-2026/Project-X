const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const clientRequire = createRequire(path.resolve(__dirname, '../client/package.json'));
const esbuild = clientRequire('esbuild');
const React = clientRequire('react');
const { renderToStaticMarkup } = clientRequire('react-dom/server');

test('registered course selection opens assigned components and shows credit totals', async () => {
  const result = await esbuild.build({ entryPoints: [path.resolve(__dirname, '../client/src/scheduling/RegisteredCourses.jsx')], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react'] });
  let selected = '';
  const hookReact = { ...React, useEffect: () => {}, useRef: () => ({ current: new Map() }), useState: initial => typeof initial === 'number' ? [initial, () => {}] : [selected, value => { selected = value; }] };
  const module = { exports: {} };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(name => name === 'react' ? hookReact : clientRequire(name), module, module.exports);
  const courses = [{ courseCode: 'CSEN701', courseName: 'Embedded Systems', creditHours: 4, slots: ['Lecture', 'Tutorial', 'Lab'].map(type => ({ type, group: '2', day: 'Sunday', startTime: '08:15', endTime: '09:45', location: `${type} room` })) }, { courseCode: 'CSEN704', courseName: 'Advanced Lab', creditHours: 4, slots: [] }];
  const tree = module.exports.default({ courses });
  const html = renderToStaticMarkup(tree);
  assert.match(html, /Registered courses/);
  assert.match(html, /Total registered credit hours<\/b><\/td><td><b>8/);
  const find = node => {
    if (!node || typeof node !== 'object') return null;
    if (node.type === 'button' && node.props.children === 'CSEN701') return node;
    for (const child of React.Children.toArray(node.props?.children)) { const match = find(child); if (match) return match; }
    return null;
  };
  find(tree).props.onClick();
  const details = renderToStaticMarkup(module.exports.default({ courses }));
  assert.match(details, /CSEN701 · Assigned components/);
  for (const type of ['Lecture', 'Tutorial', 'Lab']) assert.ok(details.includes(`${type} room`));
  const missing = renderToStaticMarkup(module.exports.default({ courses: [{ ...courses[0], creditHours: null }] }));
  assert.match(missing, /Unavailable — missing course credits/);
});

test('replacement checkbox appears only for a student with an existing term assignment', async () => {
  const result = await esbuild.build({
    entryPoints: [path.resolve(__dirname, '../client/src/scheduling/TemplateManager.jsx')],
    bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react'],
    plugins: [{ name: 'isolated-api', setup(build) {
      build.onResolve({ filter: /api\.js$/ }, args => ({ path: args.path, namespace: 'test' }));
      build.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: 'export const request = () => {};' }));
    } }],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(clientRequire, module, module.exports);
  const render = student => renderToStaticMarkup(React.createElement(module.exports.ReassignmentConsent, { student, checked: false, onChange: () => {} }));
  assert.equal(render(undefined), '');
  assert.equal(render({ assignment: null }), '');
  const assigned = render({ assignment: { status: 'Processed', templateId: 'existing' } });
  assert.match(assigned, /type="checkbox"/);
  assert.match(assigned, /already has a schedule in this term/);
  assert.doesNotMatch(assigned, /checked=""/);
});

test('Coordinator lookup is visible with one student ID field before selecting a term', async () => {
  const result = await esbuild.build({
    entryPoints: [path.resolve(__dirname, '../client/src/scheduling/ProcessedSchedule.jsx')],
    bundle: true, write: false, platform: 'node', format: 'cjs',
    external: ['react'], loader: { '.css': 'empty' },
    plugins: [{ name: 'isolated-api-and-auth', setup(build) {
      build.onResolve({ filter: /(?:api|useAuth)\.js$/ }, args => ({ path: args.path, namespace: 'test' }));
      build.onLoad({ filter: /.*/, namespace: 'test' }, args => ({ contents: args.path.includes('useAuth')
        ? "export const useAuth = () => ({ user: { role: 'COORDINATOR' } });"
        : `
          export const request = () => { throw Error('Unexpected request during render'); };
          export const getAcademicTerms = request;
          export const createMySlotChangeRequest = request;
          export const getAdvisingSlotChangeRequests = request;
          export const getAdvisingSlotChangeRequestById = request;
          export const getSlotChangeAlternatives = request;
          export const decideSlotChangeRequest = request;
          export const getAdvisingStudentFilters = request;
          export const getMySlotChangeRequests = request;
          export const withdrawMySlotChangeRequest = request;
          export const getExtraHoursHistoryStaff = request;
          export const getMyExtraHoursHistory = request;
          export const cancelExtraHoursGatewayPayment = request;
          export const confirmExtraHoursDeferral = request;
          export const getExtraHoursGatewayResult = request;
          export const getExtraHoursReceipt = request;
          export const getExtraHoursSettlement = request;
          export const payExtraHoursWithWallet = request;
          export const retryExtraHoursGatewayPayment = request;
          export const saveExtraHoursSettlementChoice = request;
          export const startExtraHoursGatewayPayment = request;
          export const getMyAdvisingRequests = request;
          export const createMyAdvisingRequest = request;
          export const withdrawMyAdvisingRequest = request;
          export const createMandatoryRemovalRequest = request;
          export const getMandatoryRemovalContext = request;
          export const getAdvisingRequestsStaff = request;
          export const getAdvisingRequestByIdStaff = request;
          export const decideAdvisingRequestStaff = request;
          export const getMandatoryCandidates = request;
          export const getMyExtraHoursRequests = request;
          export const requestExtraHoursReversal = request;
        ` }));
    } }],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(clientRequire, module, module.exports);
  const html = renderToStaticMarkup(React.createElement(module.exports.default));
  assert.match(html, /View a student&#x27;s schedule/);
  assert.equal((html.match(/placeholder="64-12345"/g) || []).length, 1);
  assert.match(html, /Choose an academic term to view their schedule/);
  assert.doesNotMatch(html, /Search student ID/);
});
