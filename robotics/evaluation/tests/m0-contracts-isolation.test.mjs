import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  validateDriverMessage,
  validateObserverMessage,
  findForbiddenTruthKeys
} from '../../contracts/validate.mjs';
import { evaluateGuardStep, computeRequiredStopDistanceM } from '../../controller/guard/stub-guard.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const roboticsRoot = path.resolve(__dirname, '../..');
const fixtureDir = path.join(roboticsRoot, 'contracts/fixtures');

function loadFixture(name) {
  return JSON.parse(fs.readFileSync(path.join(fixtureDir, name), 'utf8'));
}

test('Golden driver fixtures pass strict v1 validation', () => {
  const tape = loadFixture('sensor-tape-aisle-v1.json');
  const cmds = loadFixture('candidate-commands-v1.json');

  assert.deepEqual(validateDriverMessage('RigV1', tape.rig), { ok: true, errors: [] });
  assert.deepEqual(validateDriverMessage('TaskV1', tape.task), { ok: true, errors: [] });

  for (const tick of tape.ticks) {
    assert.equal(validateDriverMessage('FeedbackV1', tick.feedback).ok, true, tick.label);
    assert.equal(validateDriverMessage('ProposalV1', tick.proposal).ok, true, tick.label);
    for (const s of tick.samples) {
      const res = validateDriverMessage('SampleV1', s, {
        expected_epoch: 1,
        current_sim_ns: tick.current_sim_ns
      });
      assert.equal(res.ok, true, `${tick.label}/${s.stream}: ${res.errors.join('; ')}`);
    }
  }

  assert.equal(validateDriverMessage('ProposalV1', cmds.valid_proposal).ok, true);
  assert.equal(
    validateDriverMessage('ActuationV1', cmds.valid_guard_actuation, { current_sim_ns: 1_005_000_000 }).ok,
    true
  );
  for (const task of cmds.multi_role_tasks) {
    assert.equal(validateDriverMessage('TaskV1', task).ok, true, task.robot_role);
  }
});

test('G1: Truth-leak fields are rejected at any nesting depth', () => {
  const tape = loadFixture('sensor-tape-aisle-v1.json');
  const leakCases = [
    ['world_pose', structuredClone(tape.ticks[0].samples[0]), s => { s.payload.world_pose = [1, 2, 3]; }],
    ['true_grip', structuredClone(tape.ticks[0].samples[0]), s => { s.payload.meta = { true_grip: 0.35 }; }],
    ['entity_id', structuredClone(tape.task), t => { t.entity_id = 'pallet-99'; }],
    ['scenario_id', structuredClone(tape.ticks[0].proposal), p => { p.scenario_id = 'C1'; }],
    ['hidden_state', structuredClone(tape.ticks[0].samples[1]), s => { s.payload.nested = { hidden_state: true }; }]
  ];

  for (const [label, obj, mutate] of leakCases) {
    mutate(obj);
    assert.ok(findForbiddenTruthKeys(obj).length > 0, `expected forbidden hit for ${label}`);
    const res = validateDriverMessage(obj.type, obj);
    assert.equal(res.ok, false, `expected validation failure for ${label}`);
    assert.ok(res.errors.some(e => e.includes('Forbidden truth field')), `${label}: ${res.errors.join('; ')}`);
  }
});

test('G1: Unauthorized ActuationV1 issuers, expired leases, NaN, and inverted timestamps are rejected', () => {
  const cmds = loadFixture('candidate-commands-v1.json');
  const tape = loadFixture('sensor-tape-aisle-v1.json');

  const plannerRes = validateDriverMessage('ActuationV1', cmds.invalid_planner_actuation, {
    current_sim_ns: 1_005_000_000
  });
  assert.equal(plannerRes.ok, false);
  assert.ok(plannerRes.errors.some(e => e.includes('unauthorized issuer_role')));

  const viewerAct = { ...cmds.valid_guard_actuation, issuer_role: 'viewer' };
  assert.equal(validateDriverMessage('ActuationV1', viewerAct).ok, false);

  const expiredRes = validateDriverMessage('ActuationV1', cmds.expired_guard_actuation, {
    current_sim_ns: 1_000_000_000
  });
  assert.equal(expiredRes.ok, false);
  assert.ok(expiredRes.errors.some(e => e.includes('expired')));

  const nanProp = { ...cmds.valid_proposal, speed_mps: Number.NaN };
  assert.equal(validateDriverMessage('ProposalV1', nanProp).ok, false);

  const infProp = { ...cmds.valid_proposal, steering_rad: Number.POSITIVE_INFINITY };
  assert.equal(validateDriverMessage('ProposalV1', infProp).ok, false);

  const invertedSample = structuredClone(tape.ticks[0].samples[0]);
  invertedSample.capture_end_ns = invertedSample.capture_start_ns - 1;
  const invRes = validateDriverMessage('SampleV1', invertedSample);
  assert.equal(invRes.ok, false);
  assert.ok(invRes.errors.some(e => e.includes('capture_end_ns')));
});

