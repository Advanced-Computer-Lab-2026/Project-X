const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const clientRequire = createRequire(path.resolve(__dirname, '../client/package.json'));
const { chromium } = require(process.env.PROJECT_X_PLAYWRIGHT_PATH || 'playwright');

test('graduation draft layout, incomplete save, reopen and error recovery', async () => {
  const bundle = await clientRequire('esbuild').build({
    stdin: { contents: `import React from 'react'; import { createRoot } from 'react-dom/client'; import GraduationDrafts from './src/advising/GraduationDrafts.jsx';
      const student = { _id: 'student', courseRecord: { remaining: [{courseCode:'CSEN 102',courseName:'Introduction to Computer Science'}, {courseCode:'CSEN 202',courseName:'Introduction to Computer Programming'}] } };
      createRoot(document.getElementById('root')).render(<GraduationDrafts student={student}/>);`, resolveDir: path.resolve(__dirname, '../client'), loader: 'jsx' },
    bundle: true, write: false, platform: 'browser', format: 'iife', loader: { '.css': 'empty' }, define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'draft-api', setup(build) {
      build.onResolve({ filter: /^\.\.\/api\.js$/ }, () => ({ path: 'draft-api', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: `
        let drafts = []; window.failSave = false;
        export async function request(url, options = {}) {
          if (url.endsWith('/submit')) {
            if (!window.allowSubmit) { const e=new Error('Resolve the plan issues before submitting.'); e.code='PLAN_NOT_READY'; e.hint='Review the issues, update your draft, and try again.'; throw e; }
            drafts[0]={...drafts[0],status:'Submitted',submittedAt:new Date().toISOString()}; return {draft:drafts[0]};
          }
          if (url.endsWith('/validate')) return {validation:{valid:false,issues:[{code:'UNASSIGNED_COURSE',courseCode:'CSEN 202',message:'Assign CSEN 202 to a term.'}],terms:[{term:'Winter',totalHours:4,limit:24},{term:'Spring',totalHours:0,limit:24},{term:'Summer',totalHours:0,limit:24}],planningWindow:[]}};
          if (options.method === 'POST') {
            if(window.failSave) { const e = new Error('Draft could not be saved.'); e.hint='Retry saving your draft.'; throw e; }
            const draft = {...options.body, _id:'draft1', createdAt:'2026-11-10T10:00:00Z'}; drafts.push(draft); return {draft};
          }
          if (options.method === 'PATCH') {
            if(window.failSave) { const e = new Error('Draft could not be saved.'); e.hint='Retry saving your draft.'; throw e; }
            drafts[0] = {...drafts[0],...options.body}; return {draft:drafts[0]};
          }
          if (options.method === 'DELETE') {
            if(window.failDelete) { const e = new Error('Draft could not be deleted.'); e.hint='Retry deleting your draft.'; throw e; }
            drafts=[]; return null;
          }
          return url.endsWith('/plans') ? {plans:[...drafts]} : {draft:drafts[0]};
        }` }));
    } }],
  });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    const css = ['styles.css', 'advising/graduation-drafts.css'].map(file => fs.readFileSync(path.resolve(__dirname, '../client/src', file), 'utf8')).join('\n').replace(/@import\s+url\([^)]*\)\s*;/g, '');
    await page.setContent(`<style>${css}</style><main style="max-width:1100px;margin:24px auto"><div id="root"></div></main>`);
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.getByRole('button', {name:'Save private draft'}).waitFor();
    await page.getByLabel('Term for CSEN 102').selectOption('Winter');
    await page.getByText('1 OF 2 ASSIGNED', {exact:true}).waitFor();
    await page.getByRole('button',{name:'Check plan',exact:true}).click();
    await page.getByRole('region',{name:'Plan validation'}).getByText('Assign CSEN 202 to a term.',{exact:false}).waitFor();
    await page.getByRole('button',{name:'Go to CSEN 202',exact:true}).click();
    await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Term for CSEN 202');
    await page.getByLabel('Term for CSEN 102').selectOption('Spring');
    await page.getByRole('region',{name:'Plan validation'}).waitFor({state:'hidden'});
    await page.getByLabel('Term for CSEN 102').selectOption('Winter');
    await page.evaluate(() => { window.failSave = true; });
    await page.getByRole('button', {name:'Save private draft'}).click();
    await page.getByRole('alert').getByText('Draft could not be saved.', {exact:true}).waitFor();
    assert.equal(await page.getByLabel('Term for CSEN 102').inputValue(), 'Winter');
    await page.evaluate(() => { window.failSave = false; });
    await page.getByRole('button', {name:'Try again',exact:true}).click();
    await page.getByRole('button', {name:'Edit draft',exact:true}).waitFor();
    assert.equal(await page.locator('tbody select').count(), 0);
    await page.getByRole('button', {name:'New draft',exact:true}).click();
    await page.getByLabel('Saved plans', {exact:true}).selectOption('draft1');
    await page.getByRole('button', {name:'Edit draft',exact:true}).waitFor();
    await page.getByRole('button', {name:'Edit draft',exact:true}).click();
    await page.getByLabel('Term for CSEN 102').selectOption('Summer');
    await page.getByLabel('Academic year starts in',{exact:true}).fill('2027');
    await page.getByRole('button', {name:'Save changes',exact:true}).click();
    await page.getByRole('button', {name:'Edit draft',exact:true}).waitFor();
    assert.equal(await page.getByLabel('Saved plans',{exact:true}).locator('option').count(),2,'Editing keeps the same draft');
    assert.equal(await page.locator('tbody tr').first().getByText('Summer',{exact:true}).count(),1);
    await page.getByRole('button', {name:'Edit draft',exact:true}).click();
    await page.getByLabel('Term for CSEN 102').selectOption('Spring');
    await page.getByRole('button', {name:'Cancel',exact:true}).click();
    const discard = page.getByRole('dialog',{name:'Discard changes?',exact:true});
    await discard.getByRole('button',{name:'Keep editing',exact:true}).click();
    assert.equal(await page.getByLabel('Term for CSEN 102').inputValue(),'Spring');
    await page.getByRole('button', {name:'Cancel',exact:true}).click();
    await discard.getByRole('button',{name:'Discard changes',exact:true}).click();
    await page.getByRole('button', {name:'Edit draft',exact:true}).waitFor();
    assert.equal(await page.locator('tbody tr').first().getByText('Summer',{exact:true}).count(),1);
    const output = process.env.PROJECT_X_SCREENSHOT_DIR;
    if (output) { fs.mkdirSync(output, {recursive:true}); await page.screenshot({path:path.join(output,'graduation-draft-desktop.png'),fullPage:true}); }
    await page.getByRole('button', {name:'New draft',exact:true}).click();
    await page.getByRole('button', {name:'Save private draft',exact:true}).waitFor();
    await page.getByLabel('Term for CSEN 102').selectOption('Winter');
    await page.getByLabel('Saved plans',{exact:true}).selectOption('draft1');
    await discard.getByRole('button',{name:'Keep editing',exact:true}).click();
    assert.equal(await page.getByLabel('Term for CSEN 102').inputValue(),'Winter');
    await page.getByLabel('Saved plans',{exact:true}).selectOption('draft1');
    await discard.getByRole('button',{name:'Discard changes',exact:true}).click();
    await page.getByRole('button',{name:'New draft',exact:true}).click();
    await page.getByRole('button', {name:'Save private draft',exact:true}).waitFor();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    assert.equal(overflow,false,'No horizontal overflow on desktop');
    const label = await page.getByText('Academic year starts in',{exact:true}).boundingBox();
    const input = await page.getByLabel('Academic year starts in',{exact:true}).boundingBox();
    assert.ok(label.y + label.height <= input.y, 'Label sits above input');
    await page.getByLabel('Saved plans',{exact:true}).selectOption('draft1');
    await page.getByRole('button', {name:'Delete draft',exact:true}).waitFor();
    await page.getByRole('button', {name:'Delete draft',exact:true}).click();
    const deletion = page.getByRole('dialog',{name:'Delete draft?',exact:true});
    await deletion.waitFor();
    await deletion.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
    const dialogBox = await deletion.boundingBox();
    assert.ok(Math.abs(dialogBox.x + dialogBox.width/2 - 640) < 2);
    assert.ok(Math.abs(dialogBox.y + dialogBox.height/2 - 450) < 2);
    assert.equal(await deletion.getByRole('button',{name:'Cancel',exact:true}).evaluate(element=>element===document.activeElement),true);
    await page.keyboard.press('Escape');
    await deletion.waitFor({state:'hidden'});
    await page.getByRole('button', {name:'Delete draft',exact:true}).click();
    await deletion.getByRole('button',{name:'Cancel',exact:true}).click();
    await deletion.waitFor({state:'hidden'});
    assert.equal(await page.getByLabel('Saved plans',{exact:true}).locator('option').count(),2);
    await page.evaluate(() => { window.failDelete=true; });
    await page.getByRole('button', {name:'Delete draft',exact:true}).click();
    await deletion.getByRole('button',{name:'Delete draft',exact:true}).click();
    await page.getByRole('alert').getByText('Draft could not be deleted.',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('Saved plans',{exact:true}).inputValue(),'draft1');
    await page.evaluate(() => { window.failDelete=false; });
    await deletion.getByRole('button', {name:'Delete draft',exact:true}).click();
    await page.getByText('Draft deleted.',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('Saved plans',{exact:true}).locator('option').count(),1);
    await page.getByRole('button', {name:'Save private draft',exact:true}).waitFor();
    if (output) await page.screenshot({path:path.join(output,'graduation-draft-desktop-new.png'),fullPage:true});
    await page.getByRole('button',{name:'Save private draft',exact:true}).click();
    await page.getByRole('button',{name:'Submit plan',exact:true}).click();
    const submission=page.getByRole('dialog',{name:'Submit graduation plan?',exact:true});
    await submission.getByRole('button',{name:'Cancel',exact:true}).click();
    assert.equal(await page.getByRole('button',{name:'Edit draft',exact:true}).count(),1);
    await page.getByRole('button',{name:'Submit plan',exact:true}).click();
    await submission.getByRole('button',{name:'Submit plan',exact:true}).click();
    await page.getByRole('alert').getByText('Resolve the plan issues before submitting.',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Edit draft',exact:true}).count(),1);
    await page.evaluate(()=>{window.allowSubmit=true;});
    await page.getByRole('button',{name:'Submit plan',exact:true}).click();
    await submission.getByRole('button',{name:'Submit plan',exact:true}).click();
    await page.getByText('Plan submitted.',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Edit draft',exact:true}).count(),0);
    assert.equal(await page.getByRole('button',{name:'Delete draft',exact:true}).count(),0);
    await page.getByRole('button',{name:'New draft',exact:true}).click();
    await page.getByLabel('Saved plans',{exact:true}).selectOption('draft1');
    await page.getByText('Submitted · Awaiting Coordinator review',{exact:true}).waitFor();
    assert.equal(await page.locator('tbody select').count(),0);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});
