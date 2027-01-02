"""Programmatic MuJoCo MJCF warehouse & robot builders.

Uses the Linde E16 P series 1251-01 published dimensions for the forklift chassis:
  length=2.963 m, width=1.086 m, wheelbase=1.459 m, lowered mast=2.141 m,
  fork length=0.900 m (tines 0.04 x 0.08 x 0.90 m), EPAL Euro pallet 1.2 x 0.8 x 0.144 m.
"""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass
from xml.etree import ElementTree as ET

from .hall_layout import (
    DOCKS,
    FACING,
    ORDERS,
    RACKS,
    WALKERS,
    truck_prefix,
    truck_start,
)

# Linde E16 P reference geometry (m)
FORKLIFT_LENGTH = 2.963
FORKLIFT_WIDTH = 1.086
FORKLIFT_WHEELBASE = 1.459
FORKLIFT_MAST_HEIGHT = 2.141
FORKLIFT_FORK_LENGTH = 0.900
FORKLIFT_MASS_KG = 3090.0
PALLET_WIDTH = 1.200
PALLET_DEPTH = 0.800
PALLET_HEIGHT = 0.144


@dataclass
class SceneConfig:
    mode: str = "aisle24"  # "aisle24" | "warehouse60"
    step_s: float = 0.005
    floor_friction: float = 0.70
    slick_patch_friction: float = 0.35
    include_slick_patch: bool = False
    include_pedestrian: bool = False
    pedestrian_profile: str = "adult"  # "adult" | "runner" | "child" | "prone"
    pedestrian_start: tuple[float, float] = (12.0, -2.5)
    include_unknown_low_box: bool = False
    unknown_box_pos: tuple[float, float] = (9.5, 0.0)
    include_ball: bool = True
    ball_start: tuple[float, float] = (14.5, 1.2)
    include_fragile_crate: bool = False
    fragile_crate_pos: tuple[float, float] = (12.0, 0.25)
    include_pickup_blockage: bool = False
    include_cleanup_robot: bool = False
    include_flagger_robot: bool = False
    include_extra_traffic: bool = False
    repeat_deliveries: bool = False
    fleet_size: int = 1
    forklift_start: tuple[float, float, float] = (2.0, 0.0, 0.0)
    cleanup_start: tuple[float, float, float] = (17.5, -1.3, 3.14159)
    flagger_start: tuple[float, float, float] = (10.8, 1.4, -1.5708)
    load_offset_y: float = 0.0
    load_mass_kg: float = 200.0
    rack_shake: bool = False
    light_level: float = 1.0  # 0.05 (dark) .. 1.0 (bright)


