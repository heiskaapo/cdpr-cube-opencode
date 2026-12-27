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
#include <hardware/irq.h>
#include <hardware/resets.h>
#include <hardware/watchdog.h>
#include <tusb.h>
#include <SerialPIO.h>
const MotorPins MOTORS[2] = {{D1, D2, D0}, {D8, D7, D9}};
const uint8_t TMC_ADDR[2] = {0, 1}; // A1 (M1): MS1=GND,MS2=GND -> Addr 0; A2 (M2): MS1=+3V3(JP6),MS2=GND -> Addr 1
SerialPIO tmcUart(D6, D10, 64);     // Shared single-wire TMC2209 UART: TX=D6(GPIO0) -> R3 -> bus <- RX=D10(GPIO3)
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
constexpr long LIVE_MAX_RATE = 25000;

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

bool channelHoldEnabled(int idx);

void stopChannelKeepHold(int idx, bool keepHold) {
  MotorChannel& m = ch[idx];
  const MotorPins& pins = MOTORS[idx];
  stepSetLow(m);
  // Release EN (active-low -> HIGH disables TMC2209) unless hold mode is active.
  digitalWrite(pins.enable, keepHold ? LOW : HIGH);
  m.mode = MODE_IDLE;
  m.stepHigh = false;
  m.currentRate = 0;
  m.targetSteps = 0;
  m.moveDoneSteps = 0;
  updateStatusLed();
}

void stopChannel(int idx) {
  stopChannelKeepHold(idx, false);
}

