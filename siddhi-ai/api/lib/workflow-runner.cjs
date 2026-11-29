'use strict';
const crypto = require('crypto');
const { operationHash } = require('./workspace.cjs');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![\s\S])/i;
const FIELDS = new Set(['workflow_id', 'context', 'persona', 'request_key', 'confirm_model']);
const NOTES = ['This checks only that at least one eligible connection is live, not all workflow requirements. Action discovery during the run may pause on missing accounts. Business-result assertions are not implemented; verification remains not_verified.'];
const SECRET = /gsk_|sk-or-|\b(?:sk_|AIza|AQ\.)[a-z0-9_-]{16,}|\bsk-[a-z0-9_-]{8,}|\beyJ[a-z0-9_-]*\.[a-z0-9_-]+\.[a-z0-9_-]+|["']?(?:api[ _-]?key|password|passwd|client[ _-]?secret|access[ _-]?token|authorization)["']?\s*[:=]\s*\S+/i;

function failure(status, code, message) {
  return Object.assign(new Error(message), { status, code, workflowSafe: true });
}
function jsonRows(raw) {
  return String(raw || '').split('\n').filter(line => line.trim()).map(line => JSON.parse(line));
}
function createWorkflowRunner({ q, qq, catalog, prepareAgent, enqueue, connections }) {
  let schemaPromise;
  async function prepare() {
    if (!schemaPromise) {
      schemaPromise = (async () => {
        await prepareAgent();
        // Operational idempotency/dispatch mapping, not knowledge or agent memory.
        // No FK: both inserts below depend on the same reservation, not FK timing.
        await q(`create table if not exists public.siddhi_workflow_runs (
          request_key uuid primary key, workflow_id int not null check (workflow_id between 1 and 100),
          run_id uuid not null unique, payload_hash text not null, goal text not null,
          persona text not null, created_at timestamptz not null default now())`);
      })().catch(() => { schemaPromise = null; throw failure(503, 'WORKFLOW_UNAVAILABLE', 'Workflow storage is unavailable.'); });
    }
    await schemaPromise;
  }
  function validate(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !FIELDS.has(key))) {
      throw failure(400, 'INVALID_INPUT', 'Only workflow_id, context, persona, request_key and confirm_model are allowed.');
    }
    if (!Number.isInteger(input.workflow_id) || input.workflow_id < 1 || input.workflow_id > 100) {
      throw failure(400, 'INVALID_WORKFLOW', 'workflow_id must be an integer from 1 to 100.');
    }
    if (typeof input.context !== 'string' || input.context.length < 1 || input.context.length > 1800 || !input.context.trim() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(input.context)) {
      throw failure(400, 'INVALID_CONTEXT', 'context must contain 1 to 1800 characters without control codes.');
    }
    if (SECRET.test(input.context)) throw failure(400, 'SECRET_CONTEXT', 'Do not put credentials in workflow context. Use SIDDHI CONNECT.');
    const persona = input.persona === undefined ? 'kalki' : input.persona;
    if (typeof persona !== 'string' || persona.length > 60 || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?![\s\S])/.test(persona)) {
      throw failure(400, 'INVALID_PERSONA', 'persona must be a lowercase employee slug.');
    }
    if (typeof input.request_key !== 'string' || !UUID.test(input.request_key)) throw failure(400, 'INVALID_REQUEST_KEY', 'request_key must be a UUID.');
    if (input.confirm_model !== true) throw failure(400, 'MODEL_CONFIRMATION_REQUIRED', 'confirm_model must be true to approve configured model usage. This does not approve external actions.');
    return { workflow_id: input.workflow_id, context: input.context.trim(), persona, request_key: input.request_key.toLowerCase(), confirm_model: true };
  }
  function eligible(item) {
    if (!item || item.stage !== 'live' || item.expired || (item.account && item.account.expired)) return false;
    const provider = String(item.provider || '').toLowerCase();
    if (!['google', 'zernio', 'composio'].includes(provider) || !String(item.key || '').startsWith(provider + ':')) return false;
    for (const object of [item, item.account]) {
      if (!object) continue;
      for (const key of ['expiresAt', 'expires_at']) {
        if (object[key] != null) {
          const at = Date.parse(object[key]);
          if (!Number.isFinite(at) || at <= Date.now()) return false;
        }
      }
    }
    return true;
  }
  function response(record, reused, queuedReason) {
    return { ok: true, workflow_id: record.workflow_id, run_id: record.run_id, status: record.status,
      ...(queuedReason ? { queued_reason: queuedReason } : {}), reused, verification: 'not_verified', notes: NOTES.slice() };
  }
  async function mapping(requestKey) {
    return jsonRows(await q(`select json_build_object('workflow_id',w.workflow_id,'run_id',w.run_id,
      'payload_hash',w.payload_hash,'status',r.status)::text
      from public.siddhi_workflow_runs w join siddhi_runs r on r.run_id=w.run_id
      where w.request_key='${qq(requestKey)}'::uuid`))[0];
  }
  function reused(record, hash) {
    if (record.payload_hash !== hash) throw failure(409, 'REQUEST_KEY_CONFLICT', 'request_key is already reserved for different workflow input or source.');
    return response(record, true);
  }
  async function run(input) {
    try {
      const payload = validate(input);
      const definition = catalog.items.find(item => item.id === payload.workflow_id);
      if (!definition) throw failure(400, 'INVALID_WORKFLOW', 'Workflow definition not found.');
      if (definition.scope !== 'planned') throw failure(409, 'WORKFLOW_DEFERRED', 'This workflow is blocked until the owner explicitly changes its catalog scope.');
      if (!/^[0-9a-f]{64}$/i.test(catalog.sourceSha256 || '')) throw failure(503, 'CATALOG_UNAVAILABLE', 'Workflow source identity is unavailable.');
      // Fixed field order is canonical; also bind the exact definition to its source.
      const hash = crypto.createHash('sha256').update(JSON.stringify({ ...payload, sourceSha256: catalog.sourceSha256,
        chain: definition.chain, expectedResult: definition.expectedResult, scope: definition.scope })).digest('hex');
      await prepare();
      const prior = await mapping(payload.request_key);
      if (prior) return reused(prior, hash);
      const active = String(await q(`select slug from siddhi_employees where active and slug='${qq(payload.persona)}' limit 1`)).trim();
      if (active !== payload.persona) throw failure(400, 'INACTIVE_PERSONA', 'persona must be an active employee.');
      if (definition.domainId !== 10) {
        const live = await connections();
        if (!live || live.ok !== true || !Array.isArray(live.groups)) throw failure(503, 'CONNECTIONS_UNAVAILABLE', 'Connection status is unavailable.');
        if (!live.groups.some(group => Array.isArray(group.items) && group.items.some(eligible))) {
          throw failure(409, 'REQUIRES_CONNECTION', 'At least one live SIDDHI CONNECT business account is required. The protected WhatsApp session that belongs to the outreach engine does not count as one.');
        }
      }
      const goal = `Workflow ID: ${definition.id}\nChain: ${definition.chain}\nExpected result: ${definition.expectedResult}\nContext: ${payload.context}\nRequest key: ${payload.request_key}\nSource SHA256: ${catalog.sourceSha256}\nownerTap: Discover and call live tools, cite actual results, and stage every send, publish, spend, delete or cloud write for explicit owner approval. Model confirmation is NOT an action approval. Cold email cap: 100/day.\nnoLeadEngine: Do not access, change or use Lead Engine or its protected WAHA.\nnoRAG: No internal memory, RAG or vector storage. Never claim stored or recalled knowledge. Pause on missing accounts/actions; never substitute fake data or claim business verification.`;
      if (goal.length > 4000) throw failure(400, 'GOAL_TOO_LONG', 'Workflow and context exceed the agent goal limit.');
      const runId = crypto.randomUUID();
      const inserted = jsonRows(await q(`with reservation as (
        insert into public.siddhi_workflow_runs (request_key,workflow_id,run_id,payload_hash,goal,persona)
        values ('${qq(payload.request_key)}'::uuid,${definition.id},'${runId}'::uuid,'${hash}','${qq(goal)}','${qq(payload.persona)}')
        on conflict (request_key) do nothing returning request_key,workflow_id,run_id,goal,persona
      ), inserted_run as (
        insert into siddhi_runs (run_id,conversation_id,persona,goal,lane,status)
        select run_id,'workflow_'||request_key::text,persona,goal,'agent','queued' from reservation
        returning run_id,status
      ) select json_build_object('workflow_id',reservation.workflow_id,'run_id',inserted_run.run_id,'status',inserted_run.status)::text
        from reservation join inserted_run on inserted_run.run_id=reservation.run_id`))[0];
      if (!inserted) {
        const existing = await mapping(payload.request_key);
        if (!existing) throw failure(503, 'WORKFLOW_UNAVAILABLE', 'Workflow reservation could not be read. Retry with the same request_key.');
        return reused(existing, hash);
      }
      let queuedReason;
      try {
        const queued = await enqueue({ runId, goal, persona: payload.persona, lane: 'agent', conversation_id: 'workflow_' + payload.request_key });
        queuedReason = queued && queued.queued_reason;
      } catch {
        // Both queued records are durable. Boot recovery can dispatch after a crash;
        // a retry must never enqueue this reservation a second time.
        queuedReason = 'enqueue_deferred_to_recovery';
      }
      return response(inserted, false, queuedReason);
    } catch (error) {
      if (error && error.workflowSafe) throw error;
      throw failure(503, 'WORKFLOW_UNAVAILABLE', 'Workflow service is unavailable. Retry with the same request_key.');
    }
  }
  async function get(runId, requestKey) {
    try {
      const byRequest = requestKey !== undefined && requestKey !== null;
      if ((byRequest && (runId !== undefined && runId !== null || typeof requestKey !== 'string' || !UUID.test(requestKey))) || (!byRequest && (typeof runId !== 'string' || !UUID.test(runId)))) throw failure(400, 'INVALID_RUN_ID', 'Supply exactly one valid run_id or request_key.');
      const predicate = byRequest ? "w.request_key='" + qq(requestKey) + "'::uuid" : "w.run_id='" + qq(runId) + "'::uuid";
      await prepare();
      const record = jsonRows(await q(`select json_build_object('workflow_id',w.workflow_id,'request_key',w.request_key,
        'run_id',r.run_id,'status',r.status,'goal',r.goal,'persona',r.persona,'result',coalesce(r.result,''),'error',coalesce(r.error,''),
        'created_at',w.created_at,'started_at',r.started_at,'finished_at',r.finished_at)::text
        from public.siddhi_workflow_runs w join siddhi_runs r on r.run_id=w.run_id where ${predicate}`))[0];
      if (!record) throw failure(404, 'WORKFLOW_NOT_FOUND', 'Tracked workflow run not found.');
      runId = record.run_id;
      const steps = jsonRows(await q(`select json_build_object('seq',seq,'kind',kind,'title',title,'detail',detail,
        'tool',tool,'status',status,'widget',widget,'created_at',created_at)::text
        from siddhi_run_steps where run_id='${qq(runId)}'::uuid order by seq,id`));
      const ops = jsonRows(await q(`select json_build_object('id',id,'method',method,'path',path,'body',coalesce(body,'{}'::jsonb),
        'action',coalesce(action,''),'note',note,'persona',persona,'goal',goal,'status',status,'result',result,
        'created_at',created_at,'decided_at',decided_at)::text from siddhi_staged_ops
        where goal='${qq(record.goal)}' and persona='${qq(record.persona)}' order by id`))
        .map(op => ({ ...op, hash: operationHash(op.method, op.path, op.body, op.action) }));
      const { workflow_id, request_key, ...run } = record;
      return { ok: true, workflow_id, request_key, run, steps, operations: ops, verification: 'not_verified', notes: NOTES.slice() };
    } catch (error) {
      if (error && error.workflowSafe) throw error;
      throw failure(503, 'WORKFLOW_UNAVAILABLE', 'Workflow run status is unavailable.');
    }
  }
  return { run, get };
}
module.exports = { createWorkflowRunner };
