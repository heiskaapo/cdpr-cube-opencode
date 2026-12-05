# LAST ORDER — Restaurant Rescue

A small, standalone first-person browser game set in a stylized neighborhood restaurant. Secure the active threats, keep civilians out of your sights, and guide everyone to the exit. The game is fictional and designed around arcade-style civilian-safety objectives; it does not teach real-world tactics.

Open `index.html` in a modern browser. There are no installs, external assets, or server dependencies.

## Controls

- **W / A / S / D:** move and strafe
- **Mouse:** aim; click to fire (hold to fire again when ready). Right-drag to aim if pointer lock is unavailable.
- **Space:** fire
- **Shift:** move faster
- **E:** guide a nearby civilian to safety
- **R:** reload
- **Escape** or the top-right button: pause / resume
- **Arrow keys:** move forward/back or turn left/right
- **Touch devices:** drag the scene to look; use the movement pad and on-screen action buttons

Shots are blocked when a civilian is in your sights. Threats surrender when hit; there is no gore. The scenario is complete when all three threats are secured and all three civilians are safely escorted. Progress and the best completion time are stored locally when browser storage is available.

## Implementation

The game is built with vanilla JavaScript and Canvas 2D. A small raycaster draws the restaurant, while billboard sprites provide furniture and characters. All visuals are procedural; the project has no framework, build step, network calls, or third-party assets.
