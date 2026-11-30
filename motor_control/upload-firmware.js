const { execFileSync, spawnSync } = require('node:child_process');
const path = require('node:path');

const cli = process.argv[2];
const fqbn = 'Seeeduino:samd:seeed_XIAO_m0';
try {
  const { detected_ports: ports = [] } = JSON.parse(execFileSync(cli, ['board', 'list', '--json'], { encoding: 'utf8' }));
  const targets = ports.filter(({ port }) => {
    const { vid, pid } = port.properties ?? {};
    return Number(vid) === 0x2886 && [0x802f, 0x002f].includes(Number(pid)) && /^COM\d+$/i.test(port.address);
  });
  if (targets.length !== 1) throw new Error(`Expected one USB-connected XIAO SAMD21, found ${targets.length}.`);
  const address = targets[0].port.address;
  const sketch = path.join(__dirname, '..', 'stepper_control');
  console.log(`Building and uploading stepper_control to ${address}…`);
  const upload = spawnSync(cli, ['compile', '--upload', '--fqbn', fqbn, '--port', address, sketch], { stdio: 'inherit' });
  if (upload.error) throw upload.error;
  if (upload.status !== 0) throw new Error('Upload did not complete. Try uploading stepper_control.ino from Arduino IDE.');
  console.log('Firmware uploaded. You can now connect the web app to check the firmware handshake.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
