// Zero-dependency runtime validator for Pollen driver/v1 and observer/v1 contracts.
// Enforces schema tightness, truth-leak blocking, monotonic timestamps, guard-only
// actuation authority, and bounded physical viewer disturbances.

export const FORBIDDEN_TRUTH_KEYS = Object.freeze([
  'truth',
  'world_pose',
  'true_pose',
  'entity_id',
  'true_grip',
  'surface_friction',
  'actor_itinerary',
  'mesh_key',
  'seed',
  'score',
  'scenario_id',
  'hidden_map',
  'hazard_truth',
  'segmentation_mask',
  'object_coords',
  'future_kick',
  'optimal_path',
  'true_load_mass',
  'spill_flag',
  'fire_flag',
  'alarm_truth',
  'true_friction'
]);

const FORBIDDEN_TRUTH_SET = new Set(FORBIDDEN_TRUTH_KEYS);
const FORBIDDEN_RAW_SENSOR_KEYS = new Set([
  'rgb_bytes',
  'raw_frame',
  'point_cloud_raw',
  'raw_lidar_rays',
  'audio_pcm_raw',
  'depth_buffer_raw'
]);

const FORBIDDEN_DISTURBANCE_KINDS = new Set([
  'steer',
  'drive',
  'teleport',
  'set_pose',
  'rewind',
  'reset',
  'undo',
  'goal_edit',
  'actuator_cmd',
  'brake_override'
]);

const ROBOT_ROLES = new Set(['forklift', 'cleanup', 'flagger']);
const OPERATIONS = new Set(['deliver', 'retrieve_and_return', 'park', 'sweep_hazard', 'flag_zone', 'hold']);
const FINISH_CONDITIONS = new Set(['supported_and_parked', 'zone_cleared', 'beacon_active_until_cleared', 'stationary_hold']);
const STREAMS = new Set(['cameras_surround', 'close_range_scanner', 'lidar_16', 'ultrasound', 'encoders', 'imu', 'mast_load', 'sweeper', 'beacon', 'audio']);
const HOLD_STATES = new Set(['clear', 'routine_yield', 'latched_fault']);
const GUARD_VERDICTS = new Set(['accept', 'clamp', 'veto_brake', 'latch_hold']);
const HAZARD_KINDS = new Set(['glass_shards', 'liquid_spill', 'loose_debris']);
const DISTURBANCE_KINDS = new Set(['carton_push', 'ball_flick']);
const RECEIPT_STATUSES = new Set(['accepted', 'rejected', 'duplicate']);

const DRIVER_ALLOWED_KEYS = Object.freeze({
  TaskV1: new Set(['version', 'type', 'epoch', 'sequence', 'task_token', 'robot_role', 'operation', 'pickup_code', 'destination_code', 'hazard_zone_code', 'finish_condition', 'issued_sim_ns']),
  RigV1: new Set(['version', 'type', 'calibration_revision', 'robot_role', 'vehicle_dims_m', 'sensors', 'nominal_limits']),
  SampleV1: new Set(['version', 'type', 'epoch', 'stream', 'sequence', 'capture_start_ns', 'capture_end_ns', 'availability_ns', 'frame_id', 'calibration_revision', 'valid', 'payload']),
  FeedbackV1: new Set(['version', 'type', 'epoch', 'sequence', 'sim_ns', 'wheel_speed_mps', 'steering_rad', 'imu_accel_mps2', 'imu_gyro_rps', 'brake_active', 'last_accepted_cmd_seq', 'fork_height_m', 'mast_tilt_rad', 'clamp_closed_frac', 'hydraulic_pressure_pa', 'sweeper_active', 'sweeper_bin_frac', 'beacon_active', 'barrier_deployed']),
  ProposalV1: new Set(['version', 'type', 'epoch', 'sequence', 'obs_cutoff_ns', 'intended_tick_ns', 'expiry_ns', 'speed_mps', 'steering_rad', 'lift_rate_mps', 'tilt_rate_rps', 'clamp_target', 'sweeper_target', 'beacon_target', 'barrier_target', 'candidate_id', 'reason_code']),
  ActuationV1: new Set(['version', 'type', 'issuer_role', 'epoch', 'sequence', 'issued_sim_ns', 'lease_end_ns', 'brake_demand', 'hold_state', 'speed_mps', 'steering_rad', 'lift_rate_mps', 'tilt_rate_rps', 'clamp_target', 'sweeper_target', 'beacon_target', 'barrier_target', 'reason_code']),
  DecisionV1: new Set(['version', 'type', 'epoch', 'sequence', 'obs_cutoff_ns', 'input_sequences', 'candidate_count', 'selected_candidate_id', 'guard_verdict', 'reason_code', 'planner_wall_ms', 'guard_wall_ms'])
});