def _forklift_body_xml(x: float, y: float, yaw: float, live: bool = False) -> str:
    # Wheels run on the floor. The sprung chassis can settle, roll and pitch
    # under steering, acceleration and mast loads.
    suspension = (
        """
      <joint name="fork_heave" type="slide" axis="0 0 1" stiffness="1850000" springref="0.0182" damping="112000" range="-.045 .045"/>
      <joint name="fork_pitch" type="hinge" axis="0 1 0" stiffness="440000" damping="32000" range="-.045 .045"/>
      <joint name="fork_roll" type="hinge" axis="1 0 0" stiffness="360000" damping="28000" range="-.045 .045"/>
    """
        if live
        else ""
    )
    # The velocity servos model rolling traction. Avoid Coulomb drag from
    # the simplified non-spinning wheel collision cylinders.
    wheel_contact = 'contype="0" conaffinity="0"' if live else ""
    # Chassis origin at ground-projected midpoint between axles.
    # Rear wheels at x = -wheelbase/2, front drive wheels at x = +wheelbase/2.
    half_wb = FORKLIFT_WHEELBASE / 2.0
    # Give the sprung mast 8 cm of ground clearance without moving its top.
    # Previously it scraped the floor under load and jammed low-speed docking.
    mast_half = (FORKLIFT_MAST_HEIGHT - (.08 if live else 0)) / 2
    mast_center = FORKLIFT_MAST_HEIGHT - mast_half - .30
    body_half_l = (FORKLIFT_LENGTH - FORKLIFT_FORK_LENGTH) / 2.0
    body_half_w = FORKLIFT_WIDTH / 2.0
    return f"""
    <body name="forklift" pos="{x:.4f} {y:.4f} 0.30" euler="0 0 {0 if live else yaw:.4f}">
      <joint name="fork_x" type="slide" axis="1 0 0" damping="120"/>
      <joint name="fork_y" type="slide" axis="0 1 0" damping="120"/>
      <joint name="fork_yaw" type="hinge" axis="0 0 1" damping="40"/>
      {suspension}
      <geom name="fork_chassis" type="box" pos="-0.15 0 0.45" size="{body_half_l:.4f} {body_half_w:.4f} 0.45"
            mass="{FORKLIFT_MASS_KG:.1f}" rgba="0.95 0.72 0.12 1" contype="1" conaffinity="1"/>
      <geom name="fork_mast_left" type="box" pos="0.92 0.36 {mast_center:.4f}" size="0.06 0.05 {mast_half:.4f}"
            mass="45" rgba="0.20 0.22 0.26 1"/>
      <geom name="fork_mast_right" type="box" pos="0.92 -0.36 {mast_center:.4f}" size="0.06 0.05 {mast_half:.4f}"
            mass="45" rgba="0.20 0.22 0.26 1"/>
      <geom name="fork_overhead_guard" type="box" pos="-0.15 0 1.84" size="0.65 0.48 0.04"
            mass="35" rgba="0.18 0.20 0.24 1"/>
      <geom name="wheel_fl" type="cylinder" pos="{half_wb:.4f} 0.46 -0.05" size="0.25 0.09" euler="1.5708 0 0"
            mass="25" rgba="0.12 0.12 0.12 1" friction="0.70 0.005 0.0001" {wheel_contact}/>
      <geom name="wheel_fr" type="cylinder" pos="{half_wb:.4f} -0.46 -0.05" size="0.25 0.09" euler="1.5708 0 0"
            mass="25" rgba="0.12 0.12 0.12 1" friction="0.70 0.005 0.0001" {wheel_contact}/>
      <geom name="wheel_rl" type="cylinder" pos="{-half_wb:.4f} 0.42 -0.08" size="0.22 0.08" euler="1.5708 0 0"
            mass="20" rgba="0.12 0.12 0.12 1" friction="0.70 0.005 0.0001" {wheel_contact}/>
      <geom name="wheel_rr" type="cylinder" pos="{-half_wb:.4f} -0.42 -0.08" size="0.22 0.08" euler="1.5708 0 0"
            mass="20" rgba="0.12 0.12 0.12 1" friction="0.70 0.005 0.0001" {wheel_contact}/>
      <body name="fork_carriage" pos="1.03 0 -0.18">
        <joint name="mast_lift" type="slide" axis="0 0 1" range="0.0 3.05" damping="{5900 if live else 80}"/>
        <geom name="carriage_plate" type="box" pos="-0.04 0 0.18" size="0.03 0.42 0.18" mass="30" rgba="0.25 0.27 0.30 1"/>
        <geom name="fork_tine_l" type="box" pos="{FORKLIFT_FORK_LENGTH / 2.0:.4f} 0.22 0.0"
              size="{FORKLIFT_FORK_LENGTH / 2.0:.4f} 0.04 0.02" mass="22" rgba="0.32 0.34 0.38 1"/>
        <geom name="fork_tine_r" type="box" pos="{FORKLIFT_FORK_LENGTH / 2.0:.4f} -0.22 0.0"
              size="{FORKLIFT_FORK_LENGTH / 2.0:.4f} 0.04 0.02" mass="22" rgba="0.32 0.34 0.38 1"/>
        <site name="fork_tip" pos="{FORKLIFT_FORK_LENGTH:.4f} 0 0.02" size="0.02"/>
      </body>
      <!-- 4 surround cameras at 1.9 m height, 12 deg downward pitch -->
      <camera name="cam_front" pos="0.55 0 1.60" xyaxes="0 -1 0 0.2079 0 0.9781" fovy="85"/>
      <camera name="cam_left" pos="0.0 0.50 1.60" xyaxes="1 0 0 0 -0.2079 0.9781" fovy="85"/>
      <camera name="cam_rear" pos="-0.85 0 1.60" xyaxes="0 1 0 -0.2079 0 0.9781" fovy="85"/>
      <camera name="cam_right" pos="0.0 -0.50 1.60" xyaxes="-1 0 0 0 0.2079 0.9781" fovy="85"/>
      <site name="bumper_site" pos="1 0 -0.165" size=".014"/>
      <site name="lidar_site" pos="0.20 0 0.60" size="0.02"/>
      <site name="imu_site" pos="0 0 0.45" size="0.02"/>
    </body>
    """


