# Aperot Quest (native OpenXR, Godot 4.3)

Standalone Android APK for Meta Quest, built from the `quest/` folder.

## Layout
- project.godot, export_presets.cfg (preset "Android Quest", arm64, Gradle build, OpenXR)
- scenes/main.tscn: entry scene
- scripts/main.gd: OpenXR init (flat fallback), arena, spawns rig and station
- scripts/player_rig.gd: Gorilla Tag style rig (arm swing, hand colliders, wall surfing, grip climbing, snap turn)
- scripts/testing_station.gd: dummy with pinned limbs and heart; grip and pull fast to rip
- scripts/gore.gd: blood burst helper
- shaders/ps1.gdshader: vertex jitter and color banding

## Local build
1. Install Godot 4.3 and its export templates, and set the Android SDK path in editor settings.
2. Open quest/ in Godot, then Project > Export > Android Quest.
3. Android build template: Project > Install Android Build Template (creates quest/android/build).

## CI
.github/workflows/quest-apk.yml builds build/aperot-quest.apk on pushes to native-quest or main that touch quest/, and on v* tags (tags also publish a GitHub release). Optional repo secrets: ANDROID_KEYSTORE_BASE64, ANDROID_KEY_ALIAS, ANDROID_KEYSTORE_PASSWORD. Without them CI generates a throwaway keystore, which is fine for sideloading tests but not for store releases.

## Known limits
- Affine texture mapping is approximated; see the shader comment.
- Hand input uses Godot's default OpenXR action map (grip, trigger, primary).
- Not yet tested on hardware.
