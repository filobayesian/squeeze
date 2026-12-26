# Scene and display assets

The SO-101, arm dynamics, position actuators, meshes and station came from a Cyberwave MuJoCo export of **Fragile Grip · SO-101**. The catalogue asset is `the-robot-studio/so101`. The [manifest](manifest.json) records the source XML digest, portable XML digest, mesh digests and construction recipe. The [portable XML](mujoco_scene.xml) replaces three private labels with “Fragile Grip”, “so101” and “shell”. The original mechanical parameters are preserved. The asset identifier and workspace labels have been removed from this edition.

The 13 STL files match the SO-101 assets by The Robot Studio and I2RT Robotics in [MuJoCo Menagerie](https://github.com/google-deepmind/mujoco_menagerie/tree/c78175e250ba36b0c131b8886bdce64eb77bb22a/robotstudio_so101) byte for byte. The [Apache 2.0 licence](LICENSE) is included. The video and 3D replay colour the printed components gold. The browser uses a separate copy of the visual mesh with vertices rounded to a 0.1 mm grid. All simulation runs use the original meshes.

The passive two-part carton, work surface and divider come from Fragile Grip. Squeeze supplies new motion paths, contact interventions, learned models, controllers and trials. The replay embeds Three.js and DM Sans. Their licences can be read under **How it works** → **Credits and licences**. The browser makes no external asset requests.