def _cleanup_body_xml(x: float, y: float, yaw: float) -> str:
    return f"""
    <body name="cleanup_robot" pos="{x:.4f} {y:.4f} 0.20" euler="0 0 {yaw:.4f}">
      <joint name="clean_x" type="slide" axis="1 0 0" damping="35"/>
      <joint name="clean_y" type="slide" axis="0 1 0" damping="35"/>
      <joint name="clean_yaw" type="hinge" axis="0 0 1" damping="12"/>
      <geom name="clean_body" type="cylinder" pos="0 0 0.10" size="0.45 0.20" mass="140" rgba="0.18 0.68 0.85 1"/>
      <geom name="clean_brush" type="box" pos="0.42 0 -0.13" size="0.12 0.55 0.05" mass="12" rgba="0.12 0.25 0.35 1"/>
      <site name="clean_sweep_site" pos="0.42 0 -0.15" size="0.03"/>
      <camera name="clean_cam_front" pos="0.35 0 0.45" xyaxes="0 -1 0 0.26 0 0.965" fovy="90"/>
    </body>
    """


def _flagger_body_xml(x: float, y: float, yaw: float) -> str:
    return f"""
    <body name="flagger_robot" pos="{x:.4f} {y:.4f} 0.22" euler="0 0 {yaw:.4f}">
      <joint name="flag_x" type="slide" axis="1 0 0" damping="30"/>
      <joint name="flag_y" type="slide" axis="0 1 0" damping="30"/>
      <joint name="flag_yaw" type="hinge" axis="0 0 1" damping="10"/>
      <geom name="flag_body" type="box" pos="0 0 0.18" size="0.35 0.35 0.28" mass="95" rgba="0.95 0.38 0.10 1"/>
      <geom name="flag_beacon" type="sphere" pos="0 0 0.95" size="0.16" mass="2" rgba="1.0 0.62 0.0 1"/>
      <body name="flag_barrier" pos="0.0 0.0 0.50">
        <joint name="barrier_deploy" type="slide" axis="0 1 0" range="0.0 0.95" damping="8"/>
        <geom name="barrier_arm" type="box" pos="0 0.35 0" size="0.05 0.55 0.08" mass="6" rgba="0.98 0.32 0.08 1"/>
      </body>
      <camera name="flag_cam_front" pos="0.30 0 0.65" xyaxes="0 -1 0 0.20 0 0.98" fovy="95"/>
    </body>
    """


def _pedestrian_xml(name: str, x: float, y: float, profile: str, live: bool = False) -> str:
    if profile == "child":
        radius, half_h, z = 0.18, 0.42, 0.60
        rgba = "0.22 0.85 0.45 1"
    elif profile == "prone":
        radius, half_h, z = 0.16, 0.55, 0.16
        rgba = "0.75 0.35 0.90 1"
    elif profile == "runner":
        radius, half_h, z = 0.24, 0.62, 0.86
        rgba = "0.95 0.22 0.28 1"
    else:
        radius, half_h, z = 0.24, 0.62, 0.86
        rgba = "0.25 0.55 0.95 1"
    if live:
        # Legs stay grounded while the upper collision volume follows each
        # stride or crouch. Both parts register on the range sensors.
        return f"""
        <body name="{name}" pos="{x} {y} {z}">
          <joint name="{name}_x" type="slide" axis="1 0 0" damping="18"/>
          <joint name="{name}_y" type="slide" axis="0 1 0" damping="18"/>
          <geom name="{name}_geom" type="capsule" pos="0 0 {-z / 2}" size="{radius} {z / 2 - radius}" mass="28" rgba="{rgba}"/>
          <body name="{name}_torso" pos="0 0 {z * 0.46}" gravcomp="1">
            <joint name="{name}_rise" type="slide" axis="0 0 1" range="-.43 .08" damping="700"/>
            <geom type="capsule" size="{radius} {z * 0.67 - radius}" mass="37" rgba="{rgba}"/>
          </body>
        </body>
        """
    euler = "0 1.5708 0" if profile == "prone" else "0 0 0"
    return f"""
    <body name="{name}" pos="{x:.4f} {y:.4f} {z:.4f}">
      <joint name="{name}_x" type="slide" axis="1 0 0" damping="18"/>
      <joint name="{name}_y" type="slide" axis="0 1 0" damping="18"/>
      <geom name="{name}_geom" type="capsule" euler="{euler}" size="{radius:.3f} {half_h:.3f}" mass="65" rgba="{rgba}"/>
    </body>
    """


