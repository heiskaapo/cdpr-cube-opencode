// Two-motor stepper test for CDPR cube on the Seeed XIAO SAMD21.
// Pins use the labels printed on the XIAO. Driver EN inputs are active-low.
struct MotorPins {
  int step;
  int dir;
  int enable;
};

const MotorPins MOTORS[] = {
  {2, 1, 0},  // Motor 1: STEP=D2, DIR=D1, EN=D0
  {8, 7, 9},  // Motor 2: STEP=D8, DIR=D7, EN=D9
};
const int PULSES_PER_BURST = 200;
const int LED_PIN = LED_BUILTIN;

void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
  for (const MotorPins& motor : MOTORS) {
    pinMode(motor.step, OUTPUT);
    digitalWrite(motor.step, LOW);
    pinMode(motor.dir, OUTPUT);
    digitalWrite(motor.dir, HIGH);
    pinMode(motor.enable, OUTPUT);
    digitalWrite(motor.enable, LOW);
  }
  Serial.println("Two-motor stepper test started");
}

void loop() {
  // Both drivers receive the same burst; rotation depends on their microstep settings.
  for (int i = 0; i < PULSES_PER_BURST; i++) {
    for (const MotorPins& motor : MOTORS) {
      digitalWrite(motor.step, HIGH);
    }
    digitalWrite(LED_PIN, HIGH);
    delay(2);
    for (const MotorPins& motor : MOTORS) {
      digitalWrite(motor.step, LOW);
    }
    digitalWrite(LED_PIN, LOW);
    delay(2);
  }
  Serial.println("Two-motor test: 200 pulses sent to each driver");
  delay(500);
}
