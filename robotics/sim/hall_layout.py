"""Fixtures for the live hall, in metres, with Z up."""

# Rack centre, half-length and half-depth. The built-in four racks are first.
RACKS = [(x, y, 6.0, 0.9) for x in (16.0, 36.0) for y in (5.0, -5.0)]
RACKS += [(x, y, 6.0, 0.9) for x in (10.0, 28.0, 46.0) for y in (13.0, -13.0)]
# Each pair has a pickup deck and a high shelf. The garden shuttle turns between two facing bays.
DOCKS = [
    (5.0, 5.80, 0.66),
    (46.0, 5.80, 1.62),
    (19.0, 18.36, 0.105),
    (37.0, 18.36, 1.62),
    (37.0, -18.36, 0.075),
    (19.0, -18.36, 2.15),
    (54.6, -10.7, .48),
    (54.6, 10.7, .84),
]
BAYS = ("A12", "B04", "C08", "D06", "E02", "F10", "G01", "P01")
FACING = (1, 1, -1, -1)


def truck_prefix(index):
    return f"t{index + 1}_" if index else ""


def truck_start(index):
    from math import pi

    x, y, _ = DOCKS[2 * index]
    sign = FACING[index]
    return x, y - 3.12 * sign, sign * pi / 2


# Centre distance for a close encounter between a pedestrian and a truck.
ENCOUNTER_M = 2.75

WALKERS = [
    ("ped_1", "inspector", 7.0, 2.9),
    ("ped_runner", "runner", 24.0, -2.7),
    ("ped_child", "child", 16.0, 2.1),
    ("picker_1", "picker", 1.0, -2.6),
    ("picker_2", "picker", 38.0, -2.6),
    ("picker_3", "picker", 19.0, 8.1),
    ("runner_2", "runner", 44.0, 1.8),
    ("picker_4", "picker", 32.0, -8.7),
    ("picker_5", "picker", 50.0, 4.0),
    ("picker_6", "picker", 12.0, -3.3),
    ("runner_3", "runner", 29.0, 6.7),
    ("picker_7", "picker", 53.0, -12.0),
    ("runner_4", "runner", 24.0, 9.7),
    ("runner_5", "runner", 43.0, -8.1),
    ("runner_6", "runner", 14.0, -10.4),
    ("picker_8", "picker", 32.0, 16.5),
    ("picker_9", "picker", 23.0, -16.2),
    ("runner_7", "runner", 49.0, 10.0),
    ("picker_10", "picker", 3.0, -8.0),
    ("runner_8", "runner", 34.0, 2.3),
]
# Passive square floor markers at a regular pitch, read by the optical scanner.
TAGS = [
    (x, y)
    for y in range(-16, 17, 4)
    for x in range(0, 57, 4)
    if all(abs(x - rx) > w + 0.35 or abs(y - ry) > d + 0.35 for rx, ry, w, d in RACKS)
]
TAG_SET = set(TAGS)

# Staged floor orders move between the traffic lanes and the packing stations.
# The third value staggers collection of the first batch.
ORDERS = [
    (16.0, 0.18, 46),
    (27.0, 9.18, 50),
    (28.0, -9.24, 51),
    (39.0, 2.30, 1),
    (7.0, -8.70, 3),
    (50.0, 10.6, 6),
    (42.0, -15.9, 4),
    (11.0, 15.55, 9),
]