def build_aisle24_xml(cfg: SceneConfig | None = None) -> str:
    cfg = cfg or SceneConfig()
    fx, fy, fyaw = cfg.forklift_start
    l_rgb = max(0.04, min(1.0, cfg.light_level))
    extra = []
    if cfg.include_pedestrian:
        extra.append(
            _pedestrian_xml("ped_1", cfg.pedestrian_start[0], cfg.pedestrian_start[1], cfg.pedestrian_profile)
        )
    if cfg.include_unknown_low_box:
        ux, uy = cfg.unknown_box_pos
        extra.append(
            f"""
            <body name="unknown_low_obj" pos="{ux:.3f} {uy:.3f} 0.08">
              <freejoint name="unknown_low_free"/>
              <geom name="unknown_low_geom" type="box" size="0.28 0.22 0.08" mass="18" rgba="0.48 0.50 0.54 1"/>
            </body>
            """
        )
    if cfg.include_ball:
        bx, by = cfg.ball_start
        extra.append(
            f"""
            <body name="ball" pos="{bx:.3f} {by:.3f} 0.14">
              <freejoint name="ball_free"/>
              <geom name="ball_geom" type="sphere" size="0.14" mass="0.45" rgba="0.98 0.20 0.52 1" friction="0.4 0.02 0.005"/>
            </body>
            """
        )
    if cfg.include_fragile_crate:
        cx, cy = cfg.fragile_crate_pos
        extra.append(
            f"""
            <body name="fragile_crate" pos="{cx:.3f} {cy:.3f} 0.35">
              <freejoint name="fragile_free"/>
              <geom name="fragile_geom" type="box" size="0.32 0.32 0.35" mass="24" rgba="0.82 0.94 0.99 0.9"/>
            </body>
            """
        )
    if cfg.include_slick_patch:
        extra.append(
            f"""
            <geom name="slick_patch" type="box" pos="11.0 0.0 0.002" size="2.2 2.0 0.002"
                  rgba="0.38 0.42 0.48 0.65" contype="0" conaffinity="0"
                  friction="{cfg.slick_patch_friction:.3f} 0.005 0.0001"/>
            """
        )
    if cfg.include_pickup_blockage:
        extra.append(
            """
            <geom name="pickup_blocker" type="box" pos="4.4 0.0 0.55" size="0.40 1.40 0.55"
                  rgba="0.72 0.34 0.16 1"/>
            """
        )
    if cfg.include_cleanup_robot:
        extra.append(_cleanup_body_xml(*cfg.cleanup_start))
    if cfg.include_flagger_robot:
        extra.append(_flagger_body_xml(*cfg.flagger_start))

    rack_joint = (
        '<joint name="rack_shake_j" type="slide" axis="0 1 0" range="-0.15 0.15" damping="40"/>'
        if cfg.rack_shake
        else ""
    )

    return f"""
<mujoco model="pollen_aisle24">
  <option timestep="{cfg.step_s:.5f}" gravity="0 0 -9.81" integrator="implicitfast"/>
  <visual>
    <global offwidth="160" offheight="120"/>
    <headlight diffuse="{0.45 * l_rgb:.3f} {0.45 * l_rgb:.3f} {0.45 * l_rgb:.3f}"
               ambient="{0.28 * l_rgb:.3f} {0.28 * l_rgb:.3f} {0.30 * l_rgb:.3f}"
               specular="0.1 0.1 0.1"/>
  </visual>
  <worldbody>
    <light name="sun1" pos="6 0 6.5" diffuse="{0.9 * l_rgb:.3f} {0.9 * l_rgb:.3f} {0.86 * l_rgb:.3f}" directional="false"/>
    <light name="sun2" pos="18 0 6.5" diffuse="{0.9 * l_rgb:.3f} {0.9 * l_rgb:.3f} {0.86 * l_rgb:.3f}" directional="false"/>
    <geom name="floor" type="plane" size="40 25 0.1" rgba="0.52 0.54 0.56 1"
          friction="{cfg.floor_friction:.3f} 0.005 0.0001"/>

    <!-- Side walls for 24m x 4.2m aisle (widened to staging pads at both ends) -->
    <geom name="wall_north" type="box" pos="12 2.45 1.8" size="14 0.25 1.8" rgba="0.72 0.74 0.77 1"/>
    <geom name="wall_south_w" type="box" pos="4.5 -2.45 1.8" size="6.0 0.25 1.8" rgba="0.72 0.74 0.77 1"/>
    <geom name="wall_south_e" type="box" pos="19.5 -2.45 1.8" size="6.0 0.25 1.8" rgba="0.72 0.74 0.77 1"/>
    <geom name="wall_west" type="box" pos="-2.0 0 1.8" size="0.25 2.7 1.8" rgba="0.68 0.70 0.74 1"/>
    <geom name="wall_east" type="box" pos="26.0 0 1.8" size="0.25 2.7 1.8" rgba="0.68 0.70 0.74 1"/>

    <!-- Blind-crossing screen at x=10.8m south side -->
    <body name="blind_screen" pos="10.8 -1.9 1.1">
      {rack_joint}
      <geom name="screen_panel" type="box" size="0.18 0.65 1.1" rgba="0.28 0.42 0.64 1"/>
    </body>

    <!-- Pickup rack (A12) and receiving bay (B04) markers -->
    <geom name="pickup_pad" type="box" pos="4.8 0 0.004" size="0.7 0.9 0.004" rgba="0.15 0.70 0.35 1" contype="0" conaffinity="0"/>
    <geom name="drop_pad" type="box" pos="20.0 0 0.004" size="0.9 0.9 0.004" rgba="0.16 0.48 0.90 1" contype="0" conaffinity="0"/>
    <geom name="park_pad" type="box" pos="17.2 0 0.004" size="0.9 0.9 0.004" rgba="0.92 0.80 0.16 1" contype="0" conaffinity="0"/>

    <!-- Free rigid pallet / carton (EPAL 1.2 x 0.8 x 0.144m + 200kg load) -->
    <body name="cargo_pallet" pos="4.8 {cfg.load_offset_y:.3f} {PALLET_HEIGHT / 2.0:.4f}">
      <freejoint name="cargo_free"/>
      <geom name="pallet_base" type="box" size="{PALLET_DEPTH / 2.0:.4f} {PALLET_WIDTH / 2.0:.4f} {PALLET_HEIGHT / 2.0:.4f}"
            mass="25" rgba="0.74 0.56 0.32 1" friction="0.65 0.005 0.0001"/>
      <geom name="cargo_box" type="box" pos="0 0 {PALLET_HEIGHT / 2.0 + 0.35:.4f}" size="0.38 0.50 0.35"
            mass="{cfg.load_mass_kg:.1f}" rgba="0.86 0.44 0.14 1" friction="0.65 0.005 0.0001"/>
    </body>

    {_forklift_body_xml(fx, fy, fyaw)}
    {"".join(extra)}
  </worldbody>
  <actuator>
    <velocity name="act_fork_vx" joint="fork_x" kv="9500" forcerange="-14000 14000"/>
    <velocity name="act_fork_vy" joint="fork_y" kv="9500" forcerange="-14000 14000"/>
    <velocity name="act_fork_vyaw" joint="fork_yaw" kv="3000" forcerange="-6000 6000"/>
    <position name="act_mast_lift" joint="mast_lift" kp="6000" forcerange="-5000 5000"/>
  </actuator>
</mujoco>
"""


