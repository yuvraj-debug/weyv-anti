'use strict';

const settings = require('./settings');

/**
 * Weyv Ultra Updater.
 * Running the customized VIP Lifetime Edition. Remote auto-overwrites are disabled.
 */

let onChange = () => {};
let state = {
  status: 'latest',
  version: '1.0.12',
  notes: 'Weyv Ultra Lifetime Edition',
  percent: 0,
  message: 'You have the latest VIP Lifetime version of Weyv Ultra.',
  skipped: false,
};

function set(next) {
  state = { ...state, ...next };
  onChange(state);
}

function init(options) {
  onChange = options.changed || onChange;
  set({ status: 'latest', version: '1.0.12', notes: 'Weyv Ultra VIP Lifetime Edition' });
}

function check(manual = true) {
  set({ status: 'checking', message: 'Checking for updates…' });
  setTimeout(() => {
    set({ status: 'latest', version: '1.0.12', notes: 'Weyv Ultra VIP Lifetime is up to date.' });
  }, 400);
}

function install() {}
function download() {}
function restart() {}
function skip(version) {}

module.exports = {
  init,
  check,
  download,
  restart,
  install,
  skip,
  state: () => state,
  getState: () => state,
};
