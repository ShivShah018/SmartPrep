import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SAMPLES = join(__dirname, '..', '..', 'samples');

// Isolate test data from the developer's real workspace before app import.
process.env.SMARTPREP_DATA_DIR = mkdtempSync(join(tmpdir(), 'smartprep-e2e-'));
process.env.AUTH_SECRET = 'e2e-test-secret-not-for-production';
process.env.AUTH_REQUIRED = 'true';
process.env.GEMINI_API_KEY = '';

const { default: app } = await import('../app.js');

let server;
let baseUrl;
let primaryToken;
let secondaryToken;
let primaryAnalysisId;

const PRIMARY_EMAIL = `primary-${Date.now()}@example.com`;
const SECONDARY_EMAIL = `secondary-${Date.now()}@example.com`;

before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

after(() => {
  server?.close();
});

function authHeaders(token) {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function register(email, password = 'password123') {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, name: 'Test User' }),
  });
  return { res, body: await res.json() };
}

function papersForm(names) {
  const form = new FormData();
  for (const name of names) {
    const buf = readFileSync(join(SAMPLES, name));
    form.append('papers', new Blob([buf], { type: 'text/plain' }), name);
  }
  form.append('subjectName', 'Data Structures');
  form.append('courseName', 'CS301');
  return form;
}

