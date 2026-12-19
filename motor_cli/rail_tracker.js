'use strict';
// The hub injects this loader into the phone page. Both cameras use the
// same detector through the existing static route.
if (typeof module !== 'undefined') {
  module.exports = require('../cdpr_sim/vendor/rail_tracker');
} else {
  const detectorScript = document.createElement('script');
  detectorScript.src = '/vendor/rail_tracker.js?v=2';
  document.head.appendChild(detectorScript);
}
