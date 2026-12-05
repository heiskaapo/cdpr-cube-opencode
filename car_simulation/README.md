# APEX — Pine Ridge Circuit

A small, arcade-style top-down car driving game. Open `index.html` in a modern browser; no installation or server is required. The optional Google Fonts fall back to system fonts when offline.

## Controls

- **W / Up:** accelerate
- **S / Down:** brake or reverse
- **A / D / Left / Right:** steer
- **Space:** handbrake
- **R:** reset the car and current lap
- **Esc** or the top-right button: pause / resume

Touch devices show on-screen steering, acceleration and braking buttons. Stay on the circuit and complete the checkpoints in order to record a lap. Your best time is saved in browser storage when available.

## Driving model

The overhead view uses a consistent scale: one world unit is 7 cm, making the car approximately 4.34 m long and the road 12.6 m wide. The speedometer is calculated from the car's actual ground velocity, so scenery moves in proportion to the displayed km/h. Acceleration, braking, drag and a simplified wheelbase-based steering model are tuned in physical units; grip is reduced off-road. This is still a simplified game model, not a full vehicle dynamics simulator. Best laps from the previous physics model are kept separate.