const OBSERVER_ALLOWED_KEYS = Object.freeze({
  ViewSnapshotV1: new Set(['version', 'type', 'epoch', 'tick', 'sim_ns', 'last_event_seq', 'robots', 'cartons', 'actors', 'floor_hazards']),
  ViewEventV1: new Set(['version', 'type', 'epoch', 'event_seq', 'sim_ns', 'poses', 'decision_reason', 'floor_hazard_updates']),
  DisturbanceRequestV1: new Set(['version', 'type', 'epoch', 'nonce', 'expiry_ns', 'kind', 'target_handle', 'direction', 'force_n', 'duration_s', 'impulse_ns']),
  DisturbanceReceiptV1: new Set(['version', 'type', 'epoch', 'nonce', 'status', 'applied_tick', 'reason'])
});

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeInt(value) {
  return typeof value === 'number' && Number.isInteger(value) && Number.isFinite(value) && value >= 0;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value, maxLen = 240) {
  return typeof value === 'string' && value.length >= 1 && value.length <= maxLen;
}

export function findForbiddenTruthKeys(obj, prefix = '') {
  const hits = [];
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      hits.push(...findForbiddenTruthKeys(obj[i], `${prefix}[${i}]`));
    }
    return hits;
  }
  if (!isPlainObject(obj)) return hits;
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (FORBIDDEN_TRUTH_SET.has(key) || key.startsWith('hidden_') || key.startsWith('truth_')) {
      hits.push(path);
    }
    hits.push(...findForbiddenTruthKeys(value, path));
  }
  return hits;
}

function findKeysInSet(obj, keySet, prefix = '') {
  const hits = [];
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      hits.push(...findKeysInSet(obj[i], keySet, `${prefix}[${i}]`));
    }
    return hits;
  }
  if (!isPlainObject(obj)) return hits;
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (keySet.has(key)) hits.push(path);
    hits.push(...findKeysInSet(value, keySet, path));
  }
  return hits;
}

function findNonFiniteNumbers(obj, prefix = '') {
  const hits = [];
  if (typeof obj === 'number') {
    if (!Number.isFinite(obj)) hits.push(prefix || '<root>');
    return hits;
  }
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      hits.push(...findNonFiniteNumbers(obj[i], `${prefix}[${i}]`));
    }
    return hits;
  }
  if (!isPlainObject(obj)) return hits;
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    hits.push(...findNonFiniteNumbers(value, path));
  }
  return hits;
}

function checkUnknownKeys(obj, allowed, errors) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      errors.push(`Unexpected field: ${key}`);
    }
  }
}

function validateVec3(value, label, errors) {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(isFiniteNumber)) {
    errors.push(`${label} must be a 3-element array of finite numbers`);
  }
}

function validateControlRanges(msg, errors) {
  if (msg.speed_mps !== undefined && (!isFiniteNumber(msg.speed_mps) || msg.speed_mps < -1.5 || msg.speed_mps > 2.0)) {
    errors.push('speed_mps out of range [-1.5, 2.0]');
  }
  if (msg.steering_rad !== undefined && (!isFiniteNumber(msg.steering_rad) || msg.steering_rad < -1.2 || msg.steering_rad > 1.2)) {
    errors.push('steering_rad out of range [-1.2, 1.2]');
  }
  if (msg.lift_rate_mps !== undefined && (!isFiniteNumber(msg.lift_rate_mps) || msg.lift_rate_mps < -0.5 || msg.lift_rate_mps > 0.5)) {
    errors.push('lift_rate_mps out of range [-0.5, 0.5]');
  }
  if (msg.tilt_rate_rps !== undefined && (!isFiniteNumber(msg.tilt_rate_rps) || msg.tilt_rate_rps < -0.5 || msg.tilt_rate_rps > 0.5)) {
    errors.push('tilt_rate_rps out of range [-0.5, 0.5]');
  }
  if (msg.clamp_target !== undefined && !['hold', 'open', 'close'].includes(msg.clamp_target)) {
    errors.push('clamp_target must be hold, open, or close');
  }
  if (msg.sweeper_target !== undefined && !['off', 'on'].includes(msg.sweeper_target)) {
    errors.push('sweeper_target must be off or on');
  }
  if (msg.beacon_target !== undefined && !['off', 'amber', 'red'].includes(msg.beacon_target)) {
    errors.push('beacon_target must be off, amber, or red');
  }
  if (msg.barrier_target !== undefined && !['retract', 'deploy'].includes(msg.barrier_target)) {
    errors.push('barrier_target must be retract or deploy');
  }
}

