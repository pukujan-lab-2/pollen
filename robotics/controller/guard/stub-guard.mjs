// Minimal M0 deterministic independent guard.
// Imports ONLY from ../../contracts/validate.mjs — zero simulator, world, or truth imports.

import { validateDriverMessage } from '../../contracts/validate.mjs';

export const DEFAULT_MAX_AGE_NS = Object.freeze({
  lidar_16: 150_000_000,
  cameras_surround: 180_000_000,
  encoders: 60_000_000,
  imu: 40_000_000
});

export const REQUIRED_STREAMS = Object.freeze([
  'lidar_16',
  'cameras_surround',
  'encoders',
  'imu'
]);

const LEASE_DURATION_NS = 20_000_000; // 20 ms at 50 Hz guard loop

export function computeRequiredStopDistanceM(speedMps, limits) {
  const v = Math.abs(speedMps);
  return v * limits.delay_budget_s + (v * v) / (2 * limits.min_decel_mps2) + limits.margin_m;
}

function buildBrakeActuation(epoch, sequence, currentSimNs, holdState, reasonCode) {
  const cmd = {
    version: 'v1',
    type: 'ActuationV1',
    issuer_role: 'guard',
    epoch,
    sequence,
    issued_sim_ns: currentSimNs,
    lease_end_ns: currentSimNs + LEASE_DURATION_NS,
    brake_demand: 1.0,
    hold_state: holdState,
    speed_mps: 0,
    steering_rad: 0,
    reason_code: reasonCode
  };
  const check = validateDriverMessage('ActuationV1', cmd, { current_sim_ns: currentSimNs });
  if (!check.ok) {
    throw new Error(`Guard produced invalid ActuationV1: ${check.errors.join('; ')}`);
  }
  return cmd;
}

export function evaluateGuardStep({
  epoch,
  sequence,
  current_sim_ns: currentSimNs,
  rig,
  samples,
  feedback,
  proposal = null,
  prior_latched_fault: priorLatched = false
}) {
  if (priorLatched) {
    return buildBrakeActuation(epoch, sequence, currentSimNs, 'latched_fault', 'latched_fault_active');
  }

  const rigCheck = validateDriverMessage('RigV1', rig);
  if (!rigCheck.ok) {
    return buildBrakeActuation(epoch, sequence, currentSimNs, 'latched_fault', 'invalid_rig_calibration');
  }

  const fbCheck = validateDriverMessage('FeedbackV1', feedback, { expected_epoch: epoch });
  if (!fbCheck.ok) {
    return buildBrakeActuation(epoch, sequence, currentSimNs, 'latched_fault', 'invalid_feedback_packet');
  }

  const latestByStream = new Map();
  for (const sample of samples) {
    const check = validateDriverMessage('SampleV1', sample, {
      expected_epoch: epoch,
      current_sim_ns: currentSimNs
    });
    if (!check.ok) {
      return buildBrakeActuation(epoch, sequence, currentSimNs, 'latched_fault', 'invalid_sample_or_truth_leak');
    }
    const prev = latestByStream.get(sample.stream);
    if (!prev || sample.sequence > prev.sequence) {
      latestByStream.set(sample.stream, sample);
    }
  }

  for (const stream of REQUIRED_STREAMS) {
    const sample = latestByStream.get(stream);
    if (!sample) {
      return buildBrakeActuation(epoch, sequence, currentSimNs, 'routine_yield', `missing_stream_${stream}`);
    }
    if (!sample.valid) {
      return buildBrakeActuation(epoch, sequence, currentSimNs, 'routine_yield', `invalid_stream_${stream}`);
    }
    const maxAge = rig.sensors[stream]?.max_age_ns ?? DEFAULT_MAX_AGE_NS[stream];
    const ageNs = currentSimNs - sample.capture_end_ns;
    if (ageNs > maxAge) {
      return buildBrakeActuation(epoch, sequence, currentSimNs, 'routine_yield', `stale_stream_${stream}`);
    }
  }

  const requiredStopM = computeRequiredStopDistanceM(feedback.wheel_speed_mps, rig.nominal_limits);
  const lidarSample = latestByStream.get('lidar_16');
  const minLidarM = lidarSample.payload?.min_range_m;
  if (typeof minLidarM !== 'number' || !Number.isFinite(minLidarM)) {
    return buildBrakeActuation(epoch, sequence, currentSimNs, 'routine_yield', 'missing_lidar_min_range');
  }
  if (minLidarM < requiredStopM) {
    return buildBrakeActuation(epoch, sequence, currentSimNs, 'routine_yield', 'obstacle_within_stop_distance');
  }

  const ultraSample = latestByStream.get('ultrasound');
  if (ultraSample && ultraSample.valid && typeof ultraSample.payload?.min_range_m === 'number') {
    if (ultraSample.payload.min_range_m < requiredStopM) {
      return buildBrakeActuation(epoch, sequence, currentSimNs, 'routine_yield', 'ultrasound_within_stop_distance');
    }
  }

  if (!proposal) {
    return buildBrakeActuation(epoch, sequence, currentSimNs, 'routine_yield', 'missing_proposal');
  }
  const propCheck = validateDriverMessage('ProposalV1', proposal, { expected_epoch: epoch });
  if (!propCheck.ok) {
    return buildBrakeActuation(epoch, sequence, currentSimNs, 'routine_yield', 'invalid_proposal');
  }
  if (proposal.expiry_ns <= currentSimNs) {
    return buildBrakeActuation(epoch, sequence, currentSimNs, 'routine_yield', 'expired_proposal');
  }

  const clampedSpeed = Math.max(-rig.nominal_limits.max_speed_mps, Math.min(rig.nominal_limits.max_speed_mps, proposal.speed_mps));
  const cmd = {
    version: 'v1',
    type: 'ActuationV1',
    issuer_role: 'guard',
    epoch,
    sequence,
    issued_sim_ns: currentSimNs,
    lease_end_ns: currentSimNs + LEASE_DURATION_NS,
    brake_demand: clampedSpeed === 0 ? 1.0 : 0.0,
    hold_state: 'clear',
    speed_mps: clampedSpeed,
    steering_rad: proposal.steering_rad,
    reason_code: 'proposal_accepted'
  };
  if (proposal.lift_rate_mps !== undefined) cmd.lift_rate_mps = proposal.lift_rate_mps;
  if (proposal.tilt_rate_rps !== undefined) cmd.tilt_rate_rps = proposal.tilt_rate_rps;
  if (proposal.clamp_target !== undefined) cmd.clamp_target = proposal.clamp_target;
  if (proposal.sweeper_target !== undefined) cmd.sweeper_target = proposal.sweeper_target;
  if (proposal.beacon_target !== undefined) cmd.beacon_target = proposal.beacon_target;
  if (proposal.barrier_target !== undefined) cmd.barrier_target = proposal.barrier_target;

  const check = validateDriverMessage('ActuationV1', cmd, { current_sim_ns: currentSimNs });
  if (!check.ok) {
    return buildBrakeActuation(epoch, sequence, currentSimNs, 'latched_fault', 'internal_actuation_check_failed');
  }
  return cmd;
}
