"""Verify the bundled Cyberwave export or compare a fresh native MuJoCo ZIP.

With no arguments this script is entirely local. The optional SDK path reads
one existing environment. It never creates a twin or starts a simulation.
"""

import argparse
import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
import re
from uuid import UUID
from zipfile import ZipFile, BadZipFile

HERE = Path(__file__).resolve().parent
SCENE = HERE / "scene"
MANIFEST = json.loads((SCENE / "manifest.json").read_text())
LABELS = [("so101", "fixed_finger_pad"), ("shell", "case_shell")]
API = "https://api.cyberwave.com"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def portable(xml):
    """Replace only the environment and two twin labels before comparing."""
    text = xml.decode("utf-8")
    if "<!DOCTYPE" in text.upper() or "<!ENTITY" in text.upper():
        raise ValueError("Unexpected export format")
    text = re.sub(r'(<mujoco model=")env_[a-f0-9-]{36}(")', r"\1Fragile Grip\2", text, count=1)
    for alias, suffix in LABELS:
        prefix = re.search(r"([a-f0-9]{32})__" + suffix + r'"', text)
        if prefix:
            text = text.replace(prefix.group(1) + "__", alias + "__")
    if re.search(r"[a-f0-9]{32}__|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", text):
        raise ValueError("Found an unexpected private label")
    return text.encode()


def compare(xml, read):
    sums = MANIFEST["meshes"]
    if len(sums) != 13 or any(not re.fullmatch(r"assets/[a-zA-Z0-9_-]+\.stl", s) for s in sums):
        raise ValueError("Unexpected mesh list")
    matches = sum(sha(read(k)) == v for k, v in sums.items())
    same = sha(portable(xml)) == MANIFEST["portable_sha256"]
    return dict(
        matches_release=bool(same and matches == len(sums)),
        portable_xml_matches=same,
        matches_original_before_renaming=sha(xml) == MANIFEST["original_sha256"],
        matching_meshes=matches,
        total_meshes=len(sums),
    )


def check_bundle(source):
    with ZipFile(source) as z:
        names = z.namelist()
        if len(set(names)) != len(names) or sum(e.file_size for e in z.infolist()) > 100_000_000:
            raise ValueError("Unexpected export size or duplicate paths")
        # No extraction, scene compilation, file includes or execution.
        return compare(z.read("mujoco_scene.xml"), z.read)


def local():
    return compare((SCENE / "mujoco_scene.xml").read_bytes(), lambda k: (SCENE / k).read_bytes())


def check_environment(client, environment_id):
    uid = str(UUID(str(environment_id)))
    payload = client.environments.export_mujoco_scene(uid, timeout=140.0)
    return check_bundle(BytesIO(payload))


def online(environment_id):
    if not os.getenv("CYBERWAVE_API_KEY") or os.getenv("CYBERWAVE_BASE_URL", API) != API:
        raise ValueError("The optional SDK check needs CYBERWAVE_API_KEY and the default API host")
    from cyberwave import Cyberwave

    with Cyberwave(base_url=API, api_key=os.environ["CYBERWAVE_API_KEY"], timeout=30) as c:
        return check_environment(c, environment_id)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    source = p.add_mutually_exclusive_group()
    source.add_argument(
        "--zip", type=Path, help="Local native Cyberwave export to compare without extracting"
    )
    source.add_argument(
        "--environment", type=UUID, help="Explicit online check with the Cyberwave SDK"
    )
    args = p.parse_args()
    try:
        if args.environment:
            result = online(args.environment)
        elif args.zip:
            result = check_bundle(args.zip)
        else:
            result = local()
    except (BadZipFile, ValueError, KeyError, OSError):
        p.error(
            "Could not compare the scene. Check the file format and asset list."
            if not args.environment
            else "Check the environment ID, SDK, official API host and credentials."
        )
    except Exception as exc:
        p.error("Could not read the environment (" + type(exc).__name__ + "). Check SDK access.")
    print(json.dumps(result, indent=2))
    if not result["matches_release"]:
        raise SystemExit(1)