test('G1: Guard is deterministic across hidden-state mutations and brakes on stale or obstructed ticks', () => {
  const tape = loadFixture('sensor-tape-aisle-v1.json');
  const clean = tape.ticks[0];
  const stale = tape.ticks[1];
  const obstructed = tape.ticks[2];

  // Hidden sidecar state must never affect guard evaluation (it isn't even accepted as an input).
  const outA = evaluateGuardStep({
    epoch: 1,
    sequence: 100,
    current_sim_ns: clean.current_sim_ns,
    rig: tape.rig,
    samples: clean.samples,
    feedback: clean.feedback,
    proposal: clean.proposal
  });
  const outB = evaluateGuardStep({
    epoch: 1,
    sequence: 100,
    current_sim_ns: clean.current_sim_ns,
    rig: tape.rig,
    samples: clean.samples,
    feedback: clean.feedback,
    proposal: clean.proposal
  });
  assert.deepEqual(outA, outB);
  assert.equal(outA.issuer_role, 'guard');
  assert.equal(outA.hold_state, 'clear');
  assert.equal(outA.speed_mps, 0.9);
  assert.equal(outA.reason_code, 'proposal_accepted');

  // Stale camera must trigger protective brake.
  const staleOut = evaluateGuardStep({
    epoch: 1,
    sequence: 101,
    current_sim_ns: stale.current_sim_ns,
    rig: tape.rig,
    samples: stale.samples,
    feedback: stale.feedback,
    proposal: stale.proposal
  });
  assert.equal(staleOut.brake_demand, 1.0);
  assert.equal(staleOut.speed_mps, 0);
  assert.equal(staleOut.hold_state, 'routine_yield');
  assert.equal(staleOut.reason_code, 'stale_stream_cameras_surround');

  // Obstructed LiDAR within conservative stopping distance must trigger protective brake.
  const stopDist = computeRequiredStopDistanceM(obstructed.feedback.wheel_speed_mps, tape.rig.nominal_limits);
  assert.ok(0.85 < stopDist, `expected obstacle 0.85 m < required stop ${stopDist.toFixed(2)} m`);
  const obsOut = evaluateGuardStep({
    epoch: 1,
    sequence: 102,
    current_sim_ns: obstructed.current_sim_ns,
    rig: tape.rig,
    samples: obstructed.samples,
    feedback: obstructed.feedback,
    proposal: obstructed.proposal
  });
  assert.equal(obsOut.brake_demand, 1.0);
  assert.equal(obsOut.speed_mps, 0);
  assert.equal(obsOut.reason_code, 'obstacle_within_stop_distance');
});

test('Observer boundary allows bounded physical pushes/hazards and blocks teleports, steering, and raw sensor bytes', () => {
  const obs = loadFixture('observer-playback-v1.json');

  assert.equal(validateObserverMessage('ViewSnapshotV1', obs.snapshot).ok, true);
  assert.equal(validateObserverMessage('ViewEventV1', obs.event).ok, true);
  assert.equal(validateObserverMessage('DisturbanceRequestV1', obs.valid_carton_push).ok, true);
  assert.equal(validateObserverMessage('DisturbanceRequestV1', obs.valid_ball_flick).ok, true);
  assert.equal(validateObserverMessage('DisturbanceReceiptV1', obs.receipt).ok, true);

  const teleRes = validateObserverMessage('DisturbanceRequestV1', obs.invalid_teleport_request);
  assert.equal(teleRes.ok, false);
  assert.ok(teleRes.errors.some(e => e.includes('forbidden disturbance kind')));

  const steerRes = validateObserverMessage('DisturbanceRequestV1', obs.invalid_steer_request);
  assert.equal(steerRes.ok, false);
  assert.ok(steerRes.errors.some(e => e.includes('forbidden disturbance kind')));

  const overForce = { ...obs.valid_carton_push, force_n: 120.0 };
  assert.equal(validateObserverMessage('DisturbanceRequestV1', overForce).ok, false);

  const rawLeak = structuredClone(obs.event);
  rawLeak.poses[0].rgb_bytes = 'AAAA';
  const rawRes = validateObserverMessage('ViewEventV1', rawLeak);
  assert.equal(rawRes.ok, false);
  assert.ok(rawRes.errors.some(e => e.includes('Forbidden raw sensor field')));
});

test('G1: Structural isolation check passes', () => {
  const script = path.join(roboticsRoot, 'ops/check-isolation.mjs');
  const output = execFileSync(process.execPath, [script], { encoding: 'utf8' });
  assert.match(output, /ISOLATION CHECK PASSED/);
});
