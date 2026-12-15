#include <errno.h>
#include <stdlib.h>
#include <string.h>

// 1-Sided CDPR Cube XIAO RP2040 + 2x TMC2209 Stepper Controller (Standalone STEP/DIR/EN, MS1=MS2=GND -> 1/8 microstep)
// Pinout matches cdpr_xiao_tmc2209_2ch_1s.kicad_pcb:
//   M1 (A1, right): STEP=D1 (GPIO27), DIR=D2 (GPIO28), EN=D0 (GPIO26, active-low, 10k pull-up)
//   M2 (A2, left):  STEP=D8 (GPIO2),  DIR=D7 (GPIO1),  EN=D9 (GPIO4,  active-low, 10k pull-up)
struct MotorPins { int step, dir, enable; };
#if defined(ARDUINO_SEEED_XIAO_RP2040)
#include <hardware/gpio.h>
const MotorPins MOTORS[2] = {{D1, D2, D0}, {D8, D7, D9}};
const char LIVE_ID[] = "READY LIVE4 RP2040";
#elif defined(ARDUINO_ARCH_SAMD)
const MotorPins MOTORS[2] = {{2, 1, 0}, {8, 7, 9}};
const char LIVE_ID[] = "READY LIVE4 SAMD21";
#else
#error Select the Seeed XIAO RP2040 or Seeeduino XIAO SAMD21 board.
#endif

constexpr long MAX_RATE = 50000;         // STEP pulses per second
constexpr long MAX_DURATION_MS = 60000;  // Up to 60 seconds per timed command
constexpr long MAX_MOVE_STEPS = 2000000; // Up to 2M microsteps per MOVE command
constexpr uint32_t PULSE_US = 10;        // 10 us STEP pulse (well above 100 ns TMC2209 min; clean on scopes)
constexpr uint32_t LIVE_TIMEOUT_MS = 500;
constexpr long LIVE_MAX_RATE = 4000;

enum MotionMode : uint8_t {
  MODE_IDLE = 0,
  MODE_JOG = 1,
  MODE_RAMP = 2,
  MODE_STREAM = 3,
  MODE_MOVE = 4,
};

struct MotorChannel {
#if defined(ARDUINO_ARCH_SAMD)
  EPortType stepPort;
  uint32_t stepMask;
#else
  int stepPin;
#endif
  MotionMode mode;
  bool stepHigh;
  bool quadCurve;
  uint32_t startMs;
  uint32_t durationMs;
  uint32_t lastCalcMs;
  uint32_t startRate;
  uint32_t endRate;
  uint32_t currentRate;
  uint32_t intervalUs;
  uint32_t nextEdgeUs;
  uint32_t stepCount;
  uint32_t targetSteps;
  uint32_t moveDoneSteps;
};

MotorChannel ch[2];
char line[80];
size_t lineLength = 0;
bool overflow = false;
bool liveActive = false;
uint32_t lastLiveMs = 0;

void updateStatusLed() {
#if defined(ARDUINO_SEEED_XIAO_RP2040)
  // XIAO RP2040 onboard RGB LEDs are active-low: Green = safe idle (EN HIGH), Blue = active stepping.
  const bool active = ch[0].mode != MODE_IDLE || ch[1].mode != MODE_IDLE;
  digitalWrite(PIN_LED_R, HIGH);
  digitalWrite(PIN_LED_G, active ? HIGH : LOW);
  digitalWrite(PIN_LED_B, active ? LOW : HIGH);
#endif
}

inline void stepSetHigh(const MotorChannel& m) {
#if defined(ARDUINO_ARCH_SAMD)
  PORT->Group[m.stepPort].OUTSET.reg = m.stepMask;
#else
  gpio_put(m.stepPin, true);
#endif
}

inline void stepSetLow(const MotorChannel& m) {
#if defined(ARDUINO_ARCH_SAMD)
  PORT->Group[m.stepPort].OUTCLR.reg = m.stepMask;
#else
  gpio_put(m.stepPin, false);
#endif
}

inline uint32_t rateToIntervalUs(uint32_t hz) {
  if (hz == 0) return 1000000UL;
  uint32_t iv = 1000000UL / hz;
  return iv < (PULSE_US + 6) ? (PULSE_US + 6) : iv;
}

