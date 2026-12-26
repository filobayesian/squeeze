# Credits and third-party licences

The [MIT licence](LICENSE) covers original Squeeze code. Upstream assets and components keep their own licences.

| Component | Use and attribution | Licence and notices |
| --- | --- | --- |
| [SO-101 in MuJoCo Menagerie](https://github.com/google-deepmind/mujoco_menagerie/tree/c78175e250ba36b0c131b8886bdce64eb77bb22a/robotstudio_so101) | Arm assets by The Robot Studio and I2RT Robotics, carried through the Cyberwave export. The physics model uses the original 13 mesh files. The browser display rounds vertices to 0.1 mm. Film and browser render the arm in gold. | [Apache 2.0](benchmark/scene/LICENSE) · [Scene provenance and changes](benchmark/scene/NOTICE.md) |
| [MuJoCo](https://github.com/google-deepmind/mujoco) | The static site redistributes the single-threaded JavaScript and WebAssembly bindings from `@mujoco/mujoco` 3.17.0. Python uses the corresponding MuJoCo release. | [Apache 2.0](docs/assets/MUJOCO-LICENSE.txt) · [Upstream third-party notices](docs/assets/MUJOCO-THIRD-PARTY.txt) |
| [Three.js](https://github.com/mrdoob/three.js) | Three.js authors. Version 0.188.0 is bundled into the browser viewers. | [MIT text](docs/assets/NOTICE.txt) |
| [DM Sans](https://github.com/googlefonts/dm-fonts) | The DM Sans Project Authors. Browser font, film lettering and embedded PDF lettering. | [SIL Open Font License 1.1](docs/assets/NOTICE.txt) |

The workstation and passive carton were built in Cyberwave. The simulation fixtures derive from a private export. The [manifest](benchmark/scene/manifest.json) records the source and portable digests and the construction parameters. Three private XML labels are replaced. The public browser assets embed the portable model. The site uses the [same notices](docs/assets/NOTICE.txt) whether served locally or online.

The MuJoCo third-party notice file is from the upstream 3.17.0 binary distribution. It includes notices for components that may only appear in other builds. The [Cyberwave SDK](https://github.com/cyberwave-os/cyberwave-python) is optional for online export verification and private scene creation. No SDK credentials, service client or account data are embedded in the site.

Original application code, benchmark definitions and the simulation study were prepared for Cyberwave Builders, Cohort 3. Project and product names identify the tools and hardware model used.