test('health endpoints report status without authentication', async () => {
  const res = await fetch(`${baseUrl}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.success, true);
  assert.equal(body.data.status, 'ok');
  assert.equal(body.data.authRequired, true);
  assert.equal(body.data.geminiConfigured, false);

  const ready = await fetch(`${baseUrl}/health/ready`);
  assert.equal(ready.status, 200);
  assert.equal((await ready.json()).data.status, 'ready');
});

test('private routes reject unauthenticated requests', async () => {
  for (const path of ['/api/documents', '/api/chat/conversations', '/api/analysis']) {
    const res = await fetch(`${baseUrl}${path}`);
    assert.equal(res.status, 401, `${path} should require auth`);
    const body = await res.json();
    assert.equal(body.success, false);
    assert.match(body.error.message, /Authentication required/i);
  }
});

test('registration rejects weak input and duplicate accounts', async () => {
  const weak = await register('not-an-email', 'short');
  assert.equal(weak.res.status, 400);

  const first = await register(PRIMARY_EMAIL);
  assert.equal(first.res.status, 201);
  assert.ok(first.body.data.token);
  assert.equal(first.body.data.user.email, PRIMARY_EMAIL);
  primaryToken = first.body.data.token;

  const duplicate = await register(PRIMARY_EMAIL);
  assert.equal(duplicate.res.status, 409);
});

test('login validates credentials and issues a token', async () => {
  const wrong = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: PRIMARY_EMAIL, password: 'wrong-password' }),
  });
  assert.equal(wrong.status, 401);

  const ok = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: PRIMARY_EMAIL, password: 'password123' }),
  });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.ok(body.data.token);

  const me = await fetch(`${baseUrl}/api/auth/me`, { headers: authHeaders(body.data.token) });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).data.user.email, PRIMARY_EMAIL);
});

test('rejects unsupported and invalid file content', async () => {
  const unsupported = new FormData();
  unsupported.append('papers', new Blob(['{}'], { type: 'application/json' }), 'notes.json');
  const badType = await fetch(`${baseUrl}/api/analysis`, {
    method: 'POST',
    headers: authHeaders(primaryToken),
    body: unsupported,
  });
  assert.equal(badType.status, 400);
  assert.match((await badType.json()).error.message, /Unsupported file type/);

  const fakePdf = new FormData();
  fakePdf.append('papers', new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'application/pdf' }), 'fake.pdf');
  const badMagic = await fetch(`${baseUrl}/api/analysis`, {
    method: 'POST',
    headers: authHeaders(primaryToken),
    body: fakePdf,
  });
  assert.equal(badMagic.status, 400);
  assert.match((await badMagic.json()).error.message, /not a valid PDF/);
});

test('full deterministic analysis flow produces evidence-based output', async () => {
  const res = await fetch(`${baseUrl}/api/analysis`, {
    method: 'POST',
    headers: authHeaders(primaryToken),
    body: papersForm(['CS301-2022.txt', 'CS301-2023.txt', 'CS301-2024.txt']),
  });

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.success, true);
  const data = body.data;
  primaryAnalysisId = data.id;

  assert.equal(data.analysisMethod, 'deterministic-evidence-engine');
  assert.equal(data.summary.papersUploaded, 3);
  assert.equal(data.summary.papersAnalyzed, 3);
  assert.equal(data.summary.papersFailed, 0);
  assert.equal(data.summary.questionsDetected, 24);
  assert.ok(data.summary.topicsDetected > 0);

  // Per-paper boundaries are preserved.
  assert.equal(data.papers.length, 3);
  for (const paper of data.papers) {
    assert.equal(paper.status, 'ok');
    assert.equal(paper.questions.length, 8);
    assert.match(paper.name, /CS301-\d{4}\.txt/);
  }

  // Frequency is derived from distinct papers and can never exceed them.
  const stack = data.topics.find((topic) => /^Stacks?$/i.test(topic.name));
  assert.ok(stack, 'Stack topic should be detected');
  assert.equal(stack.frequency, 3);
  assert.equal(stack.totalPapers, 3);

  for (const topic of data.topics) {
    assert.ok(topic.frequency <= topic.totalPapers, `${topic.name} frequency must be evidence-bounded`);
    assert.ok(topic.reason.length > 0);
  }

  assert.equal(data.mappingQuality.totalQuestions, 24);
  assert.equal(
    data.mappingQuality.confidentMappings +
      data.mappingQuality.uncertainMappings +
      data.mappingQuality.unmappedQuestions,
    24
  );
  assert.equal(data.mappingQuality.method, 'deterministic-token-evidence-v1');

  assert.ok(data.priorityMatrix.length > 0);
  assert.equal(data.priorityMatrix[0].rank, 1);
  assert.ok(data.priorityMatrix[0].priorityScore >= data.priorityMatrix[data.priorityMatrix.length - 1].priorityScore);

  // Analysis is persisted and retrievable by owner.
  const history = await fetch(`${baseUrl}/api/analysis`, { headers: authHeaders(primaryToken) });
  assert.equal(history.status, 200);
  const historyBody = await history.json();
  assert.ok(historyBody.data.results.some((item) => item.id === primaryAnalysisId));

  const byId = await fetch(`${baseUrl}/api/analysis/${primaryAnalysisId}`, {
    headers: authHeaders(primaryToken),
  });
  assert.equal(byId.status, 200);
  assert.equal((await byId.json()).data.id, primaryAnalysisId);
});

test('failing papers are reported, not silently dropped', async () => {
  const form = new FormData();
  form.append('papers', new Blob([readFileSync(join(SAMPLES, 'CS301-2022.txt'))], { type: 'text/plain' }), 'good.txt');
  // Whitespace-only text passes file-type validation but produces no usable
  // extraction output, exercising the per-paper failure path.
  form.append('papers', new Blob(['   \n   \n'], { type: 'text/plain' }), 'empty-paper.txt');

  const res = await fetch(`${baseUrl}/api/analysis`, {
    method: 'POST',
    headers: authHeaders(primaryToken),
    body: form,
  });
  assert.equal(res.status, 200);
  const { data } = await res.json();
  assert.equal(data.summary.papersUploaded, 2);
  assert.equal(data.summary.papersAnalyzed, 1);
  assert.equal(data.summary.papersFailed, 1);

  const failed = data.papers.find((paper) => paper.status === 'failed');
  assert.equal(failed.name, 'empty-paper.txt');
  assert.ok(failed.error);
  assert.ok(data.documentErrors.some((item) => item.name === 'empty-paper.txt' && item.category === 'pyq'));
});

test('analysis with no files is a 400', async () => {
  const res = await fetch(`${baseUrl}/api/analysis`, {
    method: 'POST',
    headers: authHeaders(primaryToken),
    body: new FormData(),
  });
  assert.equal(res.status, 400);
});

test('user data is isolated between accounts', async () => {
  const second = await register(SECONDARY_EMAIL);
  assert.equal(second.res.status, 201);
  secondaryToken = second.body.data.token;

  const docs = await fetch(`${baseUrl}/api/documents`, { headers: authHeaders(secondaryToken) });
  assert.equal(docs.status, 200);
  assert.deepEqual((await docs.json()).data.documents, []);

  const history = await fetch(`${baseUrl}/api/analysis`, { headers: authHeaders(secondaryToken) });
  assert.equal(history.status, 200);
  assert.deepEqual((await history.json()).data.results, []);

  const stolen = await fetch(`${baseUrl}/api/analysis/${primaryAnalysisId}`, {
    headers: authHeaders(secondaryToken),
  });
  assert.equal(stolen.status, 404);

  const forged = await fetch(`${baseUrl}/api/documents`, {
    headers: { Authorization: 'Bearer not.a.valid.token' },
  });
  assert.equal(forged.status, 401);
});

test('chat SSE completes after the POST body is consumed and persists its answer', async () => {
  const response = await fetch(`${baseUrl}/api/chat/stream`, {
    method: 'POST',
    headers: { ...authHeaders(primaryToken), 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 'What is a low-pass filter?', mode: 'general' }),
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  const stream = await response.text();
  assert.match(stream, /event: meta\n/);
  assert.match(stream, /event: chunk\n/);
  assert.match(stream, /event: done\n/);
  const done = stream.match(/event: done\ndata: (.+)\n/);
  assert.ok(done, 'the server must send its terminal event and close the response');
  const payload = JSON.parse(done[1]);
  assert.ok(payload.assistantMessage.content.length > 0);
  const saved = await fetch(`${baseUrl}/api/chat/conversations/${payload.conversationId}`, {
    headers: authHeaders(primaryToken),
  });
  assert.equal(saved.status, 200);
  const { data } = await saved.json();
  assert.ok(data.messages.some((message) => message.id === payload.assistantMessage.id));
});
