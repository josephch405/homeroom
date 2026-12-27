import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { renderLoopsPage } from "../../src/ui/hq_pages.js";
import { coverage } from "../../src/core/coverage.js";
import { createHqService } from "../../src/core/service.js";
import { normalizeLoopWrite, formatLoopYaml } from "../../src/core/loops.js";

const loop = {
  id:"demo.weekly", name:"Weekly", project:"demo", purpose:"Review", status:"ACTIVE",
  schedule:{cron:"0 9 * * 4", tz:"America/Los_Angeles", slack:"3h"},
  lifecycle:{asked_by:"Owner"}, created_at:"2026-12-20T00:00Z",
  runner:{kind:"LOCAL", ref:"test"}, effects:{level:"READ_ONLY"}, health:{stale_after:"8d"},
};
const check = (schedule, now, runs=[]) => coverage({...loop,schedule},runs,now);
const run = (started_at, result="OK") => ({started_at,result});

test("weekly grace, gap and separate duplicate signal", () => {
  const t = "2026-12-24T17:00:00.000Z";
  assert.equal(check(loop.schedule,"2026-12-24T19:59Z").overdue,false);
  const c = check(loop.schedule,"2026-12-24T20:01Z");
  assert.deepEqual(c.missing_reports,[t]);
  assert.equal(c.next_expected_at,"2026-12-31T17:00:00.000Z");
  const retry = [run(t,"FAILED"),run(t,"NOOP")];
  assert.deepEqual(check(loop.schedule,"2026-12-24T21:00Z",retry).possible_duplicates,[]);
  assert.deepEqual(check(loop.schedule,"2026-12-24T21:00Z",[...retry,run(t)]).possible_duplicates,[t]);
  assert.equal(check(loop.schedule,"2026-12-24T21:00Z",[run(t,"FAILED")]).overdue,false);
});

test("later success cannot conceal an earlier gap even with overlapping slack", () => {
  const s = {cron:"7,37 * 26-31 12 *",slack:"12h"};
  const c = check(s,"2026-12-26T13:10Z",[run("2026-12-26T01:09Z")]);
  assert.equal(c.overdue,false);
  assert.deepEqual(c.missing_reports,["2026-12-26T00:37:00.000Z","2026-12-26T00:07:00.000Z"]);
});

test("wall time skips spring gap and keeps both fold instants", () => {
  const s = {...loop.schedule,cron:"30 2 * * *"};
  assert.equal(check(s,"2027-03-14T09:30Z").next_expected_at,"2027-03-15T09:30:00.000Z");
  assert.equal(check({...s,cron:"30 1 * * *"},"2027-11-07T08:35Z").next_expected_at,"2027-11-07T09:30:00.000Z");
});

test("multiple cron windows survive normalization and YAML export", () => {
  const schedule = {cron:"7,37 6-23 4 1 *",extra_crons:["7,37 * 5-17 1 *","7,37 0-4 18 1 *"],tz:"UTC",slack:"3h"};
  assert.deepEqual(JSON.parse(normalizeLoopWrite({...loop,schedule}).schedule_json),schedule);
  assert.match(formatLoopYaml({...loop,schedule,notify:{},cost:{}}),/extra_crons:/);
  assert.equal(check(schedule,"2027-01-04T23:40Z").next_expected_at,"2027-01-05T00:07:00.000Z");
  assert.throws(() => normalizeLoopWrite({...loop,schedule:{...schedule,extra_crons:["bad"]}}));
});

test("one-shot, events, invalid zone, paused and expired schedules", () => {
  const now = "2026-12-25T01:00Z";
  assert.equal(check({once_at:"2026-12-24T00:00Z",slack:"1d"},now).overdue,true);
  assert.equal(check({on_event:"push"},now),null);
  assert.equal(check({...loop.schedule,tz:"Bad/Zone"},now).unsupported,true);
  assert.equal(coverage({...loop,status:"PAUSED"},[],now),null);
  assert.equal(coverage({...loop,lifecycle:{ends_at:"2026-12-26"}},[],now).next_expected_at,null);
});

test("SQLite list, attention and detail share evidence without exposing runs by default", async () => {
  const sql = new DatabaseSync(":memory:");
  sql.exec("CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT); CREATE TABLE projects(slug TEXT PRIMARY KEY)");
  sql.exec(readFileSync("migrations/0007_loops.sql","utf8"));
  const row = {...normalizeLoopWrite(loop), created_by:"test",updated_by:"test",
    created_at:loop.created_at,updated_at:loop.created_at};
  const keys = sql.prepare("PRAGMA table_info(loops)").all().map(x=>x.name).filter(k=>k in row);
  sql.prepare(`INSERT INTO loops (${keys}) VALUES (${keys.map(()=>"?")})`).run(...keys.map(k=>row[k]));
  const db = {prepare:q=>({bind:(...args)=>({
    all:()=>({results:sql.prepare(q).all(...args)}),first:()=>sql.prepare(q).get(...args),
  })})};
  const svc = createHqService(db,{now:()=>"2026-12-24T21:01:00Z"});
  const [gap] = await svc.listLoops({status:"attention"});
  assert.equal(gap.coverage.overdue,true);
  assert.equal(gap.runs,undefined);
  const insert = sql.prepare("INSERT INTO loop_runs(id,loop_id,started_at,finished_at,result,recorded_by,created_at) VALUES (?,?,'2026-12-24T17:01Z','2026-12-24T17:02Z','OK','test','2026-12-24T17:02Z')");
  insert.run("first",loop.id);
  assert.equal((await svc.listLoops({status:"attention"})).length,0);
  insert.run("second",loop.id);
  assert.deepEqual(await svc.listLoops({status:"attention"}),[]);
  const [dup] = await svc.listLoops({include_runs:true});
  const page = renderLoopsPage({loops:[dup], email:"test@example.org"});
  assert.match(page,/Report audit · 1 loop/);
  assert.match(page,/demo.weekly<\/td><td>—<\/td><td>2026-12-24 17:00/);
  assert.doesNotMatch(page,/Overdue report for/);
  assert.equal(dup.runs.length,2);
  assert.equal(dup.coverage.possible_duplicates.length,1);
  assert.deepEqual((await svc.getLoop(loop.id,{runsLimit:1})).coverage,dup.coverage);
  for (const update of ["last_result='FAILED', consecutive_failures=1", "last_result='OK', consecutive_failures=0, review_at='2026-12-23'"]) {
    sql.exec("UPDATE loops SET " + update);
    assert.equal((await svc.listLoops({status:"attention"})).length,1);
  }
  sql.close();
});

test("only a missing slot without a later report stays overdue", () => {
  const schedule = {cron:"0 9 * * *",slack:"3h"};
  const now = "2026-12-26T13:00Z";
  const current = check(schedule,now,[run("2026-12-25T09:04Z")]);
  assert.equal(current.overdue,true);
  assert.equal(current.missing_reports.length,2);
  const recovered = check(schedule,now,[run("2026-12-26T09:04Z")]);
  assert.equal(recovered.overdue,false);
  assert.equal(recovered.missing_reports.length,2);
});