bool anyActive() {
  return ch[0].mode != MODE_IDLE || ch[1].mode != MODE_IDLE;
}

void stopChannel(int idx) {
  MotorChannel& m = ch[idx];
  const MotorPins& pins = MOTORS[idx];
  stepSetLow(m);
  // Release EN (active-low -> HIGH disables TMC2209) so motors stay cool and loose when idle.
  digitalWrite(pins.enable, HIGH);
  m.mode = MODE_IDLE;
  m.stepHigh = false;
  m.currentRate = 0;
  m.targetSteps = 0;
  m.moveDoneSteps = 0;
  updateStatusLed();
}

void stopAll() {
  stopChannel(0);
  stopChannel(1);
  liveActive = false;
}

bool parseNumber(const char* token, long& value) {
  if (!token || !*token) return false;
  errno = 0;
  char* end;
  value = strtol(token, &end, 10);
  return !errno && !*end;
}

void startJog(int idx, long signedRate, uint32_t durationMs) {
  const MotorPins& pins = MOTORS[idx];
  MotorChannel& m = ch[idx];
  digitalWrite(pins.dir, signedRate > 0 ? HIGH : LOW);
  digitalWrite(pins.enable, LOW);
  stepSetLow(m);
  m.mode = MODE_JOG;
  m.stepHigh = false;
  m.quadCurve = false;
  m.startMs = millis();
  m.lastCalcMs = m.startMs;
  m.durationMs = durationMs;
  m.startRate = 150;
  m.endRate = static_cast<uint32_t>(labs(signedRate));
  m.currentRate = min(m.endRate, 150UL);
  m.intervalUs = rateToIntervalUs(m.currentRate);
  m.nextEdgeUs = micros() + 500;
  updateStatusLed();
}

void startMove(int idx, long signedSteps, uint32_t targetRate, uint32_t nowMs, uint32_t nowUs) {
  const MotorPins& pins = MOTORS[idx];
  MotorChannel& m = ch[idx];
  digitalWrite(pins.dir, signedSteps > 0 ? HIGH : LOW);
  digitalWrite(pins.enable, LOW);
  stepSetLow(m);
  m.mode = MODE_MOVE;
  m.stepHigh = false;
  m.quadCurve = false;
  m.startMs = nowMs;
  m.lastCalcMs = nowMs;
  m.targetSteps = static_cast<uint32_t>(labs(signedSteps));
  m.moveDoneSteps = 0;
  m.startRate = 150;
  m.endRate = targetRate;
  m.currentRate = min(targetRate, 150UL);
  m.intervalUs = rateToIntervalUs(m.currentRate);
  m.nextEdgeUs = nowUs + 500;
  updateStatusLed();
}

void startRamp(int idx, long startSigned, long endSigned, uint32_t durationMs, bool quad, uint32_t nowMs, uint32_t nowUs) {
  const MotorPins& pins = MOTORS[idx];
  MotorChannel& m = ch[idx];
  digitalWrite(pins.dir, endSigned > 0 ? HIGH : LOW);
  digitalWrite(pins.enable, LOW);
  stepSetLow(m);
  m.mode = MODE_RAMP;
  m.stepHigh = false;
  m.quadCurve = quad;
  m.startMs = nowMs;
  m.lastCalcMs = nowMs;
  m.durationMs = durationMs;
  m.startRate = static_cast<uint32_t>(labs(startSigned));
  m.endRate = static_cast<uint32_t>(labs(endSigned));
  m.currentRate = m.startRate;
  m.intervalUs = rateToIntervalUs(m.currentRate);
  m.nextEdgeUs = nowUs + 500;
  updateStatusLed();
}

