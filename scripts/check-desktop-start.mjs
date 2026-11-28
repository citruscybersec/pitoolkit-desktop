// Opens the built desktop screens (dist) in a real browser and fails if they
// do not start: a blank window, an uncaught error while starting, the "could
// not start" message, or a feature that did not load.
//
// The type-check and the tests cannot see this kind of fault. The bundler puts
// every module in one file in its own order, so an import loop that is harmless
// in `npm run dev` and in the tests can break the built app at start-up. That
// shipped once (0.3.0-test.2 opened to a white window).
//
// Uses a browser that is already on the machine (Chrome or Edge). Nothing is
// installed. Usage: node scripts/check-desktop-start.mjs [dist] [--allow-skip]

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';

const args = process.argv.slice(2);
const allowSkip = args.includes('--allow-skip');
const root = resolve(args.find((arg) => !arg.startsWith('--')) ?? 'dist');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

function findBrowser() {
  const env = process.env;
  const candidates = [
    env.PITOOLKIT_CHECK_BROWSER,
    env.CHROME_BIN,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ];
  for (const base of [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA]) {
    if (!base) continue;
    candidates.push(join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    candidates.push(join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  }
  return candidates.find((path) => path && existsSync(path));
}

// Runs in the page before the app's own script. It records what goes wrong
// while starting and sends one report back to this script.
function reporter(withShell) {
  const shell = `
    var cb = 0;
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
      transformCallback: function (fn) { cb += 1; window['_' + cb] = fn; return cb; },
      unregisterCallback: function () {},
      convertFileSrc: function (path) { return path; },
      invoke: function (command, args) {
        // Inside the installed app, the log goes to the shell and not to the console.
        if (command === 'plugin:log|log' && args && args.message) logged.push(String(args.message));
        return new Promise(function (_, reject) {
          setTimeout(function () { reject('check: ' + command + ' is not available here'); }, 10);
        });
      },
    };`;
  return `<script>(function () {
    var uncaught = [];
    var logged = [];
    window.addEventListener('error', function (event) { uncaught.push(String(event.message)); });
    window.addEventListener('unhandledrejection', function (event) { logged.push('rejection: ' + String(event.reason)); });
    var original = console.error;
    console.error = function () {
      logged.push(Array.prototype.map.call(arguments, String).join(' '));
      return original.apply(console, arguments);
    };
    ${withShell ? shell : ''}
    var started = Date.now();
    function send() {
      var el = document.getElementById('root');
      var body = JSON.stringify({
        children: el ? el.children.length : -1,
        text: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 400),
        uncaught: uncaught.slice(0, 10),
        logged: logged.slice(0, 40).map(function (line) { return line.slice(0, 300); }),
      });
      fetch('/__report', { method: 'POST', body: body });
    }
    function wait() {
      var el = document.getElementById('root');
      var ready = el && el.children.length > 0;
      if (ready || uncaught.length > 0 || Date.now() - started > 8000) setTimeout(send, 1500);
      else setTimeout(wait, 100);
    }
    window.addEventListener('load', wait);
  })();</script>`;
}

function serve(withShell, onReport) {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    if (request.method === 'POST' && url.pathname === '/__report') {
      let body = '';
      request.on('data', (chunk) => (body += chunk));
      request.on('end', () => {
        response.end('ok');
        onReport(JSON.parse(body));
      });
      return;
    }
    const relative = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    const file = normalize(join(root, relative));
    if (!(file === root || file.startsWith(root + sep)) || !existsSync(file)) {
      response.writeHead(404).end('not found');
      return;
    }
    let content = readFileSync(file);
    if (relative === 'index.html') {
      const html = content.toString('utf8');
      if (!html.includes('<head>')) throw new Error('index.html has no <head> to check from');
      content = Buffer.from(html.replace('<head>', '<head>' + reporter(withShell)));
    }
    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(content);
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}

async function run(browser, withShell) {
  let report;
  let gotReport;
  const reported = new Promise((done) => (gotReport = done));
  const server = await serve(withShell, (value) => {
    report = value;
    gotReport();
  });
  const profile = mkdtempSync(join(tmpdir(), 'pitoolkit-start-check-'));
  const child = spawn(
    browser,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      `--user-data-dir=${profile}`,
      `http://127.0.0.1:${server.address().port}/`,
    ],
    { stdio: 'ignore' },
  );
  let timer;
  const timeout = new Promise((done) => (timer = setTimeout(done, 60000)));
  await Promise.race([reported, timeout]);
  clearTimeout(timer);
  child.kill();
  server.close();
  server.closeAllConnections?.();
  await new Promise((done) => setTimeout(done, 500));
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  } catch {
    // A browser that is slow to let go of its profile folder is not a failure.
  }
  return report;
}

function problemsIn(report) {
  if (!report) return ['the browser never reported back (60 seconds)'];
  const problems = [];
  if (report.children < 1) problems.push('the window stayed blank (nothing was drawn)');
  for (const message of report.uncaught) problems.push(`uncaught error while starting: ${message}`);
  if (/could not start/i.test(report.text)) problems.push('the "PIToolkit could not start" message was shown');
  for (const line of report.logged) {
    if (/A feature did not load|does not export "feature"|could not start/i.test(line)) problems.push(`logged: ${line}`);
  }
  return problems;
}

if (!existsSync(join(root, 'index.html'))) {
  console.error(`${root} has no index.html. Run "npm run build" first.`);
  process.exit(1);
}

const browser = findBrowser();
if (!browser) {
  const message = 'No Chrome or Edge was found to open the built screens in (set PITOOLKIT_CHECK_BROWSER to one).';
  if (allowSkip) {
    console.warn(`Skipped the start-up check: ${message}`);
    process.exit(0);
  }
  console.error(message);
  process.exit(1);
}

let failed = false;
for (const [name, withShell] of [
  ['on its own', false],
  ['as the installed app would load it', true],
]) {
  const report = await run(browser, withShell);
  const problems = problemsIn(report);
  if (problems.length > 0) {
    failed = true;
    console.error(`The built screens do not start (${name}):`);
    for (const problem of problems) console.error(`  ${problem}`);
    if (report) console.error(`  on screen: "${report.text.slice(0, 160)}"`);
  } else {
    console.log(`Checked ${name}: the built screens start ("${report.text.slice(0, 60)}…").`);
  }
}
process.exit(failed ? 1 : 0);
