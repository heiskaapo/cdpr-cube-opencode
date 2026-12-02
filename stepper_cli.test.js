'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseArgs,
  selectSingleXiaoPort,
  parseStatusLine,
  parsePinTestLine,
  isHealthyPin,
  rpmToHz,
  hzToRpm,
  slewRate,
} = require('./stepper_cli.js');

test('parseArgs defaults to single-motor M1 auto-port with gentle ramp', () => {
  const opts = parseArgs([]);
  assert.equal(opts.port, 'auto');
  assert.equal(opts.motor, '1');
  assert.equal(opts.microsteps, 8);
  assert.equal(opts.fullSteps, 200);
  assert.equal(opts.accelRps2, 2.0);
  assert.equal(opts.selfTest, false);
  assert.equal(opts.check, false);
});

test('parseArgs supports both --flag=value and --flag value forms and validates inputs', () => {
  const opts = parseArgs(['--port=com11', '--motor', '2', '--max-rpm=60', '--self-test']);
  assert.equal(opts.port, 'COM11');
  assert.equal(opts.motor, '2');
  assert.equal(opts.maxRpm, 60);
  assert.equal(opts.selfTest, true);

  assert.throws(() => parseArgs(['--port=INVALID']));
  assert.throws(() => parseArgs(['--motor=3']));
  assert.throws(() => parseArgs(['--microsteps=7']));
});

test('selectSingleXiaoPort detects XIAO RP2040 and SAMD21 and prefers Board 1 serial', () => {
  const rpOnly = selectSingleXiaoPort([
    { FriendlyName: 'USB Serial Device (COM11)', InstanceId: 'USB\\VID_2E8A&PID_000A\\4250304B38353817' },
  ]);
  assert.equal(rpOnly.address, 'COM11');
  assert.equal(rpOnly.board, 'RP2040');

  const dualRp = selectSingleXiaoPort([
    { FriendlyName: 'USB Serial Device (COM7)', InstanceId: 'USB\\VID_2E8A&PID_000A\\4250304B38353816' },
    { FriendlyName: 'USB Serial Device (COM11)', InstanceId: 'USB\\VID_2E8A&PID_000A\\4250304B38353817' },
  ]);
  assert.equal(dualRp.address, 'COM11');

  const samd = selectSingleXiaoPort([
    { FriendlyName: 'Seeeduino XIAO (COM5)', InstanceId: 'USB\\VID_2886&PID_802F\\ABC123' },
  ]);
  assert.equal(samd.address, 'COM5');
  assert.equal(samd.board, 'SAMD21');

  assert.throws(() => selectSingleXiaoPort([]));
});

test('slewRate ramps smoothly through zero on direction reversal', () => {
  // Forward -> Reverse must decelerate to 0 before going negative
  assert.equal(slewRate(300, -500, 100), 200);
  assert.equal(slewRate(80, -500, 100), 0);
  assert.equal(slewRate(0, -500, 100), -100);
  assert.equal(slewRate(-450, -500, 100), -500);
});

test('rpmToHz / hzToRpm and parseStatusLine round-trip cleanly', () => {
  assert.equal(rpmToHz(60, 1600), 1600);
  assert.equal(hzToRpm(800, 1600), 30);

  const parsed = parseStatusLine('STATUS en1=1 dir1=0 rate1=0 steps1=412 en2=1 dir2=1 rate2=0 steps2=95 live=0');
  assert.deepEqual(parsed, {
    en1: 1,
    dir1: 0,
    rate1: 0,
    steps1: 412,
    en2: 1,
    dir2: 1,
    rate2: 0,
    steps2: 95,
    live: 0,
  });
  assert.equal(parseStatusLine('READY LIVE4 RP2040'), null);

  const pt = parsePinTestLine('PINTEST en1=OK step1=OK dir1=OK en2=SHORT_VCC step2=SHORT_VCC dir2=SHORT_GND');
  assert.deepEqual(pt, {
    en1: 'OK',
    step1: 'OK',
    dir1: 'OK',
    en2: 'SHORT_VCC',
    step2: 'SHORT_VCC',
    dir2: 'SHORT_GND',
  });
  assert.equal(isHealthyPin(pt.en1), true);
  assert.equal(isHealthyPin('PULLUP_OK'), true);
  assert.equal(isHealthyPin(pt.en2), false);
  assert.equal(isHealthyPin(pt.dir2), false);
});