void setContinuous(int idx, long signedRate) {
  if (signedRate == 0) {
    stopChannel(idx);
    return;
  }
  const MotorPins& pins = MOTORS[idx];
  MotorChannel& m = ch[idx];
  const uint32_t targetHz = static_cast<uint32_t>(labs(signedRate));
  const bool wasIdle = (m.mode == MODE_IDLE);
  digitalWrite(pins.dir, signedRate > 0 ? HIGH : LOW);
  digitalWrite(pins.enable, LOW);
  m.mode = MODE_STREAM;
  m.currentRate = targetHz;
  m.intervalUs = rateToIntervalUs(targetHz);
  if (wasIdle) {
    m.startMs = millis();
    stepSetLow(m);
    m.stepHigh = false;
    m.nextEdgeUs = micros() + 500;
  } else if (!m.stepHigh) {
    const uint32_t nowUs = micros();
    if (static_cast<int32_t>(m.nextEdgeUs - nowUs) > static_cast<int32_t>(m.intervalUs)) {
      m.nextEdgeUs = nowUs + m.intervalUs;
    }
  }
  updateStatusLed();
}

void printStatus() {
  Serial.print("STATUS en1=");
  Serial.print(digitalRead(MOTORS[0].enable) ? 1 : 0);
  Serial.print(" dir1=");
  Serial.print(digitalRead(MOTORS[0].dir) ? 1 : 0);
  Serial.print(" rate1=");
  Serial.print(ch[0].currentRate);
  Serial.print(" steps1=");
  Serial.print(ch[0].stepCount);
  Serial.print(" en2=");
  Serial.print(digitalRead(MOTORS[1].enable) ? 1 : 0);
  Serial.print(" dir2=");
  Serial.print(digitalRead(MOTORS[1].dir) ? 1 : 0);
  Serial.print(" rate2=");
  Serial.print(ch[1].currentRate);
  Serial.print(" steps2=");
  Serial.print(ch[1].stepCount);
  Serial.print(" live=");
  Serial.println(liveActive ? 1 : 0);
}

const char* probePinHealth(int pin, bool restoreHigh) {
  pinMode(pin, INPUT_PULLUP);
  delayMicroseconds(200);
  const int pu = digitalRead(pin) ? 1 : 0;

  pinMode(pin, INPUT_PULLDOWN);
  delayMicroseconds(200);
  const int pd = digitalRead(pin) ? 1 : 0;

  pinMode(pin, OUTPUT);
  digitalWrite(pin, HIGH);
  delayMicroseconds(200);
  const int oh = digitalRead(pin) ? 1 : 0;

  digitalWrite(pin, LOW);
  delayMicroseconds(200);
  const int ol = digitalRead(pin) ? 1 : 0;

  // Always restore normal OUTPUT idle state so stepping is never blocked.
  digitalWrite(pin, restoreHigh ? HIGH : LOW);

  if (oh == 0 && ol == 0) return "SHORT_GND";
  if (oh == 1 && ol == 1) return "SHORT_VCC";
  if (oh == 1 && ol == 0) {
    if (pu == 1 && pd == 1) return "PULLUP_OK";
    if (pu == 0 && pd == 0) return "PULLDN_OK";
    return "OK";
  }
  return "FAULT";
}

void printPinTest() {
  if (anyActive()) {
    Serial.println("ERR motor busy");
    return;
  }
  Serial.print("PINTEST");
  Serial.print(" en1=");   Serial.print(probePinHealth(MOTORS[0].enable, true));
  Serial.print(" step1="); Serial.print(probePinHealth(MOTORS[0].step, false));
  Serial.print(" dir1=");  Serial.print(probePinHealth(MOTORS[0].dir, false));
  Serial.print(" en2=");   Serial.print(probePinHealth(MOTORS[1].enable, true));
  Serial.print(" step2="); Serial.print(probePinHealth(MOTORS[1].step, false));
  Serial.print(" dir2=");  Serial.println(probePinHealth(MOTORS[1].dir, false));
#if defined(ARDUINO_SEEED_XIAO_RP2040)
  for (int i = 0; i < 2; ++i) {
    gpio_set_drive_strength(MOTORS[i].enable, GPIO_DRIVE_STRENGTH_12MA);
    gpio_set_drive_strength(MOTORS[i].step, GPIO_DRIVE_STRENGTH_12MA);
    gpio_set_drive_strength(MOTORS[i].dir, GPIO_DRIVE_STRENGTH_12MA);
  }
#endif
}

