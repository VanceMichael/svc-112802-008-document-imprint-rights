import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seedFromFixtures } from '../lib/seed.mjs';
import {
  HIDDEN,
  ServiceError,
  accessView,
  catalogFeed,
  claimRelease,
  contentFeed,
  getRelease,
  grantLicense,
  objectImpact,
  registerArtifact,
  registerChange,
  requestRelease,
  resolveCitation,
} from '../lib/service.mjs';

const NOW = '2026-11-28';

async function seeded() {
  return seedFromFixtures(NOW);
}

function componentOf(view, code) {
  return view.components.find((component) => component.code === code);
}

test('种子资料：授权收回后 Pub-6 撤下且 univ-s 已确认，Pub-7 仍可领取', async () => {
  const state = await seeded();
  const pub6 = getRelease(state, 'Pub-6', NOW);
  assert.equal(pub6.status.code, 'citable-only');
  assert.equal(pub6.withdrawnAt, NOW);
  assert.deepEqual(pub6.takedown.confirmed, ['univ-s']);
  const pub7 = getRelease(state, 'Pub-7', NOW);
  assert.equal(pub7.status.code, 'claimable');
});

test('旧引用仍指向曾发行的那一版：内容、状态与著录修正标记', async () => {
  const state = await seeded();
  const view = resolveCitation(state, 'study:seal:6', NOW);
  assert.equal(view.content, 'A-bundle');
  assert.equal(view.status.code, 'citable-only');
  // 拓片与裁片已失去 web 授权，字段随现行授权隐藏；释文仍获准 web/CN。
  assert.equal(componentOf(view, 'A-root').fields, HIDDEN);
  assert.equal(componentOf(view, 'A-print').fields, HIDDEN);
  assert.notEqual(componentOf(view, 'A-txt').fields, HIDDEN);
  // 字样更正只标记著录修正，引用仍核对旧文本来源 A-txt。
  assert.ok(componentOf(view, 'A-txt'));
  assert.equal(componentOf(view, 'A-txt-r2'), undefined);
  assert.deepEqual(view.corrections, [
    { code: 'A-txt', supersededBy: 'A-txt-r2', note: '著录修正：已发引用仍核对旧文本来源' },
  ]);
});

test('访问视图按渠道与地区区分可领取与仅可引用著录', async () => {
  const state = await seeded();
  const webCN = accessView(state, { channel: 'web', region: 'CN' }, NOW);
  assert.equal(webCN.families.length, 1);
  assert.equal(webCN.families[0].versions[0].citation, 'study:seal:6');
  assert.equal(webCN.families[0].versions[0].status.label, '仅可引用著录');
  assert.equal(webCN.families[0].claimable, null);
  const catalogSG = accessView(state, { channel: 'catalog', region: 'SG' }, NOW);
  assert.equal(catalogSG.families[0].claimable, 'study:seal:7');
});

test('馆方按对象代号查权利调整、衍生内容与对外领取确认', async () => {
  const state = await seeded();
  const impact = objectImpact(state, 'A-root', NOW);
  assert.equal(impact.rightsAdjustments.length, 1);
  assert.deepEqual(impact.rightsAdjustments[0].removedRights, ['web']);
  assert.deepEqual(impact.derivatives.map((item) => item.code).sort(), ['A-bundle', 'A-print']);
  const pub6 = impact.releases.find((release) => release.release === 'Pub-6');
  assert.equal(pub6.status.code, 'citable-only');
  assert.deepEqual(pub6.takedown.confirmed, ['univ-s']);
  const pub7 = impact.releases.find((release) => release.release === 'Pub-7');
  assert.equal(pub7.status.code, 'claimable');
});

