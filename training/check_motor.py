"""Cross-check deployed motor features and scores against the training pipeline.

Consumes only a motor log and the policy weights. No physical replay required.
"""

import argparse
import json
import subprocess
from pathlib import Path

import numpy as np
import torch
from fit_motor import ROOT, residual, restore, samples, unpack


def dense(model, x):
    a = np.clip((x - model["xm"]) / model["xs"], -5, 5)
    for i, layer in enumerate(model["layers"]):
        a = a @ np.array(layer["w"]).T + layer["b"]
        if i + 1 < len(model["layers"]):
            a = np.tanh(a)
    return a * model["ys"] + model["ym"]


def check(log, weights):
    record = json.loads(log.read_text())
    rows = record["readings"]
    if len(rows) < 60:
        raise ValueError("The controller needs at least 60 packets.")
    model = unpack(weights)
    x, u, current, requests = [
        np.array([r[field] for r in rows]) for field in ("position", "target", "current", "request")
    ]
    lag = 0
    if record.get("alignCurrent"):
        error = abs(x[:50, 5] - u[:50, 5])
        measured = current[4:50, 1]

        def correlation(offset):
            candidate = error[4 - offset : 50 - offset]
            if np.ptp(measured) == 0 or np.ptp(candidate) == 0:
                return 0.0
            return float(np.corrcoef(candidate, measured)[0, 1])

        scores = [correlation(offset) for offset in range(5)]
        best, second = sorted(scores, reverse=True)[:2]
        if best >= 0.7 and best - second >= 0.15:
            lag = scores.index(best)
        if lag:
            x, u, current, requests = x[:-lag], u[:-lag], current[lag:], requests[:-lag]
        if len(x) < 60:
            raise ValueError("The controller needs at least 60 aligned motor packets.")
    obs = model["observer"]
    err = residual(x, u, current, model["empty"], restore(model["empty"]))
    x0 = samples(x, u, current, requests, err)
    # Position-only control must remain invariant to both current channels.
    ids = obs["encoder"]["fields"]
    no_current = samples(x, u, current * 0, requests, err)
    np.testing.assert_array_equal(x0[:, ids], no_current[:, ids])
    scales = obs["scales"]
    guess = np.polyval(scales[0]["coeff"], err[:, 0])
    count = np.polyval(scales[1]["coeff"], err[:, 1])
    script = """
    import {readFileSync} from "node:fs"
    import {gunzipSync} from "node:zlib"
    import {motorFeatures,motorPolicy,motorModels} from "./web/motor-policy.mjs"
    const pack=JSON.parse(gunzipSync(readFileSync(process.argv[1])))
    const {readings:packets,alignCurrent}=JSON.parse(readFileSync(process.argv[2]))
    const model=motorModels(pack)
    const policies=[motorPolicy(model,{alignCurrent}), motorPolicy(model,{positionsOnly:true})]
    const lag=Number(process.argv[3])
    const aligned=[]
    const results=[]
    packets.forEach((row,i)=>{
      const before=policies[0].decision
      policies[0].observe(row)
      if(i>=lag) {
        const input={...packets[i-lag],current:row.current}
        policies[1].observe(input)
        aligned.push(input)
      }
      if(before===policies[0].decision)return
      if((policies[0].signal.alignment?.samples ?? 0)!==lag) throw Error("Different inferred offsets")
      const x=motorFeatures(aligned.slice(-60),0).slice(1)
      results.push({x,heads:policies.map(p=>[p.signal.grams,p.decision.pinch,p.decision.rawScore,p.decision.score])})
    })
    console.log(JSON.stringify(results))
    """
    raw = subprocess.check_output(
        [
            "node",
            "--input-type=module",
            "-e",
            script,
            str(weights.resolve()),
            str(log.resolve()),
            str(lag),
        ],
        cwd=ROOT,
        text=True,
    )
    reference = json.loads(raw)
    js = np.array([v["x"] for v in reference])
    np.testing.assert_allclose(x0, js, rtol=0, atol=1e-10)
    outputs = np.array([v["heads"] for v in reference])
    result = {
        "decisions": len(js),
        "features_per_decision": js.shape[1],
        "max_feature_error": float(abs(js - x0).max()),
    }
    if record.get("alignCurrent"):
        result["applied_lag_samples"] = lag
    for i, name in enumerate(["full", "encoder"]):
        params = obs[name]
        mass = np.clip(count if i else count + 0.8 * np.clip(guess - count, -12, 12), 76, 185)
        data = np.column_stack([mass, x0[:, params["fields"]]])
        pinch = dense(params["wall"], data[:, :30])[:, 1]
        raw = dense(params["detect"], data)[:, 0].clip(0, 1)
        scores = 0.65 * raw + 0.35 * np.r_[0, raw[:-1]]
        target = np.column_stack([mass, pinch, raw, scores])
        actual = outputs[:, i]
        # LSTM inference is float32 in PyTorch and float64 in JavaScript.
        np.testing.assert_allclose(target, actual, atol=0.001, rtol=0)
        np.testing.assert_array_equal(scores >= 0.55, actual[:, 3] >= 0.55)
        result[name] = {
            "max_mass_error_g": float(abs(actual[:, 0] - mass).max()),
            "max_score_error": float(abs(actual[:, 3] - scores).max()),
            "alerts": int((scores >= 0.55).sum()),
        }
    return result


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("log", type=Path, nargs="?", default=ROOT / "benchmark/results/motor_log.json")
    p.add_argument("--weights", type=Path, default=ROOT / "docs/assets/motor.pack")
    args = p.parse_args()
    torch.set_num_threads(1)
    print(json.dumps(check(args.log, args.weights), indent=2))
