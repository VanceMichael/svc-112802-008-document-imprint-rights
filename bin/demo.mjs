// 业务演示：先用 fixtures 的存量资料重现“授权收回 → 撤下 → 引用仍解析”，
// 再让编辑提交明天的新一组原件和释文，走同一业务流程。
import { seedFromFixtures } from '../lib/seed.mjs';
import {
  ServiceError,
  accessView,
  catalogFeed,
  claimRelease,
  getRelease,
  grantLicense,
  objectImpact,
  registerArtifact,
  registerChange,
  requestRelease,
  resolveCitation,
} from '../lib/service.mjs';

const NOW = '2026-11-28';
const state = await seedFromFixtures(NOW);

function show(title, value) {
  console.log('\n=== ' + title + ' ===');
  console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
}

function briefRelease(view) {
  return {
    citation: view.citation,
    release: view.release,
    version: view.version,
    status: view.status.label,
    components: view.components.map((component) => ({
      code: component.code,
      permitted: component.permitted,
      fields: component.fields,
    })),
    corrections: view.corrections,
    takedown: view.takedown && { state: view.takedown.state, pending: view.takedown.pending, confirmed: view.takedown.confirmed },
    latestVersion: view.latestVersion,
  };
}

// ---------- 存量：授权方收回线上使用权之后 ----------

show('一、用户访问视图 web/CN：Pub-6 已撤下，Pub-7 在 catalog/SG 仍可领', {
  webCN: accessView(state, { channel: 'web', region: 'CN' }, NOW).families,
  catalogSG: accessView(state, { channel: 'catalog', region: 'SG' }, NOW).families,
});

show('二、旧引用 study:seal:6 仍指向曾发行的那一版及其状态', briefRelease(resolveCitation(state, 'study:seal:6', NOW)));

show('三、馆方按对象代号查 A-root：权利调整、衍生内容、对外领取确认', {
  rightsAdjustments: objectImpact(state, 'A-root', NOW).rightsAdjustments,
  derivatives: objectImpact(state, 'A-root', NOW).derivatives,
  releases: objectImpact(state, 'A-root', NOW).releases.map((release) => ({
    citation: release.citation,
    status: release.status.label,
    takedown: release.takedown && release.takedown.state,
  })),
});

show('四、公开目录（catalog/CN）：A-print 已禁用，其字段随现行授权隐藏', {
  entries: catalogFeed(state, { region: 'CN' }, NOW).entries.map((entry) => ({
    citation: entry.citation,
    provenance: entry.provenance,
    hidden: entry.components.filter((component) => component.fields === '按现行授权隐藏').map((component) => component.code),
  })),
});

// ---------- 明天：编辑提交另一组原件和释文，走同一业务流程 ----------

registerArtifact(state, { id: 'B-root', medium: '拓片', rightsHolder: 'family-q', source: 'family-q 藏', fields: { thumbnail: 'B-root.png' } });
registerArtifact(state, { id: 'B-txt', medium: '释文', rightsHolder: 'editor-w', fields: { 释字: '日入千金', 年代: '汉' } });
registerArtifact(state, { id: 'B-bundle', medium: '网络展签', includes: ['B-root', 'B-txt'] });
grantLicense(state, { target: 'B-root', rights: ['web', 'catalog'], region: ['CN'], validUntil: '2028-01-01' }, 'family-q');
grantLicense(state, { target: 'B-txt', rights: ['web', 'catalog'], region: ['CN'], validUntil: '2028-01-01' }, 'editor-w');

try {
  grantLicense(state, { target: 'B-txt', rights: ['web'], region: ['CN'] }, 'family-q');
} catch (error) {
  show('五、他人不得变动 editor-w 的许可', `${error.status} ${error.message}`);
}

try {
  requestRelease(state, { content: 'B-bundle', channel: 'web', region: 'SG' }, NOW);
} catch (error) {
  if (error instanceof ServiceError) {
    show('六、SG 不在授权地区内，核准驳回并列出原因', error.details.failures.map((failure) => ({ artifact: failure.artifact, missing: failure.missing })));
  }
}

const release = requestRelease(state, { content: 'B-bundle', channel: 'web', region: 'CN' }, NOW);
show('七、核准通过：' + release.id + ' / ' + release.citation, { version: release.version });

claimRelease(state, release.id, 'univ-s', NOW);
const revoked = registerChange(
  state,
  { kind: '授权修订', target: 'B-root', license: { rights: ['catalog'], region: ['CN'], validUntil: '2028-01-01' } },
  NOW,
  'family-q',
);
show('八、family-q 收回 web 渠道，发布随即撤下', { withdrawn: revoked.withdrawn, takedown: getRelease(state, release.id, NOW).takedown.state });

registerChange(state, { kind: '上线确认', ref: release.id, partner: 'univ-s' }, NOW);
show('九、迟到的旧版上线确认：留下证据、继续撤换，不恢复可领取', {
  status: getRelease(state, release.id, NOW).status.label,
  evidence: getRelease(state, release.id, NOW).takedown.evidence,
});

registerChange(state, { kind: '撤换确认', ref: release.id, partner: 'univ-s' }, NOW);
show('十、univ-s 确认撤换后，该渠道不再标作撤换中', getRelease(state, release.id, NOW).status.label);

registerArtifact(state, { id: 'B-bundle-v2', medium: '网络展签', includes: ['B-txt'] });
const alternate = requestRelease(state, { content: 'B-bundle-v2', channel: 'web', region: 'CN', replaces: release.id }, NOW);
show('十一、另发被允许的版本（仅含释文）', { release: alternate.id, citation: alternate.citation, version: alternate.version });

show('十二、旧引用仍指向旧版，仅提示现行版本，不悄悄改指', briefRelease(resolveCitation(state, release.citation, NOW)));

registerArtifact(state, { id: 'B-txt-r2', medium: '释文', rightsHolder: 'editor-w', parent: 'B-txt', fields: { 释字: '日入千万', 年代: '汉' } });
registerChange(state, { kind: '字样更正', target: 'B-txt', ref: 'B-txt-r2' }, NOW);
show('十三、字样更正后，已发引用仍可核对旧文本来源', resolveCitation(state, alternate.citation, NOW).corrections);

registerChange(
  state,
  { kind: '授权修订', target: 'B-txt', license: { rights: ['web'], region: ['CN'], validUntil: '2028-01-01' } },
  NOW,
  'editor-w',
);
show('十四、释文失去 catalog 交换权后，目录中的相应字段随现行授权隐藏', {
  entries: catalogFeed(state, { region: 'CN' }, NOW).entries.map((entry) => ({
    citation: entry.citation,
    excerpts: entry.excerpts,
    hidden: entry.components.filter((component) => component.fields === '按现行授权隐藏').map((component) => component.code),
  })),
});

show('十五、最终访问视图 web/CN', accessView(state, { channel: 'web', region: 'CN' }, NOW).families);