void handleCommand(char* input) {
  if (!strcmp(input, "HELLO")) {
    Serial.println(LIVE_ID);
    return;
  }
  if (!strcmp(input, "PING")) {
    Serial.println("READY STEPPER1");
    return;
  }
  if (!strcmp(input, "HELP")) {
    Serial.println("CMDS: HELLO | STATUS | PINTEST | STOP | JOG <1|2> <hz> <ms> | MOVE <0|1|2> <steps> <hz> | RAMP <0|1|2> <hz0> <hz1> <ms> [lin|quad] | SET <hz1> <hz2> | LIVE <hz1> <hz2>");
    return;
  }
  if (!strcmp(input, "STATUS")) {
    printStatus();
    return;
  }
  if (!strcmp(input, "PINTEST")) {
    printPinTest();
    return;
  }
  if (!strcmp(input, "STOP")) {
    const bool wasActive = anyActive();
    uint32_t lastRate = 0;
    uint32_t elapsedMs = 0;
    const uint32_t nowMs = millis();
    for (int i = 0; i < 2; ++i) {
      if (ch[i].mode != MODE_IDLE) {
        if (ch[i].currentRate > lastRate) lastRate = ch[i].currentRate;
        const uint32_t el = nowMs - ch[i].startMs;
        if (el > elapsedMs) elapsedMs = el;
      }
    }
    stopAll();
    if (wasActive) {
      Serial.print("STOPPED ");
      Serial.print(elapsedMs);
      Serial.print(' ');
      Serial.println(lastRate);
    }
    Serial.println("IDLE");
    return;
  }

  char* state = nullptr;
  const char* command = strtok_r(input, " ", &state);
  if (!command) {
    Serial.println("ERR invalid command");
    return;
  }

  // JOG <motor:1|2> <signedRate> <durationMs>
  if (!strcmp(command, "JOG")) {
    long motor, signedRate, duration;
    if (!parseNumber(strtok_r(nullptr, " ", &state), motor) ||
        !parseNumber(strtok_r(nullptr, " ", &state), signedRate) ||
        !parseNumber(strtok_r(nullptr, " ", &state), duration) ||
        strtok_r(nullptr, " ", &state) || motor < 1 || motor > 2 ||
        !signedRate || signedRate < -MAX_RATE || signedRate > MAX_RATE ||
        duration < 100 || duration > MAX_DURATION_MS) {
      Serial.println("ERR invalid command");
      return;
    }
    if (anyActive()) {
      Serial.println("ERR motor busy");
      return;
    }
    startJog(static_cast<int>(motor - 1), signedRate, static_cast<uint32_t>(duration));
    Serial.println("RUN");
    return;
  }

  // MOVE <motor:0|1|2> <signedSteps> <rateHz>  (motor=0 moves both simultaneously)
  if (!strcmp(command, "MOVE")) {
    long motor, signedSteps, rate;
    if (!parseNumber(strtok_r(nullptr, " ", &state), motor) ||
        !parseNumber(strtok_r(nullptr, " ", &state), signedSteps) ||
        !parseNumber(strtok_r(nullptr, " ", &state), rate) ||
        strtok_r(nullptr, " ", &state) || motor < 0 || motor > 2 ||
        !signedSteps || labs(signedSteps) > MAX_MOVE_STEPS ||
        rate < 1 || rate > MAX_RATE) {
      Serial.println("ERR invalid command");
      return;
    }
    if (anyActive()) {
      Serial.println("ERR motor busy");
      return;
    }
    const uint32_t nowMs = millis();
    const uint32_t nowUs = micros();
    if (motor == 0) {
      startMove(0, signedSteps, static_cast<uint32_t>(rate), nowMs, nowUs);
      startMove(1, signedSteps, static_cast<uint32_t>(rate), nowMs, nowUs);
    } else {
      startMove(static_cast<int>(motor - 1), signedSteps, static_cast<uint32_t>(rate), nowMs, nowUs);
    }
    Serial.println("RUN");
    return;
  }

  // RAMP <motor:0|1|2> <startRate> <endRate> <durationMs> [lin|quad]
  if (!strcmp(command, "RAMP")) {
    long motor, startRate, endRate, duration;
    if (!parseNumber(strtok_r(nullptr, " ", &state), motor) ||
        !parseNumber(strtok_r(nullptr, " ", &state), startRate) ||
        !parseNumber(strtok_r(nullptr, " ", &state), endRate) ||
        !parseNumber(strtok_r(nullptr, " ", &state), duration)) {
      Serial.println("ERR invalid command");
      return;
    }
    const char* curveTok = strtok_r(nullptr, " ", &state);
    if (strtok_r(nullptr, " ", &state)) {
      Serial.println("ERR invalid command");
      return;
    }
    bool quad = true;
    if (curveTok) {
      if (!strcmp(curveTok, "lin")) quad = false;
      else if (!strcmp(curveTok, "quad")) quad = true;
      else {
        Serial.println("ERR invalid curve");
        return;
      }
    }
    const bool sameDir = (startRate > 0 && endRate > 0) || (startRate < 0 && endRate < 0);
    if (motor < 0 || motor > 2 || !sameDir ||
        labs(startRate) > MAX_RATE || labs(endRate) > MAX_RATE ||
        duration < 100 || duration > MAX_DURATION_MS) {
      Serial.println("ERR invalid command");
      return;
    }
    if (anyActive()) {
      Serial.println("ERR motor busy");
      return;
    }
    const uint32_t nowMs = millis();
    const uint32_t nowUs = micros();
    if (motor == 0) {
      startRamp(0, startRate, endRate, static_cast<uint32_t>(duration), quad, nowMs, nowUs);
      startRamp(1, startRate, endRate, static_cast<uint32_t>(duration), quad, nowMs, nowUs);
    } else {
      startRamp(static_cast<int>(motor - 1), startRate, endRate, static_cast<uint32_t>(duration), quad, nowMs, nowUs);
    }
    Serial.println("RUN");
    return;
  }

  // LIVE is the interactive CLI's renewable command (500 ms watchdog); SET runs continuously until STOP.
  const bool live = !strcmp(command, "LIVE");
  if (live || !strcmp(command, "SET")) {
    long r1, r2;
    const long limit = live ? LIVE_MAX_RATE : MAX_RATE;
    if (!parseNumber(strtok_r(nullptr, " ", &state), r1) ||
        !parseNumber(strtok_r(nullptr, " ", &state), r2) ||
        strtok_r(nullptr, " ", &state) ||
        r1 < -limit || r1 > limit || r2 < -limit || r2 > limit) {
      Serial.println("ERR invalid command");
      return;
    }
    setContinuous(0, r1);
    setContinuous(1, r2);
    liveActive = live && anyActive();
    if (live) {
      lastLiveMs = millis();
      Serial.println("LIVE OK");
    } else {
      Serial.println(anyActive() ? "RUN" : "IDLE");
    }
    return;
  }

  Serial.println("ERR invalid command");
}