test('公开目录指出资料与馆藏出处，已禁用内容的字段被去掉', async () => {
  const state = await seeded();
  const feed = catalogFeed(state, { region: 'CN' }, NOW);
  const entry = feed.entries.find((item) => item.citation === 'study:seal:6');
  assert.ok(entry);
  assert.deepEqual(
    entry.provenance.map((item) => item.code).sort(),
    ['A-root', 'A-txt'],
  );
  assert.equal(componentOf(entry, 'A-print').fields, HIDDEN);
  const content = contentFeed(state, { channel: 'web', region: 'CN' }, NOW);
  assert.equal(content.entries.length, 0);
});

test('明天的新一组原件和释文走同一业务流程', async () => {
  const state = await seeded();

  // 登记：资料员登记真实权利方和来源，编者给自己的译文授权。
  registerArtifact(state, { id: 'B-root', medium: '拓片', rightsHolder: 'family-q', source: 'family-q 藏', fields: { thumbnail: 'B-root.png' } });
  registerArtifact(state, { id: 'B-txt', medium: '释文', rightsHolder: 'editor-w', fields: { 释字: '日入千金', 年代: '汉' } });
  registerArtifact(state, { id: 'B-bundle', medium: '网络展签', includes: ['B-root', 'B-txt'] });
  grantLicense(state, { target: 'B-root', rights: ['web', 'catalog'], region: ['CN'], validUntil: '2028-01-01' }, 'family-q');
  grantLicense(state, { target: 'B-txt', rights: ['web', 'catalog'], region: ['CN'], validUntil: '2028-01-01' }, 'editor-w');

  // 权利方修订仅能变动自己的许可。
  assert.throws(
    () => grantLicense(state, { target: 'B-txt', rights: ['web'], region: ['CN'] }, 'family-q'),
    (error) => error instanceof ServiceError && error.status === 403,
  );

  // 核准：渠道、地区、时间任一不覆盖即驳回并列出原因。
  assert.throws(
    () => requestRelease(state, { content: 'B-bundle', channel: 'web', region: 'SG' }, NOW),
    (error) =>
      error instanceof ServiceError &&
      error.status === 422 &&
      error.details.failures.every((failure) => failure.missing.region === 'SG'),
  );
  assert.throws(
    () => requestRelease(state, { content: 'B-bundle', channel: 'web', region: 'CN', at: '2029-01-01' }, NOW),
    (error) => error instanceof ServiceError && error.status === 422 && error.details.failures[0].missing.expired === '2028-01-01',
  );

  const release = requestRelease(state, { content: 'B-bundle', channel: 'web', region: 'CN' }, NOW);
  assert.equal(release.citation, 'study:seal:8');
  assert.equal(release.version, 1);

  // 合作方领取后，权利方收回 web 渠道：发布撤下，渠道标作撤换中。
  claimRelease(state, release.id, 'univ-s', NOW);
  const revised = registerChange(
    state,
    { kind: '授权修订', target: 'B-root', license: { rights: ['catalog'], region: ['CN'], validUntil: '2028-01-01' } },
    NOW,
    'family-q',
  );
  assert.deepEqual(revised.withdrawn, [release.id]);
  assert.equal(getRelease(state, release.id, NOW).status.code, 'takedown');
  assert.deepEqual(getRelease(state, release.id, NOW).status.pending, ['univ-s']);
  assert.throws(
    () => claimRelease(state, release.id, 'lib-b', NOW),
    (error) => error instanceof ServiceError && error.status === 409,
  );

  // 迟到的旧版上线确认：留下证据、继续撤换，不重新标成可领取。
  registerChange(state, { kind: '上线确认', ref: release.id, partner: 'univ-s' }, NOW);
  const afterLive = getRelease(state, release.id, NOW);
  assert.equal(afterLive.status.code, 'takedown');
  assert.equal(afterLive.takedown.evidence.at(-1).kind, '上线确认');
  assert.equal(afterLive.takedown.evidence.at(-1).releaseStatus, '已撤下');

  // 撤换确认后渠道不再标作撤换中，但公开访问不恢复。
  registerChange(state, { kind: '撤换确认', ref: release.id, partner: 'univ-s' }, NOW);
  assert.equal(getRelease(state, release.id, NOW).status.code, 'citable-only');
  assert.equal(contentFeed(state, { channel: 'web', region: 'CN' }, NOW).entries.length, 0);

  // 另发被允许的版本：新引用号；旧引用仍指向旧版，仅提示现行版本。
  registerArtifact(state, { id: 'B-bundle-v2', medium: '网络展签', includes: ['B-txt'] });
  const alternate = requestRelease(state, { content: 'B-bundle-v2', channel: 'web', region: 'CN', replaces: release.id }, NOW);
  assert.equal(alternate.version, 2);
  assert.equal(alternate.citation, 'study:seal:9');
  const oldView = resolveCitation(state, 'study:seal:8', NOW);
  assert.equal(oldView.content, 'B-bundle');
  assert.equal(oldView.status.code, 'citable-only');
  assert.equal(oldView.latestVersion.citation, 'study:seal:9');

  // 著录修正：已发引用仍可核对旧文本来源。
  registerArtifact(state, { id: 'B-txt-r2', medium: '释文', rightsHolder: 'editor-w', parent: 'B-txt', fields: { 释字: '日入千万' } });
  registerChange(state, { kind: '字样更正', target: 'B-txt', ref: 'B-txt-r2' }, NOW);
  const newView = resolveCitation(state, 'study:seal:9', NOW);
  assert.ok(componentOf(newView, 'B-txt'));
  assert.equal(componentOf(newView, 'B-txt-r2'), undefined);
  assert.deepEqual(newView.corrections.map((item) => item.code), ['B-txt']);

  // 后来发现已无可交换权的字段随现行授权隐藏。
  registerChange(
    state,
    { kind: '授权修订', target: 'B-txt', license: { rights: ['web'], region: ['CN'], validUntil: '2028-01-01' } },
    NOW,
    'editor-w',
  );
  const feed = catalogFeed(state, { region: 'CN' }, NOW);
  const oldEntry = feed.entries.find((entry) => entry.citation === 'study:seal:8');
  assert.equal(componentOf(oldEntry, 'B-txt').fields, HIDDEN);
  assert.deepEqual(Object.keys(oldEntry.excerpts), ['thumbnail']);
  assert.equal(feed.entries.some((entry) => entry.citation === 'study:seal:9'), false);

  // 访问视图按版本族展示：旧版仅可引用著录，新版可领取。
  const view = accessView(state, { channel: 'web', region: 'CN' }, NOW);
  const family = view.families.find((item) => item.versions.some((version) => version.citation === 'study:seal:9'));
  assert.deepEqual(
    family.versions.map((version) => [version.citation, version.status.label]),
    [
      ['study:seal:8', '仅可引用著录'],
      ['study:seal:9', '可领取'],
    ],
  );
  assert.equal(family.claimable, 'study:seal:9');

  // 馆方按引用号也能查到权利调整与领取确认。
  const cited = resolveCitation(state, 'study:seal:8', NOW);
  assert.ok(cited.rightsAdjustments.some((item) => item.target === 'B-root' && item.removedRights.includes('web')));
  assert.deepEqual(cited.takedown.confirmed, ['univ-s']);
});

test('修订号不得回退，引用号不得重复', async () => {
  const state = await seeded();
  assert.throws(
    () => grantLicense(state, { target: 'A-root', rights: ['web'], region: ['CN'], revision: 1 }, 'family-x'),
    (error) => error instanceof ServiceError && error.status === 409,
  );
  registerArtifact(state, { id: 'C-root', medium: '拓片', rightsHolder: 'family-q' });
  grantLicense(state, { target: 'C-root', rights: ['web'], region: ['CN'] }, 'family-q');
  requestRelease(state, { content: 'C-root', channel: 'web', region: 'CN' }, NOW);
  assert.throws(
    () => requestRelease(state, { content: 'C-root', channel: 'web', region: 'CN', citation: 'study:seal:8' }, NOW),
    (error) => error instanceof ServiceError && error.status === 409,
  );
});
