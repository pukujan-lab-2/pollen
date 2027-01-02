"""Simulated mast strain gauge and hydraulic transducer. No mass lookup."""


def instruments(data, dof, motor):
    # Net external force along the carriage slide, including support by both
    # forks or the clamp. A floor stop on the slide has the opposite sign.
    force = max(0, -float(data.qfrc_constraint[dof]))
    # Simulated piston area 10 cm². Includes carriage weight and damping.
    pressure = max(0, float(data.actuator_force[motor])) * 1000
    return round(force / 9.81, 1), round(pressure, -3), round(float(data.qvel[dof]), 4)