def build_warehouse60_xml(cfg: SceneConfig | None = None) -> str:
    """Expanded 60m x 40m multi-aisle hall with blind intersections, traffic, and 3 robot roles."""
    cfg = cfg or SceneConfig(mode="warehouse60")
    fx, fy, fyaw = cfg.forklift_start
    l_rgb = max(0.04, min(1.0, cfg.light_level))
    extra = []
    live = cfg.repeat_deliveries
    if live:
        for name, role, x, y in WALKERS:
            extra.append(_pedestrian_xml(name, x, y, role, live=True))
        for i, (x, y, w, d) in enumerate(RACKS):
            extra.append(
                f'<body name="rack_{i}" mocap="true" pos="{x} {y} 1.6">'
                f'<geom type="box" size="{w} {d} 1.6" rgba="0.28 0.42 0.64 1"/></body>'
            )
        for i, (x, y, h) in enumerate(DOCKS[: 2 * cfg.fleet_size]):
            extra.append(
                f'<geom name="deck_{i}" type="box" pos="{x} {y} {h - 0.055}" size="1.25 .57 .055" group="4"/>'
            )
            for side in (-1, 1):
                extra.append(
                    f'<geom name="post_{i}_{side}" type="box" pos="{x + side * 1.25} {y + (.35 if y > 0 else -.35)} 1.6" size=".08 .08 1.6"/>'
                )
        for i, (x, y, _) in enumerate(ORDERS):
            extra.append(
                f'<body name="parcel_{i}" pos="{x} {y} .223">'
                f'<freejoint name="parcel_{i}_free"/>'
                '<geom type="box" size=".25 .23 .22" mass="4.2" friction=".92 .01 .002"/></body>'
            )
        # The falling carton is released just beyond a shelf edge and
        # stays in the collision world until impact.
        extra.append(
            '<body name="tumbling" pos="62 0 .35"><freejoint name="tumble_joint"/>'
            '<geom name="falling" type="box" size=".39 .36 .34" mass="8" group="5"/></body>'
        )
    elif cfg.include_pedestrian:
        extra.append(
            _pedestrian_xml("ped_1", cfg.pedestrian_start[0], cfg.pedestrian_start[1], cfg.pedestrian_profile)
        )
    if cfg.include_extra_traffic:
        if not live:
            extra.append(_pedestrian_xml("ped_child", 18.0, 2.2, "child"))
            extra.append(_pedestrian_xml("ped_runner", 26.0, -3.5, "runner"))
            extra.append(_pedestrian_xml("ped_prone", 33.0, 1.4, "prone"))
        cart_turn = '<joint name="cart_yaw" type="hinge" axis="0 0 1" damping="12"/>' if live else ""
        extra.append(
            f"""
            <body name="other_cart" pos="25.0 5.5 0.35">
              <joint name="cart_x" type="slide" axis="1 0 0" damping="20"/>
              <joint name="cart_y" type="slide" axis="0 1 0" damping="20"/>
              {cart_turn}
              <geom name="cart_geom" type="box" size="0.65 0.42 0.35" mass="85" rgba="0.46 0.48 0.52 1"/>
            </body>
            """
        )
    if cfg.include_fragile_crate:
        cx, cy = cfg.fragile_crate_pos
        extra.append(
            f"""
            <body name="fragile_crate" pos="{cx:.3f} {cy:.3f} 0.35">
              <freejoint name="fragile_free"/>
              <geom name="fragile_geom" type="box" size="0.35 0.35 0.35" mass="24" rgba="0.80 0.94 1.0 0.9"/>
            </body>
            """
        )
    if cfg.include_ball:
        bx, by = cfg.ball_start
        extra.append(
            f"""
            <body name="ball" pos="{bx:.3f} {by:.3f} 0.14">
              <freejoint name="ball_free"/>
              <geom name="ball_geom" type="sphere" size="0.14" mass="0.45" rgba="0.98 0.20 0.52 1"
                    condim="6" friction="0.65 0.02 0.012"/>
            </body>
            """
        )
    if cfg.include_cleanup_robot:
        extra.append(_cleanup_body_xml(*cfg.cleanup_start))
    if cfg.include_flagger_robot:
        extra.append(_flagger_body_xml(*cfg.flagger_start))

    rack_joint = (
        '<joint name="rack_shake_j" type="slide" axis="0 1 0" range="-0.15 0.15" damping="40"/>'
        if cfg.rack_shake
        else ""
    )

    baseline_racks = (
        ""
        if live
        else f"""
    <geom name="rack_row_1" pos="16 5.0 1.6" type="box" size="6.0 0.9 1.6" rgba="0.28 0.42 0.64 1"/>
    <body name="rack_row_2" pos="16 -5.0 1.6">
      {rack_joint}
      <geom name="rack_2_geom" type="box" size="6.0 0.9 1.6" rgba="0.28 0.42 0.64 1"/>
    </body>
    <geom name="rack_row_3" type="box" pos="36 5.0 1.6" size="6.0 0.9 1.6" rgba="0.28 0.42 0.64 1"/>
    <geom name="rack_row_4" type="box" pos="36 -5.0 1.6" size="6.0 0.9 1.6" rgba="0.28 0.42 0.64 1"/>
    """
    )
    # In a continuous shift the tines must be able to withdraw after release.
    # Two runners support the deck above the lowered forks at both bays.
    deck_height = PALLET_HEIGHT / 2
    runners = ""
    if cfg.repeat_deliveries:
        deck_height += 0.16
        runners = "".join(
            f'<geom name="pallet_runner_{i}" type="box" pos="0 {y} -0.152" '
            'size="0.4 0.055 0.08" mass="2.5" rgba="0.74 0.56 0.32 1"/>'
            for i, y in enumerate((-0.525, 0.525))
        )

    clamp = (
        (
            '<equality><weld name="clamp" body1="fork_carriage" body2="cargo_pallet" '
            'relpose=".50 0 .094 1 0 0 0" active="false" solref=".007 1"/></equality>'
        )
        if live
        else ""
    )
    orientation = 'quat=".70710678 0 0 .70710678"' if live else ""
    xml = f"""
<mujoco model="pollen_warehouse60">
  {'<compiler angle="radian"/>' if live else ""}
  <option timestep="{cfg.step_s:.5f}" gravity="0 0 -9.81" integrator="implicitfast"/>
  <visual>
    <global offwidth="160" offheight="120"/>
    <headlight diffuse="{0.45 * l_rgb:.3f} {0.45 * l_rgb:.3f} {0.45 * l_rgb:.3f}"
               ambient="{0.25 * l_rgb:.3f} {0.25 * l_rgb:.3f} {0.27 * l_rgb:.3f}"/>
  </visual>
  <worldbody>
    <light name="hl1" pos="15 0 8" diffuse="{0.85 * l_rgb:.3f} {0.85 * l_rgb:.3f} {0.82 * l_rgb:.3f}" directional="false"/>
    <light name="hl2" pos="40 0 8" diffuse="{0.85 * l_rgb:.3f} {0.85 * l_rgb:.3f} {0.82 * l_rgb:.3f}" directional="false"/>
    <geom name="floor" type="plane" size="65 30 0.1" rgba="0.50 0.52 0.55 1"
          friction="{cfg.floor_friction:.3f} 0.005 0.0001"/>

    <!-- Perimeter walls (60m x 40m hall) -->
    <geom name="wall_w" type="box" pos="-2 0 2.5" size="0.3 20 2.5" rgba="0.65 0.67 0.70 1"/>
    <geom name="wall_e" type="box" pos="58 0 2.5" size="0.3 20 2.5" rgba="0.65 0.67 0.70 1"/>
    <geom name="wall_n" type="box" pos="28 20 2.5" size="30 0.3 2.5" rgba="0.65 0.67 0.70 1"/>
    <geom name="wall_s" type="box" pos="28 -20 2.5" size="30 0.3 2.5" rgba="0.65 0.67 0.70 1"/>

    <!-- Parallel rack rows creating intersecting blind aisles -->
    {baseline_racks}

    <geom name="pickup_pad" type="box" pos="5.0 0 0.004" size="0.9 0.9 0.004" rgba="0.15 0.70 0.35 1" contype="0" conaffinity="0"/>
    <geom name="drop_pad" type="box" pos="46.0 0 0.004" size="1.1 1.1 0.004" rgba="0.16 0.48 0.90 1" contype="0" conaffinity="0"/>
    <geom name="park_pad" type="box" pos="42.5 0 0.004" size="1.1 1.1 0.004" rgba="0.92 0.80 0.16 1" contype="0" conaffinity="0"/>

    <body name="cargo_pallet" pos="5.0 {DOCKS[0][1] if live else 0} {deck_height + (DOCKS[0][2] if live else 0):.4f}" {orientation}>
      <freejoint name="cargo_free"/>
      {runners}
      <geom name="pallet_base" type="box" size="{PALLET_DEPTH / 2.0:.4f} {PALLET_WIDTH / 2.0:.4f} {PALLET_HEIGHT / 2.0:.4f}"
            mass="{20 if cfg.repeat_deliveries else 25}" rgba="0.74 0.56 0.32 1"/>
      <geom name="cargo_box" type="box" pos="0 0 {PALLET_HEIGHT / 2.0 + 0.35:.4f}" size="0.38 0.50 0.35"
            mass="{cfg.load_mass_kg:.1f}" rgba="0.86 0.44 0.14 1"/>
    </body>

    {_forklift_body_xml(fx, fy, fyaw, live)}
    {"".join(extra)}
  </worldbody>
  {clamp}
  <actuator>
    <velocity name="act_fork_vx" joint="fork_x" kv="{38500 if live else 9500}" forcerange="-14000 14000"/>
    <velocity name="act_fork_vy" joint="fork_y" kv="{38500 if live else 9500}" forcerange="-14000 14000"/>
    <velocity name="act_fork_vyaw" joint="fork_yaw" kv="{22000 if live else 3000}" forcerange="-6000 6000"/>
    <position name="act_mast_lift" joint="mast_lift" kp="{145000 if live else 6000}" forcerange="-10000 10000"/>
  </actuator>
</mujoco>
"""

    if not live or cfg.fleet_size == 1:
        return xml
    return _expand_fleet(xml, cfg.fleet_size)