void stopChannelPreserveHold(int idx) {
  stopChannelKeepHold(idx, channelHoldEnabled(idx));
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
    stopChannelPreserveHold(idx);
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

// ---------------------------------------------------------------------------
// TMC2209 Single-Wire Half-Duplex UART Driver (D6 TX -> R3 -> Bus <- D10 RX)
// ---------------------------------------------------------------------------
struct TmcShadow {
  uint8_t irun;
  uint8_t ihold;
  uint8_t iholddelay;
  uint8_t tpowerdown;
  uint16_t mres;
  bool spreadCycle;
  bool intpol;
  bool holdEn;
  bool uartReady;
};
TmcShadow tmcCfg[2] = {
  {16, 6, 6, 20, 8, false, true, false, false},
  {16, 6, 6, 20, 8, false, true, false, false}
};

struct TensionGuard {
  bool active;
  int chIdx;
  uint16_t threshold;
  uint32_t startMs;
  uint32_t lastPollMs;
  uint32_t maxMs;
  uint8_t lowCount;
  bool holdAfter;
};
TensionGuard tensionGuard = {false, 0, 80, 0, 0, 0, 0, false};

bool channelHoldEnabled(int idx) {
  return (idx >= 0 && idx < 2) ? tmcCfg[idx].holdEn : false;
}

#if defined(ARDUINO_SEEED_XIAO_RP2040)
static uint8_t tmcCrc8(const uint8_t* data, uint8_t len) {
  uint8_t crc = 0;
  for (uint8_t i = 0; i < len; ++i) {
    uint8_t b = data[i];
    for (uint8_t j = 0; j < 8; ++j) {
      if (((crc >> 7) ^ (b & 0x01)) != 0) crc = (crc << 1) ^ 0x07;
      else crc <<= 1;
      b >>= 1;
    }
  }
  return crc;
}

static bool tmcWriteReg(uint8_t addr, uint8_t reg, uint32_t val) {
  uint8_t frame[8] = {
    0x05,
    static_cast<uint8_t>(addr & 0x03),
    static_cast<uint8_t>(reg | 0x80),
    static_cast<uint8_t>((val >> 24) & 0xFF),
    static_cast<uint8_t>((val >> 16) & 0xFF),
    static_cast<uint8_t>((val >> 8) & 0xFF),
    static_cast<uint8_t>(val & 0xFF),
    0
  };
  frame[7] = tmcCrc8(frame, 7);
  gpio_set_oeover(D6, GPIO_OVERRIDE_NORMAL);
  delayMicroseconds(2000); // >63 bit times (~550 us) required for TMC2209 UART resync after any Hi-Z bus sag
  while (tmcUart.available()) tmcUart.read();
  tmcUart.write(frame, 8);
  tmcUart.flush();
  delayMicroseconds(1200);
  while (tmcUart.available()) tmcUart.read();
  return true;
}

static bool tmcReadReg(uint8_t addr, uint8_t reg, uint32_t& outVal) {
  uint8_t req[4] = {0x05, static_cast<uint8_t>(addr & 0x03), static_cast<uint8_t>(reg & 0x7F), 0};
  req[3] = tmcCrc8(req, 3);

  // Release D6 right at the end of the 4th byte's stop bit / early SENDDELAY (~385..415 us at 115200 baud)
  // so R3 never fights a StepStick's internal series resistor during the 8-byte TMC2209 reply.
  static const uint16_t releaseDelaysUs[4] = {392, 405, 382, 415};
  for (int attempt = 0; attempt < 4; ++attempt) {
    gpio_pull_up(D10);
    gpio_set_oeover(D6, GPIO_OVERRIDE_NORMAL);
    delayMicroseconds(1500); // Ensure TMC2209 UART resyncs cleanly (>63 bit times HIGH idle)
    while (tmcUart.available()) tmcUart.read();

    const uint32_t tStart = micros();
    tmcUart.write(req, 4);
    while ((micros() - tStart) < releaseDelaysUs[attempt]) {
      // busy-wait with microsecond precision until 4th stop bit finishes
    }
    gpio_set_oeover(D6, GPIO_OVERRIDE_LOW);

    uint8_t buf[24];
    uint8_t n = 0;
    const uint32_t tRx = micros();
    while ((micros() - tRx) < 1600UL && n < sizeof(buf)) {
      if (tmcUart.available()) {
        buf[n++] = static_cast<uint8_t>(tmcUart.read());
        if (n >= 13) break;
      }
    }
    gpio_set_oeover(D6, GPIO_OVERRIDE_NORMAL);

    for (int k = 0; k + 8 <= n; ++k) {
      if (buf[k] == 0x05 && buf[k + 1] == 0xFF && buf[k + 2] == (reg & 0x7F)) {
        if (tmcCrc8(buf + k, 7) == buf[k + 7]) {
          outVal = (static_cast<uint32_t>(buf[k + 3]) << 24) |
                   (static_cast<uint32_t>(buf[k + 4]) << 16) |
                   (static_cast<uint32_t>(buf[k + 5]) << 8) |
                   static_cast<uint32_t>(buf[k + 6]);
          return true;
        }
      }
    }
    delayMicroseconds(600);
  }
  return false;
}

static uint8_t mresToBits(uint16_t mres) {
  switch (mres) {
    case 256: return 0;
    case 128: return 1;
    case 64:  return 2;
    case 32:  return 3;
    case 16:  return 4;
    case 8:   return 5;
    case 4:   return 6;
    case 2:   return 7;
    case 1:   return 8;
    default:  return 5;
  }
}

static uint16_t bitsToMres(uint8_t bits) {
  if (bits > 8) return 8;
  return static_cast<uint16_t>(256u >> bits);
}

static bool tmcApplyGconf(int idx) {
  const uint8_t addr = TMC_ADDR[idx];
  // bit0=0 (internal IRUN/IHOLD), bit2=en_SpreadCycle, bit6=pdn_disable, bit7=mstep_reg_select, bit8=multistep_filt
  uint32_t gconf = 0x000001C0UL | (tmcCfg[idx].spreadCycle ? (1UL << 2) : 0UL);
  return tmcWriteReg(addr, 0x00, gconf);
}

static bool tmcApplyCurrent(int idx) {
  const uint8_t addr = TMC_ADDR[idx];
  tmcApplyGconf(idx);
  // Ensure CHOPCONF.MRES matches shadow (default 1/8) whenever mstep_reg_select is enabled
  uint32_t chop = 0x10000053UL;
  if (tmcReadReg(addr, 0x6C, chop) && bitsToMres(static_cast<uint8_t>((chop >> 24) & 0x0F)) == 256 && tmcCfg[idx].mres != 256) {
    chop &= ~(0x0FUL << 24);
    chop |= (static_cast<uint32_t>(mresToBits(tmcCfg[idx].mres)) << 24) | (1UL << 28);
    tmcWriteReg(addr, 0x6C, chop);
  }
  uint32_t iholdIrun = (static_cast<uint32_t>(tmcCfg[idx].ihold & 0x1F)) |
                       (static_cast<uint32_t>(tmcCfg[idx].irun & 0x1F) << 8) |
                       (static_cast<uint32_t>(tmcCfg[idx].iholddelay & 0x0F) << 16);
  tmcWriteReg(addr, 0x10, iholdIrun);
  tmcWriteReg(addr, 0x11, tmcCfg[idx].tpowerdown);
  return true;
}

static bool tmcApplyMres(int idx) {
  const uint8_t addr = TMC_ADDR[idx];
  tmcApplyGconf(idx);
  uint32_t chop = 0x10000053UL;
  if (!tmcReadReg(addr, 0x6C, chop) || (chop & 0x0FUL) == 0) {
    // Fallback to TMC2209 factory CHOPCONF reset value (TOFF=3, HSTRT=5, TBL=2, intpol=1)
    chop = 0x10000053UL;
  }
  chop &= ~(0x0FUL << 24);
  chop |= (static_cast<uint32_t>(mresToBits(tmcCfg[idx].mres)) << 24);
  if (tmcCfg[idx].intpol) chop |= (1UL << 28);
  else chop &= ~(1UL << 28);
  // Write twice with clean idle gap if first write didn't latch
  for (int tries = 0; tries < 2; ++tries) {
    tmcWriteReg(addr, 0x6C, chop);
    uint32_t verify = 0;
    if (tmcReadReg(addr, 0x6C, verify) &&
        bitsToMres(static_cast<uint8_t>((verify >> 24) & 0x0F)) == tmcCfg[idx].mres &&
        (((verify >> 28) & 1UL) != 0) == tmcCfg[idx].intpol) {
      return true;
    }
  }
  return false;
}

static void tmcInitChannel(int idx) {
  watchdog_update();
  uint32_t ioin = 0;
  if (tmcReadReg(TMC_ADDR[idx], 0x06, ioin) && ((ioin >> 24) & 0xFF) == 0x21) {
    tmcCfg[idx].uartReady = true;
    tmcApplyCurrent(idx);
    tmcApplyMres(idx);
    tmcWriteReg(TMC_ADDR[idx], 0x14, 0x000FFFFFUL); // TCOOLTHRS max so StallGuard4 is always active in StealthChop2
    tmcWriteReg(TMC_ADDR[idx], 0x40, 40);           // Default SGTHRS
  } else {
    tmcCfg[idx].uartReady = false;
  }
}

static bool tmcEnsureInit(int idx) {
  const uint8_t addr = TMC_ADDR[idx];
  uint32_t ioin = 0;
  if (!tmcReadReg(addr, 0x06, ioin) || ((ioin >> 24) & 0xFF) != 0x21) {
    tmcCfg[idx].uartReady = false;
    return false;
  }
  uint32_t ifcnt = 0;
  const bool haveIfcnt = tmcReadReg(addr, 0x02, ifcnt);
  // If TMC2209 power-cycled (VMOT toggled while USB stayed up), IFCNT resets to 0 and CHOPCONF reverts to hardware MS1/MS2.
  if (!tmcCfg[idx].uartReady || (haveIfcnt && (ifcnt & 0xFF) == 0)) {
    tmcCfg[idx].uartReady = true;
    tmcApplyCurrent(idx);
    tmcApplyMres(idx);
    tmcWriteReg(addr, 0x14, 0x000FFFFFUL);
    tmcWriteReg(addr, 0x40, 40);
  }
  return true;
}

static void printTmcShadowJson(int idx) {
  Serial.print("{\"motor\":"); Serial.print(idx + 1);
  Serial.print(",\"addr\":"); Serial.print(TMC_ADDR[idx]);
  Serial.print(",\"connected\":"); Serial.print(tmcCfg[idx].uartReady ? "true" : "false");
  Serial.print(",\"mres\":"); Serial.print(tmcCfg[idx].mres);
  Serial.print(",\"intpol\":"); Serial.print(tmcCfg[idx].intpol ? "true" : "false");
  Serial.print(",\"irun\":"); Serial.print(tmcCfg[idx].irun);
  Serial.print(",\"ihold\":"); Serial.print(tmcCfg[idx].ihold);
  Serial.print(",\"spread\":"); Serial.print(tmcCfg[idx].spreadCycle ? "true" : "false");
  Serial.print(",\"hold\":"); Serial.print(tmcCfg[idx].holdEn ? "true" : "false");
  Serial.print(",\"running\":"); Serial.print(ch[idx].mode != MODE_IDLE ? "true" : "false");
  Serial.print(",\"rate\":"); Serial.print(ch[idx].mode != MODE_IDLE ? ch[idx].currentRate : 0);
  Serial.print('}');
}

static void printTmcJson(int idx) {
  const uint8_t addr = TMC_ADDR[idx];
  uint32_t ioin = 0, ifcnt = 0, gconf = 0, chop = 0, drv = 0, sg = 0, tstep = 0;
  const bool connected = tmcEnsureInit(idx);
  const bool ok = connected && tmcReadReg(addr, 0x06, ioin);
  const uint8_t ver = ok ? static_cast<uint8_t>((ioin >> 24) & 0xFF) : 0;
  if (connected) {
    tmcReadReg(addr, 0x02, ifcnt);
    if (tmcReadReg(addr, 0x00, gconf)) {
      tmcCfg[idx].spreadCycle = ((gconf & (1UL << 2)) != 0);
    }
    if (tmcReadReg(addr, 0x6C, chop)) {
      tmcCfg[idx].mres = bitsToMres(static_cast<uint8_t>((chop >> 24) & 0x0F));
      tmcCfg[idx].intpol = ((chop & (1UL << 28)) != 0);
    }
    tmcReadReg(addr, 0x6F, drv);
    tmcReadReg(addr, 0x41, sg);
    tmcReadReg(addr, 0x12, tstep);
  }
  Serial.print("{\"motor\":"); Serial.print(idx + 1);
  Serial.print(",\"addr\":"); Serial.print(addr);
  Serial.print(",\"connected\":"); Serial.print(connected ? "true" : "false");
  Serial.print(",\"version\":"); Serial.print(ver);
  Serial.print(",\"ifcnt\":"); Serial.print(ifcnt & 0xFF);
  Serial.print(",\"ms1\":"); Serial.print((ioin >> 2) & 1);
  Serial.print(",\"ms2\":"); Serial.print((ioin >> 3) & 1);
  Serial.print(",\"enn\":"); Serial.print(ioin & 1);
  Serial.print(",\"sg_result\":"); Serial.print(sg & 0x3FF);
  Serial.print(",\"tstep\":"); Serial.print(tstep & 0xFFFFF);
  Serial.print(",\"cs_actual\":"); Serial.print((drv >> 16) & 0x1F);
  Serial.print(",\"stealth\":"); Serial.print(((drv >> 30) & 1) ? "true" : "false");
  Serial.print(",\"standstill\":"); Serial.print(((drv >> 31) & 1) ? "true" : "false");
  Serial.print(",\"otpw\":"); Serial.print((drv & 1) ? "true" : "false");
  Serial.print(",\"ot\":"); Serial.print(((drv >> 1) & 1) ? "true" : "false");
  Serial.print(",\"s2ga\":"); Serial.print(((drv >> 2) & 1) ? "true" : "false");
  Serial.print(",\"s2gb\":"); Serial.print(((drv >> 3) & 1) ? "true" : "false");
  Serial.print(",\"ola\":"); Serial.print(((drv >> 6) & 1) ? "true" : "false");
  Serial.print(",\"olb\":"); Serial.print(((drv >> 7) & 1) ? "true" : "false");
  Serial.print(",\"mres\":"); Serial.print(tmcCfg[idx].mres);
  Serial.print(",\"intpol\":"); Serial.print(tmcCfg[idx].intpol ? "true" : "false");
  Serial.print(",\"irun\":"); Serial.print(tmcCfg[idx].irun);
  Serial.print(",\"ihold\":"); Serial.print(tmcCfg[idx].ihold);
  Serial.print(",\"spread\":"); Serial.print(tmcCfg[idx].spreadCycle ? "true" : "false");
  Serial.print(",\"hold\":"); Serial.print(tmcCfg[idx].holdEn ? "true" : "false");
  Serial.print(",\"running\":"); Serial.print(ch[idx].mode != MODE_IDLE ? "true" : "false");
  Serial.print(",\"rate\":"); Serial.print(ch[idx].mode != MODE_IDLE ? ch[idx].currentRate : 0);
  Serial.print('}');
}
static constexpr uint32_t USB_RETRY_MAGIC = 0x55534200UL;
static constexpr uint32_t USB_RETRY_MAX   = 2;

static uint32_t getUsbRetryCount() {
  const uint32_t v = watchdog_hw->scratch[3];
  return ((v & 0xFFFFFF00UL) == USB_RETRY_MAGIC) ? (v & 0xFFUL) : 0;
}

static void setUsbRetryCount(uint32_t count) {
  watchdog_hw->scratch[3] = USB_RETRY_MAGIC | (count & 0xFFUL);
}

static void softUsbResetAndReboot(uint32_t nextRetryCount = 0) {
  tensionGuard.active = false;
  tmcCfg[0].holdEn = false;
  tmcCfg[1].holdEn = false;
  stopAll();
  watchdog_update();
  setUsbRetryCount(nextRetryCount);
  // Electrically detach USB (drop D+ 1.5k pull-up + hold USBCTRL in reset for 350 ms)
  // so the USB hub & Windows detect a clean physical unplug/replug before rebooting.
  tud_disconnect();
  irq_set_enabled(USBCTRL_IRQ, false);
  reset_block(RESETS_RESET_USBCTRL_BITS);
  busy_wait_ms(350);
  watchdog_reboot(0, 0, 10);
  while (true) {}
}
#endif

void handleCommand(char* input) {
  if (!strcmp(input, "HELLO")) {
    Serial.println(LIVE_ID);
    return;
  }
#if defined(ARDUINO_SEEED_XIAO_RP2040)
  if (!strcmp(input, "REBOOT") || !strcmp(input, "USB_RESET")) {
    Serial.println("REBOOTING");
    Serial.flush();
    delay(40);
    softUsbResetAndReboot();
    return;
  }
#endif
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
#if defined(ARDUINO_SEEED_XIAO_RP2040)
  if (!strcmp(input, "TMC_SCAN")) {
    Serial.print("TMC_SCAN [");
    printTmcJson(0);
    Serial.print(',');
    printTmcJson(1);
    Serial.println(']');
    return;
  }
  if (!strcmp(input, "TMC_REINIT")) {
    tmcInitChannel(0);
    tmcInitChannel(1);
    Serial.print("TMC_SCAN [");
    printTmcJson(0);
    Serial.print(',');
    printTmcJson(1);
    Serial.println(']');
    return;
  }
  if (!strcmp(input, "TMC_LOGIC")) {
    // Capture D10 bit-level waveform (1 sample per 4 us = ~2.17 samples/bit at 115200) for addrs 0 & 1
    // Mode 0: D6 stays HIGH (normal R3); Mode 1: D6 Hi-Z after 4 echo bytes
    for (int mode = 0; mode < 2; ++mode) {
      for (uint8_t a = 0; a < 2; ++a) {
        uint8_t req[4] = {0x05, a, 0x06, 0};
        req[3] = tmcCrc8(req, 3);
        gpio_pull_up(D10);
        gpio_set_oeover(D6, GPIO_OVERRIDE_NORMAL);
        while (tmcUart.available()) tmcUart.read();
        tmcUart.write(req, 4);
        tmcUart.flush();
        // Wait for 4 echo bytes (~380 us)
        uint8_t ec = 0;
        const uint32_t te = micros();
        while (ec < 4 && (micros() - te) < 900UL) {
          if (tmcUart.available()) { tmcUart.read(); ec++; }
        }
        if (mode == 1) gpio_set_oeover(D6, GPIO_OVERRIDE_LOW);
        // Sample 240 points @ 5 us = 1200 us (covers SENDDELAY + full 8-byte reply!)
        char trace[241];
        for (int i = 0; i < 240; ++i) {
          trace[i] = digitalRead(D10) ? '1' : '0';
          delayMicroseconds(5);
        }
        trace[240] = '\0';
        gpio_set_oeover(D6, GPIO_OVERRIDE_NORMAL);
        Serial.print("LOGIC m="); Serial.print(mode);
        Serial.print(" a="); Serial.print(a);
        Serial.print(" "); Serial.println(trace);
      }
    }
    Serial.println("LOGIC_DONE");
    return;
  }
  if (!strcmp(input, "TMC_DEBUG")) {
    watchdog_update();
    // Raw diagnostic with exact 365 us Hi-Z release for addrs 0..3
    Serial.print("TMC_DEBUG");
    for (uint8_t a = 0; a < 4; ++a) {
      uint8_t req[4] = {0x05, a, 0x06, 0};
      req[3] = tmcCrc8(req, 3);
      gpio_pull_up(D10);
      gpio_set_oeover(D6, GPIO_OVERRIDE_NORMAL);
      delayMicroseconds(150);
      while (tmcUart.available()) tmcUart.read();
      const uint32_t tStart = micros();
      tmcUart.write(req, 4);
      while ((micros() - tStart) < 370UL) {}
      gpio_set_oeover(D6, GPIO_OVERRIDE_LOW);
      uint8_t buf[24];
      uint8_t n = 0;
      const uint32_t tRx = micros();
      while ((micros() - tRx) < 1500UL && n < sizeof(buf)) {
        if (tmcUart.available()) buf[n++] = static_cast<uint8_t>(tmcUart.read());
      }
      gpio_set_oeover(D6, GPIO_OVERRIDE_NORMAL);
      Serial.print(" a"); Serial.print(a); Serial.print("("); Serial.print(n); Serial.print(")=");
      for (uint8_t i = 0; i < n; ++i) {
        if (buf[i] < 16) Serial.print('0');
        Serial.print(buf[i], HEX);
      }
    }
    Serial.println();
    return;
  }
#endif
  if (!strcmp(input, "STOP")) {
    tensionGuard.active = false;
    tmcCfg[0].holdEn = false;
    tmcCfg[1].holdEn = false;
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

#if defined(ARDUINO_SEEED_XIAO_RP2040)
  // TMC_READ <1|2>
  if (!strcmp(command, "TMC_READ")) {
    long m;
    if (!parseNumber(strtok_r(nullptr, " ", &state), m) || m < 1 || m > 2) {
      Serial.println("ERR invalid command");
      return;
    }
    Serial.print("TMC_READ ");
    printTmcJson(static_cast<int>(m - 1));
    Serial.println();
    return;
  }

  // TMC_CURRENT <1|2> <irun:0..31> <ihold:0..31> [tpowerdown:0..255]
  if (!strcmp(command, "TMC_CURRENT")) {
    long m, irun, ihold, tp = 20;
    if (!parseNumber(strtok_r(nullptr, " ", &state), m) ||
        !parseNumber(strtok_r(nullptr, " ", &state), irun) ||
        !parseNumber(strtok_r(nullptr, " ", &state), ihold) ||
        m < 1 || m > 2 || irun < 0 || irun > 31 || ihold < 0 || ihold > 31) {
      Serial.println("ERR invalid command");
      return;
    }
    const char* tpTok = strtok_r(nullptr, " ", &state);
    if (tpTok && (!parseNumber(tpTok, tp) || tp < 0 || tp > 255)) {
      Serial.println("ERR invalid command");
      return;
    }
    const int idx = static_cast<int>(m - 1);
    tmcCfg[idx].irun = static_cast<uint8_t>(irun);
    tmcCfg[idx].ihold = static_cast<uint8_t>(ihold);
    tmcCfg[idx].tpowerdown = static_cast<uint8_t>(tp);
    if (anyActive()) {
      // Fast live update while stepping: single IHOLD_IRUN write (~3 ms), zero blocking reads!
      uint32_t iholdIrun = (static_cast<uint32_t>(tmcCfg[idx].ihold & 0x1F)) |
                           (static_cast<uint32_t>(tmcCfg[idx].irun & 0x1F) << 8) |
                           (static_cast<uint32_t>(tmcCfg[idx].iholddelay & 0x0F) << 16);
      tmcWriteReg(TMC_ADDR[idx], 0x10, iholdIrun);
      Serial.print("TMC_OK ");
      printTmcShadowJson(idx);
      Serial.println();
    } else {
      tmcApplyCurrent(idx);
      Serial.print("TMC_OK ");
      printTmcJson(idx);
      Serial.println();
    }
    return;
  }

  // TMC_MRES <1|2> <1|2|4|8|16|32|64|128|256> [syncSignedHz]
  // Optional syncSignedHz atomically rescales the step pulse rate right as CHOPCONF updates
  // so shaft RPM stays completely constant while testing torque across step sizes.
  if (!strcmp(command, "TMC_MRES")) {
    long m, mres, syncHz = 0;
    bool hasSyncHz = false;
    if (!parseNumber(strtok_r(nullptr, " ", &state), m) ||
        !parseNumber(strtok_r(nullptr, " ", &state), mres) ||
        m < 1 || m > 2 ||
        (mres != 1 && mres != 2 && mres != 4 && mres != 8 && mres != 16 &&
         mres != 32 && mres != 64 && mres != 128 && mres != 256)) {
      Serial.println("ERR invalid command");
      return;
    }
    const char* hzTok = strtok_r(nullptr, " ", &state);
    if (hzTok) {
      if (!parseNumber(hzTok, syncHz) || labs(syncHz) > MAX_RATE) {
        Serial.println("ERR invalid command");
        return;
      }
      hasSyncHz = true;
    }
    const int idx = static_cast<int>(m - 1);
    tmcCfg[idx].mres = static_cast<uint16_t>(mres);
    tmcApplyMres(idx);
    if (hasSyncHz) {
      setContinuous(idx, syncHz);
      if (liveActive) lastLiveMs = millis();
    }
    Serial.print("TMC_OK ");
    printTmcJson(idx);
    Serial.println();
    return;
  }

  // TMC_INTPOL <1|2> <0|1>
  if (!strcmp(command, "TMC_INTPOL")) {
    long m, en;
    if (!parseNumber(strtok_r(nullptr, " ", &state), m) ||
        !parseNumber(strtok_r(nullptr, " ", &state), en) ||
        m < 1 || m > 2 || (en != 0 && en != 1)) {
      Serial.println("ERR invalid command");
      return;
    }
    const int idx = static_cast<int>(m - 1);
    tmcCfg[idx].intpol = (en != 0);
    tmcApplyMres(idx);
    if (liveActive) lastLiveMs = millis();
    Serial.print("TMC_OK ");
    printTmcJson(idx);
    Serial.println();
    return;
  }

  // TMC_MODE <1|2> <stealth|spread>
  if (!strcmp(command, "TMC_MODE")) {
    long m;
    const char* modeTok = nullptr;
    if (!parseNumber(strtok_r(nullptr, " ", &state), m) || m < 1 || m > 2 ||
        !(modeTok = strtok_r(nullptr, " ", &state))) {
      Serial.println("ERR invalid command");
      return;
    }
    const int idx = static_cast<int>(m - 1);
    if (!strcmp(modeTok, "stealth")) tmcCfg[idx].spreadCycle = false;
    else if (!strcmp(modeTok, "spread")) tmcCfg[idx].spreadCycle = true;
    else {
      Serial.println("ERR invalid mode");
      return;
    }
    tmcApplyGconf(idx);
    Serial.print("TMC_OK ");
    printTmcJson(idx);
    Serial.println();
    return;
  }

  // TMC_HOLD <1|2> <on|off>  (holds EN LOW without stepping so user can lock cables or feel IHOLD torque)
  if (!strcmp(command, "TMC_HOLD")) {
    long m;
    const char* onTok = nullptr;
    if (!parseNumber(strtok_r(nullptr, " ", &state), m) || m < 1 || m > 2 ||
        !(onTok = strtok_r(nullptr, " ", &state))) {
      Serial.println("ERR invalid command");
      return;
    }
    const int idx = static_cast<int>(m - 1);
    if (!strcmp(onTok, "on")) {
      tmcCfg[idx].holdEn = true;
      stopChannelKeepHold(idx, true);
    } else if (!strcmp(onTok, "off")) {
      tmcCfg[idx].holdEn = false;
      stopChannel(idx);
    } else {
      Serial.println("ERR invalid hold");
      return;
    }
    Serial.print("TMC_OK ");
    if (tmcCfg[idx].uartReady) printTmcJson(idx);
    else printTmcShadowJson(idx);
    Serial.println();
    return;
  }

  // TMC_TENSION <1|2> <signedRate> <sgThresh:0..510> <maxMs:500..30000> [holdAfter:0|1]
  if (!strcmp(command, "TMC_TENSION")) {
    long m, signedRate, thresh, maxMs, holdAfter = 0;
    if (!parseNumber(strtok_r(nullptr, " ", &state), m) ||
        !parseNumber(strtok_r(nullptr, " ", &state), signedRate) ||
        !parseNumber(strtok_r(nullptr, " ", &state), thresh) ||
        !parseNumber(strtok_r(nullptr, " ", &state), maxMs) ||
        m < 1 || m > 2 || !signedRate || labs(signedRate) > MAX_RATE ||
        thresh < 0 || thresh > 510 || maxMs < 500 || maxMs > 30000) {
      Serial.println("ERR invalid command");
      return;
    }
    const char* holdTok = strtok_r(nullptr, " ", &state);
    if (holdTok && (!parseNumber(holdTok, holdAfter) || (holdAfter != 0 && holdAfter != 1))) {
      Serial.println("ERR invalid command");
      return;
    }
    const int idx = static_cast<int>(m - 1);
    if (!tmcEnsureInit(idx)) {
      Serial.println("ERR no tmc uart");
      return;
    }
    // StallGuard4 requires StealthChop2 active
    tmcCfg[idx].spreadCycle = false;
    tmcApplyGconf(idx);
    tmcWriteReg(TMC_ADDR[idx], 0x14, 0x000FFFFFUL);
    tmcWriteReg(TMC_ADDR[idx], 0x40, static_cast<uint8_t>(min(255L, thresh / 2)));
    setContinuous(idx, signedRate);
    tensionGuard.active = true;
    tensionGuard.chIdx = idx;
    tensionGuard.threshold = static_cast<uint16_t>(thresh);
    tensionGuard.startMs = millis();
    tensionGuard.lastPollMs = 0;
    tensionGuard.maxMs = static_cast<uint32_t>(maxMs);
    tensionGuard.lowCount = 0;
    tensionGuard.holdAfter = (holdAfter != 0);
    Serial.println("TMC_TENSION_START");
    return;
  }
#endif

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
        stopChannelPreserveHold(i);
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
        stopChannelPreserveHold(i);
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
          stopChannelPreserveHold(i);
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
  // If we just recovered from a hardware watchdog reset (e.g. PSU-off EMI hang),
  // force a 350 ms USB D+ detach so the hub and Windows cleanly re-enumerate the port.
  if (watchdog_enable_caused_reboot()) {
    tud_disconnect();
    delay(350);
    tud_connect();
  }
  tmcUart.begin(115200);
  delay(20);
  tmcInitChannel(0);
  tmcInitChannel(1);
  // 4 s hardware watchdog: auto-recovers the RP2040 if a PSU-off spike ever hangs CPU/USB.
  watchdog_enable(4000, true);
#endif
  Serial.begin(115200);
}

void loop() {
#if defined(ARDUINO_SEEED_XIAO_RP2040)
  watchdog_update();

  // Automatic USB disconnect / Code 43 self-heal:
  // - Once mounted, if a PSU-off EMI transient drops USB (!tud_mounted && !tud_suspended)
  //   for >6 s continuously, electrically detach D+ for 350 ms and reboot cleanly.
  // - On cold boot (never mounted yet), wait a generous 15 s so slow Windows descriptor
  //   enumeration finishes undisturbed, and cap automatic retries at USB_RETRY_MAX (2)
  //   so a board can never enter an infinite reboot loop.
  static bool wasMounted = false;
  static bool unmountedArmed = false;
  static uint32_t unmountedSinceMs = 0;
  if (tud_mounted()) {
    wasMounted = true;
    unmountedArmed = false;
    if (getUsbRetryCount() != 0) setUsbRetryCount(0);
  } else if (tud_suspended()) {
    unmountedArmed = false;
  } else if (!anyActive()) {
    const uint32_t retries = getUsbRetryCount();
    const uint32_t waitMs = wasMounted ? 6000UL : 15000UL;
    if (wasMounted || retries < USB_RETRY_MAX) {
      const uint32_t nowMs = millis();
      if (!unmountedArmed) {
        unmountedArmed = true;
        unmountedSinceMs = nowMs;
      } else if ((nowMs - unmountedSinceMs) >= waitMs) {
        softUsbResetAndReboot(wasMounted ? 1 : (retries + 1));
      }
    }
  }
#endif
  if (!Serial.dtr()) {
    tensionGuard.active = false;
    tmcCfg[0].holdEn = false;
    tmcCfg[1].holdEn = false;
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

#if defined(ARDUINO_SEEED_XIAO_RP2040)
  if (tensionGuard.active) {
    const uint32_t nowMs = millis();
    if ((nowMs - tensionGuard.startMs) >= tensionGuard.maxMs) {
      tensionGuard.active = false;
      if (tensionGuard.holdAfter) tmcCfg[tensionGuard.chIdx].holdEn = true;
      stopChannelKeepHold(tensionGuard.chIdx, tensionGuard.holdAfter);
      Serial.println("TMC_TENSION_DONE timeout");
    } else if ((nowMs - tensionGuard.lastPollMs) >= 45UL) {
      tensionGuard.lastPollMs = nowMs;
      uint32_t sg = 0;
      if (tmcReadReg(TMC_ADDR[tensionGuard.chIdx], 0x41, sg)) {
        const uint16_t sgVal = static_cast<uint16_t>(sg & 0x3FF);
        Serial.print("SG ");
        Serial.print(tensionGuard.chIdx + 1);
        Serial.print(' ');
        Serial.print(sgVal);
        Serial.print(' ');
        Serial.println(tensionGuard.threshold);
        // Ignore first 350 ms spin-up transient before auto-stopping on tension
        if ((nowMs - tensionGuard.startMs) > 350UL && tensionGuard.threshold > 0) {
          if (sgVal <= tensionGuard.threshold) {
            tensionGuard.lowCount++;
            if (tensionGuard.lowCount >= 2) {
              tensionGuard.active = false;
              if (tensionGuard.holdAfter) tmcCfg[tensionGuard.chIdx].holdEn = true;
              stopChannelKeepHold(tensionGuard.chIdx, tensionGuard.holdAfter);
              Serial.print("TMC_TENSION_TRIP ");
              Serial.print(tensionGuard.chIdx + 1);
              Serial.print(' ');
              Serial.println(sgVal);
            }
          } else {
            tensionGuard.lowCount = 0;
          }
        }
      }
    }
  }
#endif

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
