import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { validateVerificationReceipt } from '../scripts/spec-tracker.mjs';

function setupTempRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-tracker-gate-'));
  execFileSync('git', ['init', '-b', 'main'], { cwd: root });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root });
  fs.writeFileSync(path.join(root, 'README.md'), 'hello\n');
  execFileSync('git', ['add', '.'], { cwd: root });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: root });
  const headSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  return { root, headSha };
}

test('validateVerificationReceipt blocks when receipt is missing', () => {
  const { root } = setupTempRepo();
  try {
    assert.throws(
      () => validateVerificationReceipt({ cwd: root, targetCwd: root, issueNumber: 72, isUiTicket: true }),
      /VERIFICATION_GATE_BLOCKED.*Missing verification receipt/,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('validateVerificationReceipt blocks when commitSha does not match HEAD', () => {
  const { root } = setupTempRepo();
  try {
    fs.mkdirSync(path.join(root, '.verification'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.verification', 'issue-72.json'),
      JSON.stringify({
        issue: 72,
        verdict: 'PASS',
        commitSha: 'deadbeef0000',
        checks: { diffReviewed: true, testsPassed: true },
      }),
    );
    assert.throws(
      () => validateVerificationReceipt({ cwd: root, targetCwd: root, issueNumber: 72, isUiTicket: false }),
      /VERIFICATION_GATE_BLOCKED.*does not match/,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('validateVerificationReceipt blocks UI ticket when desktop/mobile screenshots are missing', () => {
  const { root, headSha } = setupTempRepo();
  try {
    fs.mkdirSync(path.join(root, '.verification'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.verification', 'issue-72.json'),
      JSON.stringify({
        issue: 72,
        verdict: 'PASS',
        commitSha: headSha,
        checks: { diffReviewed: true, testsPassed: true, visualParity: 'PASS' },
        screenshots: { desktop: '.verification/screenshots/d.png', mobile: '.verification/screenshots/m.png' },
      }),
    );
    assert.throws(
      () => validateVerificationReceipt({ cwd: root, targetCwd: root, issueNumber: 72, isUiTicket: true }),
      /VERIFICATION_GATE_BLOCKED.*missing desktop screenshot file/,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('validateVerificationReceipt passes when receipt SHA, checks, and UI screenshots exist', () => {
  const { root, headSha } = setupTempRepo();
  try {
    fs.mkdirSync(path.join(root, '.verification', 'screenshots'), { recursive: true });
    fs.writeFileSync(path.join(root, '.verification', 'screenshots', 'd.png'), 'png');
    fs.writeFileSync(path.join(root, '.verification', 'screenshots', 'm.png'), 'png');
    fs.writeFileSync(
      path.join(root, '.verification', 'issue-72.json'),
      JSON.stringify({
        issue: 72,
        verdict: 'PASS',
        commitSha: headSha,
        checks: { diffReviewed: true, testsPassed: true, visualParity: 'PASS' },
        screenshots: {
          desktop: '.verification/screenshots/d.png',
          mobile: '.verification/screenshots/m.png',
        },
      }),
    );
    const receipt = validateVerificationReceipt({ cwd: root, targetCwd: root, issueNumber: 72, isUiTicket: true });
    assert.equal(receipt.verdict, 'PASS');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
