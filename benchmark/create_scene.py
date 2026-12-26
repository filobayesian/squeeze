"""Recreate the private Cyberwave fixture in an explicitly selected workspace.

Default is a local recipe summary. --validate-sdk builds requests offline.
Only --create with --workspace UUID writes to the service. There are no
updates, deletes, simulation starts, hardware commands or public links.
"""

import argparse
import json
import os
from uuid import UUID
from cyberwave_scene import API, MANIFEST, local

REGISTRY = "the-robot-studio/so101"
TITLE = "Squeeze · SO-101"
SLUG = "squeeze-so101"
CARTON = "Squeeze · Passive carton"
SAMPLE_ID = str(UUID(int=1))


def need(test, why):
    if not test:
        raise ValueError(why)


def recipe():
    need(local()["matches_release"], "Local XML or meshes differ from the release")
    prim = MANIFEST["primitives"]
    shell = MANIFEST["soft_shell"]
    need(len(prim) == len({p["id"] for p in prim}) == 19, "Incomplete bench")
    need(all(p["template_key"] == "cyberwave/box" for p in prim), "Unexpected primitive")
    need(
        [j["name"] for j in shell["joints"]] == ["dent"] and not shell["actuators"],
        "Expected a passive wall",
    )
    return dict(
        name=TITLE,
        slug=SLUG,
        visibility="private",
        arm=REGISTRY,
        asset=CARTON,
        twins=2,
        boxes=len(prim),
        shell_actuators=0,
    )


def requests(workspace):
    from cyberwave.rest.models.asset_create_schema import AssetCreateSchema
    from cyberwave.rest.models.environment_create_schema import EnvironmentCreateSchema
    from cyberwave.rest.models.environment_procedural_primitive_bulk_create_schema import (
        EnvironmentProceduralPrimitiveBulkCreateSchema as Batch,
    )
    from cyberwave.rest.models.environment_procedural_primitive_create_schema import (
        EnvironmentProceduralPrimitiveCreateSchema as Box,
    )
    from cyberwave.rest.models.position import Position
    from cyberwave.rest.models.twin_create_schema import TwinCreateSchema

    plan = recipe()
    asset = dict(
        name=CARTON,
        description="A passive two-part carton with a sliding wall for Squeeze.",
        visibility="private",
        workspace_uuid=workspace,
        fixed_base=False,
        is_edge_device=False,
        is_purchasable=False,
        is_rentable=False,
        universal_schema=MANIFEST["soft_shell"],
        supported_simulation_backends=["mujoco"],
    )
    AssetCreateSchema(**asset)
    env = EnvironmentCreateSchema(
        name=TITLE,
        slug=SLUG,
        visibility=plan["visibility"],
        workspace_uuid=workspace,
        is_template=False,
        description="Squeeze. Test lift, release and transfer over a divider using a simulated SO-101.",
    )
    bulk = Batch(
        procedural_primitives=[
            Box(**{**s, "position": Position(s["position"])}) for s in MANIFEST["primitives"]
        ]
    )
    for key in ["arm", "parcel_pose"]:
        TwinCreateSchema(asset_uuid=SAMPLE_ID, environment_uuid=SAMPLE_ID, **MANIFEST[key])
    return asset, env, bulk


def private(env, workspace):
    need(
        env.workspace_uuid == workspace
        and env.name == TITLE
        and env.visibility == "private"
        and not env.is_template
        and not env.has_running_simulation,
        "Expected a new private environment without a running simulation",
    )