void updateMotion() {
  const bool wasRunning = anyActive();
  if (!wasRunning) return;

  const uint32_t nowMs = millis();
  const uint32_t nowUs = micros();

  for (int i = 0; i < 2; ++i) {
    MotorChannel& m = ch[i];
    if (m.mode == MODE_IDLE) continue;

    if (m.mode == MODE_JOG || m.mode == MODE_RAMP) {
      const uint32_t elapsed = nowMs - m.startMs;
      if (elapsed >= m.durationMs) {
        stopChannel(i);
        continue;
      }
      if (nowMs != m.lastCalcMs) {
        m.lastCalcMs = nowMs;
        if (m.mode == MODE_JOG) {
          const uint32_t ramp = 150UL + 2UL * min(elapsed, m.durationMs - elapsed);
          m.currentRate = min(m.endRate, ramp);
        } else {
          const float frac = static_cast<float>(elapsed) / static_cast<float>(m.durationMs);
          const float shaped = m.quadCurve ? (frac * frac) : frac;
          const float r = static_cast<float>(m.startRate) +
                          (static_cast<float>(m.endRate) - static_cast<float>(m.startRate)) * shaped;
          m.currentRate = r < 1.0f ? 1UL : static_cast<uint32_t>(r + 0.5f);
        }
        m.intervalUs = rateToIntervalUs(m.currentRate);
      }
    } else if (m.mode == MODE_MOVE) {
      if (m.moveDoneSteps >= m.targetSteps && !m.stepHigh) {
        stopChannel(i);
        continue;
      }
      if (nowMs != m.lastCalcMs) {
        m.lastCalcMs = nowMs;
        const uint32_t rem = m.targetSteps - m.moveDoneSteps;
        const uint32_t edgeSteps = min(m.moveDoneSteps, rem);
        const uint32_t ramp = 150UL + 6UL * edgeSteps;
        m.currentRate = min(m.endRate, ramp);
        m.intervalUs = rateToIntervalUs(m.currentRate);
      }
    }

    if (static_cast<int32_t>(nowUs - m.nextEdgeUs) >= 0) {
      if (m.stepHigh) {
        stepSetLow(m);
        m.nextEdgeUs = nowUs + (m.intervalUs - PULSE_US);
      } else {
        if (m.mode == MODE_MOVE && m.moveDoneSteps >= m.targetSteps) {
          stopChannel(i);
          continue;
        }
        stepSetHigh(m);
        m.stepCount++;
        if (m.mode == MODE_MOVE) m.moveDoneSteps++;
        m.nextEdgeUs = nowUs + PULSE_US;
      }
      m.stepHigh = !m.stepHigh;
    }
  }

  if (wasRunning && !anyActive()) {
    Serial.println("IDLE");
  }
}

