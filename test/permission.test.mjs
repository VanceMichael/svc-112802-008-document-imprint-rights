import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  checkPublishable,
  covers,
  effectivePermission,
  serializePerm,
  usageClosure,
} from '../lib/permission.mjs';
import { grantLicense, registerArtifact } from '../lib/service.mjs';
import { createState } from '../lib/state.mjs';

function base() {
  const state = createState();
  registerArtifact(state, { id: 'R', medium: '拓片', rightsHolder: 'h1' });
  registerArtifact(state, { id: 'C', medium: '裁片', rightsHolder: 'h2', cropOf: 'R' });
  registerArtifact(state, { id: 'T', medium: '释文', rightsHolder: 'h3' });
  registerArtifact(state, { id: 'B', medium: '网络展签', includes: ['C', 'T'] });
  return state;
}

test('裁片沿用原件适用范围：自身许可与原件许可取交集', () => {
  const state = base();
  grantLicense(state, { target: 'R', rights: ['web', 'catalog'], region: ['CN', 'SG'], validUntil: '2027-03-01' }, 'h1');
  grantLicense(state, { target: 'C', rights: ['web'], region: ['CN', 'SG'] }, 'h2');
  const perm = serializePerm(effectivePermission(state.artifacts, state.licenses, 'C'));
  assert.deepEqual(perm.rights, ['web']);
  assert.deepEqual(perm.region, ['CN', 'SG']);
  assert.equal(perm.validUntil, '2027-03-01');
});

test('原件收回渠道后裁片随之失效', () => {
  const state = base();
  grantLicense(state, { target: 'R', rights: ['web', 'catalog'], region: ['CN'] }, 'h1');
  grantLicense(state, { target: 'C', rights: ['web'], region: ['CN'] }, 'h2');
  grantLicense(state, { target: 'R', rights: ['catalog'], region: ['CN'] }, 'h1');
  const perm = effectivePermission(state.artifacts, state.licenses, 'C');
  assert.equal(covers(perm, { channel: 'web', region: 'CN' }), false);
  assert.equal(covers(perm, { channel: 'catalog', region: 'CN' }), false);
});

test('未单独授权的裁片与修订稿直接沿用原件范围', () => {
  const state = base();
  registerArtifact(state, { id: 'T2', medium: '释文', rightsHolder: 'h3', parent: 'T' });
  grantLicense(state, { target: 'T', rights: ['web'], region: ['CN'] }, 'h3');
  assert.equal(covers(effectivePermission(state.artifacts, state.licenses, 'T2'), { channel: 'web', region: 'CN' }), true);
  const stateC = base();
  grantLicense(stateC, { target: 'R', rights: ['catalog'], region: ['SG'] }, 'h1');
  assert.equal(covers(effectivePermission(stateC.artifacts, stateC.licenses, 'C'), { channel: 'catalog', region: 'SG' }), true);
});

test('截止日含当日，逾期失效', () => {
  const state = base();
  grantLicense(state, { target: 'R', rights: ['web'], region: ['CN'], validUntil: '2027-01-01' }, 'h1');
  const perm = effectivePermission(state.artifacts, state.licenses, 'R');
  assert.equal(covers(perm, { channel: 'web', region: 'CN', at: '2027-01-01' }), true);
  assert.equal(covers(perm, { channel: 'web', region: 'CN', at: '2027-01-01T10:00:00Z' }), true);
  assert.equal(covers(perm, { channel: 'web', region: 'CN', at: '2027-01-02' }), false);
});

test('发布核准要求全部原件与编辑内容均获有效授权', () => {
  const state = base();
  grantLicense(state, { target: 'R', rights: ['web'], region: ['CN'] }, 'h1');
  grantLicense(state, { target: 'C', rights: ['web'], region: ['CN'] }, 'h2');
  assert.deepEqual(
    usageClosure(state.artifacts, 'B').map((artifact) => artifact.id),
    ['B', 'C', 'R', 'T'],
  );
  const before = checkPublishable(state.artifacts, state.licenses, 'B', { channel: 'web', region: 'CN', at: '2026-11-28' });
  assert.equal(before.ok, false);
  assert.deepEqual(before.failures.map((failure) => failure.artifact), ['T']);
  grantLicense(state, { target: 'T', rights: ['web'], region: ['CN'] }, 'h3');
  const after = checkPublishable(state.artifacts, state.licenses, 'B', { channel: 'web', region: 'CN', at: '2026-11-28' });
  assert.equal(after.ok, true);
});

test('未单独授权的复合展签本身不需要许可，以其组成素材为准', () => {
  const state = base();
  grantLicense(state, { target: 'R', rights: ['web'], region: ['CN'] }, 'h1');
  grantLicense(state, { target: 'C', rights: ['web'], region: ['CN'] }, 'h2');
  grantLicense(state, { target: 'T', rights: ['web'], region: ['CN'] }, 'h3');
  const check = checkPublishable(state.artifacts, state.licenses, 'B', { channel: 'web', region: 'CN', at: '2026-11-28' });
  assert.equal(check.ok, true);
});