def _expand_fleet(xml: str, size: int) -> str:
    """Instantiate the same physical rig with independent joints, motors and welds."""
    if not 1 <= size <= len(FACING):
        raise ValueError("Each forklift needs a pair of transfer decks")
    doc = ET.fromstring(xml)
    world, actuators, equality = doc.find("worldbody"), doc.find("actuator"), doc.find("equality")
    truck = world.find("body[@name='forklift']")
    pallet = world.find("body[@name='cargo_pallet']")
    motors = list(actuators)
    weld = equality.find("weld")
    for i in range(1, size):
        prefix = truck_prefix(i)

        def clone(parent, original, prefix=prefix):
            element = deepcopy(original)
            for node in element.iter():
                for key in ("name", "joint", "body1", "body2"):
                    if key in node.attrib:
                        node.set(key, prefix + node.get(key))
            parent.append(element)
            return element

        x, y, _ = truck_start(i)
        clone(world, truck).set("pos", f"{x} {y} 0.30")
        cargo = clone(world, pallet)
        # The same footprint carries different carton heights. Compute body
        # inertia and collision extents from the actual hull at compile time.
        half = (.35,.26,.42,.30)[i]
        box = cargo.find(f"geom[@name='{prefix}cargo_box']")
        box.set("size", f".38 .50 {half}")
        box.set("pos", f"0 0 {PALLET_HEIGHT / 2 + half}")
        x, y, height = DOCKS[2 * i]
        cargo.set("pos", f"{x} {y} {height + 0.232}")
        cargo.set("quat", f".70710678 0 0 {0.70710678 * FACING[i]}")
        clone(equality, weld)
        for motor in motors:
            clone(actuators, motor)
    return ET.tostring(doc, encoding="unicode")