export function validateDriverMessage(type, payload, options = {}) {
  const errors = [];
  if (!DRIVER_ALLOWED_KEYS[type]) {
    return { ok: false, errors: [`Unknown driver message type: ${type}`] };
  }
  if (!isPlainObject(payload)) {
    return { ok: false, errors: ['Payload must be a plain object'] };
  }

  const truthHits = findForbiddenTruthKeys(payload);
  if (truthHits.length > 0) {
    errors.push(`Forbidden truth field(s): ${truthHits.join(', ')}`);
  }
  const nonFiniteHits = findNonFiniteNumbers(payload);
  if (nonFiniteHits.length > 0) {
    errors.push(`Non-finite number(s): ${nonFiniteHits.join(', ')}`);
  }

  checkUnknownKeys(payload, DRIVER_ALLOWED_KEYS[type], errors);
  if (payload.version !== 'v1') errors.push('version must be "v1"');
  if (payload.type !== type) errors.push(`type must be "${type}"`);

  if (options.expected_epoch !== undefined && payload.epoch !== options.expected_epoch) {
    errors.push(`epoch mismatch: expected ${options.expected_epoch}, got ${payload.epoch}`);
  }
  if (options.min_sequence !== undefined && (!isNonNegativeInt(payload.sequence) || payload.sequence < options.min_sequence)) {
    errors.push(`sequence must be monotonic integer >= ${options.min_sequence}`);
  }

  switch (type) {
    case 'TaskV1':
      if (!isNonNegativeInt(payload.epoch)) errors.push('epoch must be a non-negative integer');
      if (!isNonNegativeInt(payload.sequence)) errors.push('sequence must be a non-negative integer');
      if (!isNonEmptyString(payload.task_token, 128)) errors.push('task_token required');
      if (!ROBOT_ROLES.has(payload.robot_role)) errors.push('invalid robot_role');
      if (!OPERATIONS.has(payload.operation)) errors.push('invalid operation');
      if (payload.finish_condition !== undefined && !FINISH_CONDITIONS.has(payload.finish_condition)) {
        errors.push('invalid finish_condition');
      }
      if (!isNonNegativeInt(payload.issued_sim_ns)) errors.push('issued_sim_ns must be a non-negative integer');
      break;

    case 'RigV1':
      if (!isNonEmptyString(payload.calibration_revision, 64)) errors.push('calibration_revision required');
      if (!ROBOT_ROLES.has(payload.robot_role)) errors.push('invalid robot_role');
      if (!isPlainObject(payload.vehicle_dims_m)) errors.push('vehicle_dims_m required');
      if (!isPlainObject(payload.sensors)) {
        errors.push('sensors required');
      } else {
        for (const req of ['cameras_surround', 'lidar_16', 'encoders', 'imu']) {
          if (!isPlainObject(payload.sensors[req])) errors.push(`sensors.${req} required`);
        }
      }
      if (!isPlainObject(payload.nominal_limits)) {
        errors.push('nominal_limits required');
      } else {
        for (const k of ['max_speed_mps', 'min_decel_mps2', 'delay_budget_s', 'margin_m']) {
          if (!isFiniteNumber(payload.nominal_limits[k]) || payload.nominal_limits[k] < 0) {
            errors.push(`nominal_limits.${k} must be a finite non-negative number`);
          }
        }
      }
      break;

    case 'SampleV1':
      if (!isNonNegativeInt(payload.epoch)) errors.push('epoch must be a non-negative integer');
      if (!STREAMS.has(payload.stream)) errors.push(`invalid stream: ${payload.stream}`);
      if (!isNonNegativeInt(payload.sequence)) errors.push('sequence must be a non-negative integer');
      if (!isNonNegativeInt(payload.capture_start_ns)) errors.push('capture_start_ns must be a non-negative integer');
      if (!isNonNegativeInt(payload.capture_end_ns)) errors.push('capture_end_ns must be a non-negative integer');
      if (!isNonNegativeInt(payload.availability_ns)) errors.push('availability_ns must be a non-negative integer');
      if (isNonNegativeInt(payload.capture_start_ns) && isNonNegativeInt(payload.capture_end_ns) && payload.capture_end_ns < payload.capture_start_ns) {
        errors.push('capture_end_ns must be >= capture_start_ns');
      }
      if (isNonNegativeInt(payload.capture_end_ns) && isNonNegativeInt(payload.availability_ns) && payload.availability_ns < payload.capture_end_ns) {
        errors.push('availability_ns must be >= capture_end_ns');
      }
      if (options.current_sim_ns !== undefined && payload.availability_ns > options.current_sim_ns) {
        errors.push('availability_ns cannot be in the future relative to current_sim_ns');
      }
      if (!isNonEmptyString(payload.frame_id, 64)) errors.push('frame_id required');
      if (!isNonEmptyString(payload.calibration_revision, 64)) errors.push('calibration_revision required');
      if (typeof payload.valid !== 'boolean') errors.push('valid must be boolean');
      if (!isPlainObject(payload.payload)) errors.push('payload must be an object');
      break;

    case 'FeedbackV1':
      if (!isNonNegativeInt(payload.epoch)) errors.push('epoch must be a non-negative integer');
      if (!isNonNegativeInt(payload.sequence)) errors.push('sequence must be a non-negative integer');
      if (!isNonNegativeInt(payload.sim_ns)) errors.push('sim_ns must be a non-negative integer');
      if (!isFiniteNumber(payload.wheel_speed_mps)) errors.push('wheel_speed_mps must be finite');
      if (!isFiniteNumber(payload.steering_rad)) errors.push('steering_rad must be finite');
      validateVec3(payload.imu_accel_mps2, 'imu_accel_mps2', errors);
      validateVec3(payload.imu_gyro_rps, 'imu_gyro_rps', errors);
      if (typeof payload.brake_active !== 'boolean') errors.push('brake_active must be boolean');
      if (typeof payload.last_accepted_cmd_seq !== 'number' || !Number.isInteger(payload.last_accepted_cmd_seq) || payload.last_accepted_cmd_seq < -1) {
        errors.push('last_accepted_cmd_seq must be an integer >= -1');
      }
      break;

    case 'ProposalV1':
      if (!isNonNegativeInt(payload.epoch)) errors.push('epoch must be a non-negative integer');
      if (!isNonNegativeInt(payload.sequence)) errors.push('sequence must be a non-negative integer');
      if (!isNonNegativeInt(payload.obs_cutoff_ns)) errors.push('obs_cutoff_ns must be a non-negative integer');
      if (!isNonNegativeInt(payload.intended_tick_ns)) errors.push('intended_tick_ns must be a non-negative integer');
      if (!isNonNegativeInt(payload.expiry_ns)) errors.push('expiry_ns must be a non-negative integer');
      if (payload.expiry_ns <= payload.intended_tick_ns) errors.push('expiry_ns must be > intended_tick_ns');
      if (!isNonEmptyString(payload.candidate_id, 64)) errors.push('candidate_id required');
      if (!isNonEmptyString(payload.reason_code, 64)) errors.push('reason_code required');
      validateControlRanges(payload, errors);
      break;

    case 'ActuationV1':
      if (payload.issuer_role !== 'guard') {
        errors.push(`unauthorized issuer_role "${payload.issuer_role}": only "guard" may issue ActuationV1`);
      }
      if (!isNonNegativeInt(payload.epoch)) errors.push('epoch must be a non-negative integer');
      if (!isNonNegativeInt(payload.sequence)) errors.push('sequence must be a non-negative integer');
      if (!isNonNegativeInt(payload.issued_sim_ns)) errors.push('issued_sim_ns must be a non-negative integer');
      if (!isNonNegativeInt(payload.lease_end_ns)) errors.push('lease_end_ns must be a non-negative integer');
      if (payload.lease_end_ns <= payload.issued_sim_ns) errors.push('lease_end_ns must be > issued_sim_ns');
      if (options.current_sim_ns !== undefined && payload.lease_end_ns <= options.current_sim_ns) {
        errors.push(`actuation lease expired (lease_end_ns=${payload.lease_end_ns} <= current_sim_ns=${options.current_sim_ns})`);
      }
      if (!isFiniteNumber(payload.brake_demand) || payload.brake_demand < 0 || payload.brake_demand > 1) {
        errors.push('brake_demand must be in [0, 1]');
      }
      if (!HOLD_STATES.has(payload.hold_state)) errors.push('invalid hold_state');
      if (!isNonEmptyString(payload.reason_code, 64)) errors.push('reason_code required');
      validateControlRanges(payload, errors);
      break;

    case 'DecisionV1':
      if (!isNonNegativeInt(payload.epoch)) errors.push('epoch must be a non-negative integer');
      if (!isNonNegativeInt(payload.sequence)) errors.push('sequence must be a non-negative integer');
      if (!isNonNegativeInt(payload.obs_cutoff_ns)) errors.push('obs_cutoff_ns must be a non-negative integer');
      if (!isPlainObject(payload.input_sequences)) errors.push('input_sequences must be an object');
      if (!isNonNegativeInt(payload.candidate_count)) errors.push('candidate_count must be a non-negative integer');
      if (!GUARD_VERDICTS.has(payload.guard_verdict)) errors.push('invalid guard_verdict');
      if (!isNonEmptyString(payload.reason_code, 64)) errors.push('reason_code required');
      if (!isFiniteNumber(payload.planner_wall_ms) || payload.planner_wall_ms < 0) errors.push('planner_wall_ms must be >= 0');
      if (!isFiniteNumber(payload.guard_wall_ms) || payload.guard_wall_ms < 0) errors.push('guard_wall_ms must be >= 0');
      break;
  }

  return { ok: errors.length === 0, errors };
}

