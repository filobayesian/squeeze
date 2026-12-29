# What can we read from an SO-101?

The [motor-only demo](../benchmark/MOTOR.md) uses simulated motor signals. This folder contains a **read-only recording helper** for checking what an actual arm reports. We tested the helper with a fake bus. No hardware was connected or commanded.

[LeRobot’s SO follower](https://github.com/huggingface/lerobot/blob/main/src/lerobot/robots/so_follower/so_follower.py#L69-L74) describes six STS3215 motors. Its [default observation loop](https://github.com/huggingface/lerobot/blob/main/src/lerobot/robots/so_follower/so_follower.py#L151-L155) reads motor position. The [Feetech control table](https://github.com/huggingface/lerobot/blob/v0.4.4/src/lerobot/motors/feetech/tables.py#L74-L86) also lists the current register. We use [raw synchronous reads](https://github.com/huggingface/lerobot/blob/main/src/lerobot/motors/motors_bus.py#L1067-L1099).

| Read | Motors | What to keep |
| --- | --- | --- |
| `Goal_Position` | All six | Target counts as reported by the servo |
| `Present_Position` | All six | Measured counts |
| `Present_Current` | Elbow and gripper | Raw register values, with no assumed conversion |

The observer also needs its own force request. That comes from the control program. A servo register cannot recover it from an arbitrary teleoperation recording.

## Check the connection passively

Use the bus object already owned by your acquisition program. The helper does not open a port, enable torque, configure the motors or write targets. The three reads take time and may affect the timing of an existing control loop. Use an independent logging session before considering online inference. This example only collects data. It requires an existing initialized `bus` and Python 3.11.

```python
import json
from pathlib import Path
from hardware.telemetry import read_motors

samples = [read_motors(bus) for _ in range(500)]
with Path("so101-raw.jsonl").open("x") as log:
    for sample in samples:
        print(json.dumps(sample), file=log)
```

The samples preserve monotonic host timestamps before and after each of the three reads. The analyzer needs only Python’s standard library.

```sh
python hardware/telemetry.py so101-raw.jsonl
```

If your driver preserves **unsigned 16-bit words** and the firmware matches the [FEETECH STS memory table](https://github.com/ftservo/ftservo-wiki/blob/main/docs/en/reference/parameter/memory-sts.md#reg-69), you can also inspect the nominal phase-current magnitudes. Register 69 uses 6.5 mA per count, with direction in bit 15. Do not use this option on values that the driver has already converted. Check the [driver's encoding table](https://github.com/huggingface/lerobot/blob/v0.4.4/src/lerobot/motors/feetech/tables.py#L196-L212) for the installed version.

```sh
python hardware/telemetry.py so101-raw.jsonl --sts-words
```

The report shows polling rate, intervals over 10 ms, worst gap, read duration, raw current ranges and repeated readings. A 100 Hz polling loop can return the same old value many times. A motor holding steady can return the same value legitimately. Neither a polling rate nor the number of repeated values establishes a sensor update rate.

## What to verify before drawing conclusions

1. Record the motor versions, power supply, calibration and host timestamps. Check the actual firmware’s register units, sign conventions, lag and update cadence. Preserve raw readings.
2. Collect separate examples of unloaded motion and stable grasps. Measure how much the jaw actually responds to small target changes. Check for deadband, backlash, current saturation and drifting zero. Retrain the unloaded response and detector using the observed timing and units.
3. For validation only, label downward motion and contact loss independently, for example from synchronized video reviewed offline. Never supply those labels to the controller. Keep all samples from the same lift together and reserve entire objects for evaluation.
4. Count false warnings on stable grasps, misses, time from first measurable slip to warning and time from warning to loss. Include cases when a response could have made the damage worse. Compare on matched objects with the warning response disabled.

The demo's 10 mA bins are model inputs. The [register experiment](../benchmark/MOTOR.md#what-if-current-is-one-sample-late) first rounds simulated effort to 6.5 mA counts, then converts the magnitude to those inputs. The torque constant and position pulses remain uncalibrated. A raw hardware recording is **not compatible** with the demonstration’s replay format. The [timing experiments](../benchmark/MOTOR.md#what-a-real-so-101-would-need) show why this matters.