void setup() {
  for (int i = 0; i < 2; ++i) {
    const MotorPins& pins = MOTORS[i];
    // Keep drivers disabled (active-low -> HIGH) at power-on with zero LOW glitch.
#if defined(ARDUINO_SEEED_XIAO_RP2040)
    gpio_init(pins.enable);
    gpio_put(pins.enable, true);
    gpio_set_dir(pins.enable, true);
    gpio_set_drive_strength(pins.enable, GPIO_DRIVE_STRENGTH_12MA);
    pinMode(pins.step, OUTPUT_12MA);
    digitalWrite(pins.step, LOW);
    pinMode(pins.dir, OUTPUT_12MA);
    digitalWrite(pins.dir, LOW);
#else
    digitalWrite(pins.enable, HIGH);
    pinMode(pins.enable, OUTPUT);
    pinMode(pins.step, OUTPUT);
    digitalWrite(pins.step, LOW);
    pinMode(pins.dir, OUTPUT);
    digitalWrite(pins.dir, LOW);
#endif

#if defined(ARDUINO_ARCH_SAMD)
    ch[i].stepPort = g_APinDescription[pins.step].ulPort;
    ch[i].stepMask = (1ul << g_APinDescription[pins.step].ulPin);
#else
    ch[i].stepPin = pins.step;
#endif
    ch[i].mode = MODE_IDLE;
    ch[i].stepHigh = false;
    ch[i].stepCount = 0;
    ch[i].targetSteps = 0;
    ch[i].moveDoneSteps = 0;
  }
#if defined(ARDUINO_SEEED_XIAO_RP2040)
  pinMode(PIN_LED_R, OUTPUT);
  pinMode(PIN_LED_G, OUTPUT);
  pinMode(PIN_LED_B, OUTPUT);
  updateStatusLed();
#endif
  Serial.begin(115200);
}

void loop() {
  if (!Serial.dtr()) {
    stopAll();
    lineLength = 0;
    overflow = false;
    while (Serial.available()) Serial.read();
    return;
  }

  if (liveActive && millis() - lastLiveMs >= LIVE_TIMEOUT_MS) {
    stopAll();
    Serial.println("LIVE TIMEOUT");
  }
  updateMotion();

  for (int i = 0; i < 16 && Serial.available(); ++i) {
    const char value = Serial.read();
    if (value == '\n') {
      if (overflow) Serial.println("ERR command too long");
      else if (lineLength) {
        line[lineLength] = '\0';
        handleCommand(line);
      }
      lineLength = 0;
      overflow = false;
    } else if (value != '\r') {
      if (lineLength < sizeof(line) - 1) line[lineLength++] = value;
      else overflow = true;
    }
  }
}