function validateFloorHazardPatch(patch, label, errors) {
  if (!isPlainObject(patch)) {
    errors.push(`${label} must be an object`);
    return;
  }
  const allowed = new Set(['patch_id', 'kind', 'center_m', 'radius_m', 'density', 'traction_penalty', 'glare_factor', 'lidar_scatter']);
  checkUnknownKeys(patch, allowed, errors);
  if (!isNonEmptyString(patch.patch_id, 64)) errors.push(`${label}.patch_id required`);
  if (!HAZARD_KINDS.has(patch.kind)) errors.push(`${label}.kind invalid`);
  if (!Array.isArray(patch.center_m) || patch.center_m.length !== 2 || !patch.center_m.every(isFiniteNumber)) {
    errors.push(`${label}.center_m must be [x, y]`);
  }
  if (!isFiniteNumber(patch.radius_m) || patch.radius_m <= 0) errors.push(`${label}.radius_m must be > 0`);
  for (const field of ['density', 'traction_penalty', 'glare_factor', 'lidar_scatter']) {
    if (!isFiniteNumber(patch[field]) || patch[field] < 0 || patch[field] > 1) {
      errors.push(`${label}.${field} must be in [0, 1]`);
    }
  }
}

export function validateObserverMessage(type, payload) {
  const errors = [];
  if (!OBSERVER_ALLOWED_KEYS[type]) {
    return { ok: false, errors: [`Unknown observer message type: ${type}`] };
  }
  if (!isPlainObject(payload)) {
    return { ok: false, errors: ['Payload must be a plain object'] };
  }

  const truthHits = findForbiddenTruthKeys(payload);
  if (truthHits.length > 0) {
    errors.push(`Forbidden truth field(s): ${truthHits.join(', ')}`);
  }
  const rawHits = findKeysInSet(payload, FORBIDDEN_RAW_SENSOR_KEYS);
  if (rawHits.length > 0) {
    errors.push(`Forbidden raw sensor field(s) in observer message: ${rawHits.join(', ')}`);
  }
  const nonFiniteHits = findNonFiniteNumbers(payload);
  if (nonFiniteHits.length > 0) {
    errors.push(`Non-finite number(s): ${nonFiniteHits.join(', ')}`);
  }

  checkUnknownKeys(payload, OBSERVER_ALLOWED_KEYS[type], errors);
  if (payload.version !== 'v1') errors.push('version must be "v1"');
  if (payload.type !== type) errors.push(`type must be "${type}"`);

  switch (type) {
    case 'ViewSnapshotV1':
      if (!isNonNegativeInt(payload.epoch)) errors.push('epoch must be a non-negative integer');
      if (!isNonNegativeInt(payload.tick)) errors.push('tick must be a non-negative integer');
      if (!isNonNegativeInt(payload.sim_ns)) errors.push('sim_ns must be a non-negative integer');
      if (!isNonNegativeInt(payload.last_event_seq)) errors.push('last_event_seq must be a non-negative integer');
      if (!Array.isArray(payload.robots)) errors.push('robots must be an array');
      if (!Array.isArray(payload.cartons)) errors.push('cartons must be an array');
      if (!Array.isArray(payload.actors)) errors.push('actors must be an array');
      if (!Array.isArray(payload.floor_hazards)) {
        errors.push('floor_hazards must be an array');
      } else {
        payload.floor_hazards.forEach((p, i) => validateFloorHazardPatch(p, `floor_hazards[${i}]`, errors));
      }
      break;

    case 'ViewEventV1':
      if (!isNonNegativeInt(payload.epoch)) errors.push('epoch must be a non-negative integer');
      if (!isNonNegativeInt(payload.event_seq)) errors.push('event_seq must be a non-negative integer');
      if (!isNonNegativeInt(payload.sim_ns)) errors.push('sim_ns must be a non-negative integer');
      if (!Array.isArray(payload.poses)) errors.push('poses must be an array');
      if (payload.decision_reason !== undefined) {
        const dr = payload.decision_reason;
        if (!isPlainObject(dr)) {
          errors.push('decision_reason must be an object');
        } else {
          checkUnknownKeys(dr, new Set(['robot_id', 'decision_seq', 'reason_code', 'summary', 'guard_state']), errors);
          if (!isNonEmptyString(dr.robot_id, 64)) errors.push('decision_reason.robot_id required');
          if (!isNonNegativeInt(dr.decision_seq)) errors.push('decision_reason.decision_seq must be non-negative int');
          if (!isNonEmptyString(dr.reason_code, 64)) errors.push('decision_reason.reason_code required');
          if (!isNonEmptyString(dr.summary, 240)) errors.push('decision_reason.summary required');
          if (!HOLD_STATES.has(dr.guard_state)) errors.push('decision_reason.guard_state invalid');
        }
      }
      if (!Array.isArray(payload.floor_hazard_updates)) {
        errors.push('floor_hazard_updates must be an array');
      } else {
        payload.floor_hazard_updates.forEach((p, i) => validateFloorHazardPatch(p, `floor_hazard_updates[${i}]`, errors));
      }
      break;

    case 'DisturbanceRequestV1':
      if (!isNonNegativeInt(payload.epoch)) errors.push('epoch must be a non-negative integer');
      if (!isNonEmptyString(payload.nonce, 128) || payload.nonce.length < 8) errors.push('nonce must be 8-128 chars');
      if (!isNonNegativeInt(payload.expiry_ns)) errors.push('expiry_ns must be a non-negative integer');
      if (FORBIDDEN_DISTURBANCE_KINDS.has(payload.kind)) {
        errors.push(`forbidden disturbance kind "${payload.kind}": viewer cannot steer, teleport, rewind, or reset`);
      } else if (!DISTURBANCE_KINDS.has(payload.kind)) {
        errors.push(`invalid disturbance kind "${payload.kind}"`);
      }
      if (!isNonEmptyString(payload.target_handle, 64)) errors.push('target_handle required');
      validateVec3(payload.direction, 'direction', errors);
      if (payload.kind === 'carton_push') {
        if (!isFiniteNumber(payload.force_n) || payload.force_n < 0 || payload.force_n > 60) {
          errors.push('carton_push force_n must be in [0, 60]');
        }
        if (!isFiniteNumber(payload.duration_s) || payload.duration_s <= 0 || payload.duration_s > 0.25) {
          errors.push('carton_push duration_s must be in (0, 0.25]');
        }
        if (payload.impulse_ns !== undefined) errors.push('carton_push should not specify impulse_ns');
      } else if (payload.kind === 'ball_flick') {
        if (!isFiniteNumber(payload.impulse_ns) || payload.impulse_ns < 0 || payload.impulse_ns > 3.0) {
          errors.push('ball_flick impulse_ns must be in [0, 3.0]');
        }
        if (payload.force_n !== undefined || payload.duration_s !== undefined) {
          errors.push('ball_flick should not specify force_n or duration_s');
        }
      }
      break;

    case 'DisturbanceReceiptV1':
      if (!isNonNegativeInt(payload.epoch)) errors.push('epoch must be a non-negative integer');
      if (!isNonEmptyString(payload.nonce, 128) || payload.nonce.length < 8) errors.push('nonce must be 8-128 chars');
      if (!RECEIPT_STATUSES.has(payload.status)) errors.push('invalid status');
      if (typeof payload.applied_tick !== 'number' || !Number.isInteger(payload.applied_tick) || payload.applied_tick < -1) {
        errors.push('applied_tick must be an integer >= -1');
      }
      if (!isNonEmptyString(payload.reason, 240)) errors.push('reason required');
      break;
  }

  return { ok: errors.length === 0, errors };
}
