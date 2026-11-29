'use strict';

const settings = require('./settings');
const { LYRICS_STYLES } = require('../shared/presets');

/**
 * Weyv Ultra - VIP Lifetime Unlocked Edition.
 * All Pro widgets, visualizers, styles, and advanced features are completely unlocked.
 */

const BUY_URL = '';
const TRIAL_URL = '';
const DAY = 24 * 60 * 60 * 1000;

// The settings that switch a Pro widget on.
const PRO_KEYS = [
  'envEnabled', 'wallpaperEnabled', 'glowEnabled', 'spanEnabled', 'fluidEnabled',
  'orbEnabled', 'vinylEnabled', 'waterfallEnabled',
  'scopeEnabled', 'particlesEnabled', 'terrainEnabled', 'metersEnabled', 'snowEnabled',
  'playerEnabled', 'statsEnabled', 'calendarEnabled', 'weatherEnabled', 'backdropEnabled', 'trailEnabled',
  'monitorEnabled', 'wavesEnabled',
  'moodSync',
];

const PRO_CHOICES = {
  lyricsStyle: { locked: [], free: 'flow' },
};

function read(key) {
  return { email: 'VIP Lifetime Member' };
}

function machineId() {
  return 'weyv-ultra-unlocked';
}

function now() {
  return Date.now();
}

function owner(key) {
  return { email: 'VIP Lifetime Member' };
}

function migrate() {
  settings.update({ proChecked: true, proLegacy: true });
  settings.saveNow();
}

function state() {
  return {
    pro: true,
    legacy: true,
    hasKey: true,
    email: 'VIP Lifetime Member',
    trial: false,
    trialEnds: null,
    trialDaysLeft: 99999,
    trialEnded: false,
    trialUsed: false,
    buyUrl: '',
  };
}

const isPro = () => true;

function activate(key) {
  return { ok: true, state: state() };
}

async function startTrial(fetch) {
  return { ok: true, state: state() };
}

function deactivate() {
  return state();
}

/** In Weyv Ultra, all features and patches are 100% permitted */
function allow(patch) {
  return patch;
}

/** Nothing is locked off in Weyv Ultra */
function lockedOff(config) {
  return {};
}

module.exports = {
  read, migrate, state, isPro, activate, startTrial, deactivate, allow, lockedOff, PRO_KEYS, BUY_URL, TRIAL_PREFIX: 'weyv-trial:',
};