def create(client, workspace, schemas):
    asset_payload, env_payload, objects = schemas
    need(any(str(w.uuid) == workspace for w in client.workspaces.list()), "Workspace not available")
    arm = client.assets.get_by_registry_id(REGISTRY)
    need(
        arm
        and arm.registry_id == REGISTRY
        and arm.fixed_base
        and "mujoco" in (arm.supported_simulation_backends or []),
        "Check the SO-101 catalogue asset",
    )
    existing = [e for e in client.environments.list() if e.workspace_uuid == workspace]
    need(
        not any(e.name == TITLE or (e.slug or "").split("/")[-1] == SLUG for e in existing),
        "A Squeeze environment already exists. Nothing changed.",
    )
    inventory = client.api.src_app_api_assets_list_assets(workspace_uuid=workspace, search=CARTON)
    need(
        not any(a.name == CARTON for a in inventory),
        "A Squeeze carton already exists. Nothing changed.",
    )
    new = client.assets.create(**asset_payload)
    print("Created private carton", new.uuid, flush=True)
    carton = client.assets.get(new.uuid)
    need(
        carton.workspace_uuid == workspace
        and carton.name == CARTON
        and carton.visibility == "private"
        and not carton.fixed_base
        and not carton.is_edge_device,
        "Check the new asset",
    )
    shell = carton.universal_schema or {}
    need(
        [j["name"] for j in shell.get("joints", [])] == ["dent"] and not shell.get("actuators"),
        "Missing passive wall",
    )
    new = client.api.src_app_api_environments_create_standalone_environment(env_payload)
    print("Created private environment", new.uuid, flush=True)
    need(new.uuid not in {e.uuid for e in existing}, "Unexpected environment ID")
    env = client.environments.get(new.uuid)
    private(env, workspace)
    need(
        not (env.settings or {}).get("procedural_primitives")
        and not client.twins.list(environment_id=env.uuid),
        "Expected a new empty environment",
    )
    client.api.src_app_api_environments_create_environment_procedural_primitives_bulk(
        env.uuid, objects
    )
    env = client.environments.get(new.uuid)
    private(env, workspace)
    stored = (env.settings or {}).get("procedural_primitives") or []
    need(
        len(stored) == 19
        and {p["id"] for p in stored} == {p["id"] for p in MANIFEST["primitives"]},
        "Incomplete scene fixture",
    )
    for item, key in [(arm, "arm"), (carton, "parcel_pose")]:
        client.twins.create(environment_id=env.uuid, asset_id=item.uuid, **MANIFEST[key])
    twins = client.twins.list(environment_id=env.uuid)
    need(
        len(twins) == 2
        and {t.asset_uuid for t in twins} == {arm.uuid, carton.uuid}
        and all(t.environment_uuid == env.uuid for t in twins),
        "Check the newly created twins",
    )
    private(client.environments.get(new.uuid), workspace)
    print("Verified 19 scene objects and two twins. No simulation started.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--validate-sdk", action="store_true", help="Validate request schemas locally"
    )
    mode.add_argument(
        "--create", action="store_true", help="Create a new private scene and carton in Cyberwave"
    )
    parser.add_argument(
        "--workspace", type=UUID, help="Explicit destination workspace for --create"
    )
    args = parser.parse_args()
    if args.create != bool(args.workspace):
        parser.error("Use --create and --workspace together")
    print(json.dumps(recipe(), indent=2))
    if args.validate_sdk:
        requests(SAMPLE_ID)
        print("SDK requests validated offline.")
    if not args.create:
        return
    if not os.environ.get("CYBERWAVE_API_KEY") or os.getenv("CYBERWAVE_BASE_URL", API) != API:
        parser.error("Set CYBERWAVE_API_KEY and use the default Cyberwave host")
    from cyberwave import Cyberwave

    ws = str(args.workspace)
    schemas = requests(ws)
    try:
        with Cyberwave(base_url=API, api_key=os.environ["CYBERWAVE_API_KEY"], timeout=30) as c:
            create(c, ws, schemas)
    except ValueError as exc:
        parser.error(str(exc))
    except Exception as exc:
        parser.error(
            f"Stopped ({type(exc).__name__}). Check any items already created in the workspace before retrying."
        )


if __name__ == "__main__":
    main()
