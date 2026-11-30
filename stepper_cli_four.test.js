'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { parseArgs, selectPorts, slew, stepAxis, parseReelInput, formatLiveCommand } = require('./stepper_cli_four');

test('discovers the boards by USB identity rather than COM order', () => {
  const samd = { port: { address: 'COM4', properties: { vid: '0x2886', pid: '0x802F' } } };
  const rp = { port: { address: 'COM12', properties: { vid: '0x2E8A', pid: '0x000A' } } };
  assert.deepEqual(selectPorts([rp, samd]), ['COM4', 'COM12']);

  const rpM34 = { port: { address: 'COM7', properties: { vid: '0x2E8A', pid: '0x000A', serial: '4250304B38353816' } } };
  const rpM12 = { port: { address: 'COM11', properties: { vid: '0x2E8A', pid: '0x000A', serial: '4250304B38353817' } } };
  assert.deepEqual(selectPorts([rpM34, rpM12]), ['COM11', 'COM7']);

  assert.throws(() => selectPorts([]), /exactly one/);
  assert.throws(() => selectPorts([rp, samd, rp]), /exactly one/);
});

test('supports explicit ports, microsteps, rpm, and max-revs settings', () => {
  const parsed = parseArgs(['--ports=com4,com6', '--full-steps=400', '--microsteps=16', '--rpm=30', '--max-revs=5', '--continuous']);
  assert.deepEqual(parsed.ports, ['COM4', 'COM6']);
  assert.equal(parsed.rpm, 30);
  assert.equal(parsed.maxRevs, 5);
  assert.equal(parsed.continuous, true);
  assert.equal(parseArgs([]).continuous, false);
  assert.equal(parseArgs(['--check']).check, true);
  assert.throws(() => parseArgs(['--ports=COM4,COM4']));
  assert.throws(() => parseArgs(['--microsteps=3']));
  assert.throws(() => parseArgs(['--max-revs=0']));
});

test('slews toward target and reaches zero before reversing', () => {
  assert.equal(slew(100, -100, 25), 75);
  assert.equal(slew(10, -100, 25), 0);
  assert.equal(slew(0, -100, 25), -25);
  assert.equal(slew(-10, 100, 25), 0);
  assert.equal(slew(80, 90, 25), 90);
});

test('stepAxis runs finite pulses and automatically stops at zero without overshoot', () => {
  const targetPulses = 1600; // 1.0 reel
  let rem = targetPulses;
  let rate = 0;
  let totalEmitted = 0;

  for (let tick = 0; tick < 400; tick++) {
    const res = stepAxis(rem, rate, 0.025, 667, 1600, 0.025);
    rem = res.remainingPulses;
    rate = res.rateHz;
    totalEmitted += res.emittedPulses;
    if (rem === 0 && rate === 0) break;
  }

  assert.equal(rem, 0);
  assert.equal(rate, 0);
  assert.ok(Math.abs(totalEmitted - targetPulses) <= 1.5, `expected ~${targetPulses} pulses, got ${totalEmitted}`);
});

test('parseReelInput parses single-motor, multi-motor, Finnish motor names, and enforces safety cap', () => {
  assert.deepEqual(parseReelInput('0.5', 2, 10), [0, 0.5, 0, 0]);
  assert.deepEqual(parseReelInput('-0.25', 0, 10), [-0.25, -0.25, -0.25, -0.25]);
  assert.deepEqual(parseReelInput('1:0.5 m3:-1.25 4:0.1', 1, 10), [0.5, 0, -1.25, 0.1]);
  assert.deepEqual(parseReelInput('oikea:0.5 takana:-0.25 edessä:1 vasemmalla:-0.5', 1, 10), [0.5, -0.25, 1, -0.5]);
  assert.throws(() => parseReelInput('15', 1, 10), /safety limit/);
  assert.throws(() => parseReelInput('5:1', 1, 10), /Could not parse/);
});

test('formatLiveCommand inverts all four motor directions while preserving zero', () => {
  assert.equal(formatLiveCommand(0, [200, -300, 400, 500]), 'LIVE -200 300');
  assert.equal(formatLiveCommand(1, [200, -300, 400, 500]), 'LIVE -400 -500');
  assert.equal(formatLiveCommand(1, [0, 0, -400, -500]), 'LIVE 400 500');
  assert.equal(formatLiveCommand(1, [0, 0, 0, 0]), 'LIVE 0 0');
});
