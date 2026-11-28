// 业务流程：登记、授权、核准发布、领取、变动（授权修订/字样更正/撤换确认/上线确认）、
// 引用解析、目录与内容分发、馆方影响查询。
import {
  checkPublishable,
  covers,
  currentLicense,
  dependentsOf,
  effectivePermission,
  serializePerm,
  usageClosure,
} from './permission.mjs';
import { mintCitation, mintId } from './state.mjs';

// 已无可交换权的字段随现行授权隐藏时的占位说明。
export const HIDDEN = '按现行授权隐藏';

export class ServiceError extends Error {
  constructor(status, message, details) {
    super(message);
    this.name = 'ServiceError';
    this.status = status;
    this.details = details;
  }
}

function requireFields(input, fields) {
  for (const field of fields) {
    if (input[field] === undefined || input[field] === null || input[field] === '') {
      throw new ServiceError(400, '缺少必填字段：' + field);
    }
  }
}

// ---------- 受理登记 ----------

// 资料员登记真实权利方和来源；裁片用 cropOf、修订稿用 parent 指向原件，展签用 includes 列出组成。
export function registerArtifact(state, input) {
  requireFields(input, ['id', 'medium']);
  if (state.artifacts.has(input.id)) throw new ServiceError(409, '对象代号已存在：' + input.id);
  const isComposite = Array.isArray(input.includes) && input.includes.length > 0;
  if (!isComposite && !input.rightsHolder) {
    throw new ServiceError(400, '资料员须登记真实权利方：rightsHolder');
  }
  for (const key of ['cropOf', 'parent']) {
    if (input[key] != null && !state.artifacts.has(input[key])) {
      throw new ServiceError(400, `未知的${key === 'cropOf' ? '原件' : '前版'}：` + input[key]);
    }
  }
  if (input.includes != null) {
    if (!Array.isArray(input.includes) || input.includes.some((item) => typeof item !== 'string')) {
      throw new ServiceError(400, 'includes 须为对象代号数组');
    }
    for (const included of input.includes) {
      if (!state.artifacts.has(included)) throw new ServiceError(400, '未知的组成对象：' + included);
    }
  }
  const artifact = {
    id: input.id,
    medium: input.medium,
    rightsHolder: input.rightsHolder ?? null,
    source: input.source ?? null,
    cropOf: input.cropOf ?? null,
    parent: input.parent ?? null,
    includes: input.includes ?? null,
    fields: input.fields ?? {},
    supersededBy: null,
  };
  state.artifacts.set(artifact.id, artifact);
  return artifact;
}

// 权利方登记或修订自己的许可；actor 为操作人，须与对象权利方一致。
export function grantLicense(state, input, actor) {
  requireFields(input, ['target']);
  const artifact = state.artifacts.get(input.target);
  if (!artifact) throw new ServiceError(400, '未知的授权对象：' + input.target);
  if (actor !== undefined && actor !== artifact.rightsHolder) {
    throw new ServiceError(403, '权利方修订仅能变动自己的许可');
  }
  if (!Array.isArray(input.rights) || input.rights.length === 0) {
    throw new ServiceError(400, 'rights 须为非空渠道数组');
  }
  if (!Array.isArray(input.region) || input.region.length === 0) {
    throw new ServiceError(400, 'region 须为非空地区数组');
  }
  const current = currentLicense(state.licenses, input.target);
  const nextRevision = (current?.revision ?? 0) + 1;
  const revision = input.revision ?? nextRevision;
  if (typeof revision !== 'number' || revision < nextRevision) {
    throw new ServiceError(409, `修订号须大于现行号 ${current?.revision ?? 0}`);
  }
  const license = {
    id: input.id ?? mintId(state.licenses, 'L'),
    target: input.target,
    rights: [...input.rights],
    region: [...input.region],
    validUntil: input.validUntil ?? null,
    revision,
  };
  if (state.licenses.has(license.id)) throw new ServiceError(409, '许可编号已存在：' + license.id);
  state.licenses.set(license.id, license);
  return license;
}

// ---------- 核准发布 ----------

// 编辑申请发布：展示用到的全部原件与编辑内容须在指定渠道、地区、时间上均获有效授权。
export function requestRelease(state, input, now) {
  requireFields(input, ['content', 'channel', 'region']);
  if (!state.artifacts.has(input.content)) throw new ServiceError(400, '未知的发布内容：' + input.content);
  const at = input.at ?? now;
  const check = checkPublishable(state.artifacts, state.licenses, input.content, {
    channel: input.channel,
    region: input.region,
    at,
  });
  if (!check.ok) {
    throw new ServiceError(422, '存在未获有效授权的素材，不可在此渠道与地区发布', { failures: check.failures });
  }
  if (input.citation && [...state.releases.values()].some((release) => release.citation === input.citation)) {
    throw new ServiceError(409, '引用号已被使用：' + input.citation);
  }
  let version = 1;
  let replaces = null;
  if (input.replaces != null) {
    const previous = state.releases.get(input.replaces);
    if (!previous) throw new ServiceError(400, '未知的被替代发布：' + input.replaces);
    replaces = previous.id;
    version = previous.version + 1;
  }
  const release = {
    id: mintId(state.releases, 'Pub'),
    citation: input.citation ?? mintCitation(state.releases),
    content: input.content,
    channel: input.channel,
    region: input.region,
    version,
    replaces,
    publishedAt: at,
    downloadedBy: [],
    withdrawnAt: null,
    withdrawalReason: null,
    confirmations: {},
    evidence: [],
  };
  state.releases.set(release.id, release);
  return release;
}

// 历史发布记录（种子资料）：按已核准状态登记。
export function importRelease(state, input) {
  const release = {
    id: input.id,
    citation: input.citation,
    content: input.content,
    channel: input.channel,
    region: input.region,
    version: input.version ?? 1,
    replaces: input.replaces ?? null,
    publishedAt: input.publishedAt ?? null,
    downloadedBy: [...(input.downloadedBy ?? [])],
    withdrawnAt: null,
    withdrawalReason: null,
    confirmations: {},
    evidence: [],
  };
  state.releases.set(release.id, release);
  return release;
}

// 合作方领取可领取内容；已撤下或授权不覆盖时拒绝。
export function claimRelease(state, id, partner, now) {
  const release = state.releases.get(id);
  if (!release) throw new ServiceError(404, '未知的发布：' + id);
  requireFields({ partner }, ['partner']);
  reevaluate(state, now);
  if (release.withdrawnAt) throw new ServiceError(409, '该发布已撤下，不可领取');
  const check = checkPublishable(state.artifacts, state.licenses, release.content, {
    channel: release.channel,
    region: release.region,
    at: now,
  });
  if (!check.ok) throw new ServiceError(409, '当前授权不覆盖该渠道或地区', { failures: check.failures });
  if (!release.downloadedBy.includes(partner)) release.downloadedBy.push(partner);
  return release;
}

// 依现行授权复核全部发布：不再可发布的立即撤下；撤下是终态，不恢复自有渠道的公开访问。
export function reevaluate(state, now) {
  const newlyWithdrawn = [];
  for (const release of state.releases.values()) {
    if (release.withdrawnAt) continue;
    const check = checkPublishable(state.artifacts, state.licenses, release.content, {
      channel: release.channel,
      region: release.region,
      at: now,
    });
    if (check.ok) continue;
    release.withdrawnAt = now;
    release.withdrawalReason = check.failures.map((failure) => failure.artifact);
    for (const partner of release.downloadedBy) {
      release.confirmations[partner] = {
        state: 'pending',
        updatedAt: now,
        history: [{ event: '撤换请求', at: now }],
      };
    }
    newlyWithdrawn.push(release);
  }
  return newlyWithdrawn;
}

// ---------- 后续变动 ----------

export function registerChange(state, input, now, actor) {
  requireFields(input, ['kind']);
  switch (input.kind) {
    case '授权修订':
      requireFields(input, ['target']);
      return applyLicenseRevision(state, input, now, actor);
    case '字样更正':
      requireFields(input, ['target']);
      return applyTextCorrection(state, input, now);
    case '撤换确认':
      return applyTakedownConfirmation(state, input, now);
    case '上线确认':
      return applyLiveReport(state, input, now);
    default:
      throw new ServiceError(400, '未知的变动类型：' + input.kind);
  }
}

function recordChange(state, { id, kind, target, ref, partner, at }) {
  const change = {
    id: id ?? mintId(state.changes, 'Re'),
    kind,
    target,
    ref: ref ?? null,
    partner: partner ?? null,
    at,
  };
  if (state.changes.has(change.id)) throw new ServiceError(409, '变动编号已存在：' + change.id);
  state.changes.set(change.id, change);
  return change;
}

// 授权修订：权利方仅能变动自己的许可；修订生效后复核受影响的发布。
function applyLicenseRevision(state, input, now, actor) {
  const artifact = state.artifacts.get(input.target);
  if (!artifact) throw new ServiceError(400, '未知的授权对象：' + input.target);
  let license;
  if (input.ref) {
    license = state.licenses.get(input.ref);
    if (!license) throw new ServiceError(400, '未知的许可记录：' + input.ref);
    if (license.target !== input.target) throw new ServiceError(422, '许可记录与变动对象不一致');
    if (actor !== undefined && actor !== artifact.rightsHolder) {
      throw new ServiceError(403, '权利方修订仅能变动自己的许可');
    }
  } else if (input.license) {
    license = grantLicense(state, { ...input.license, target: input.target }, actor);
  } else {
    throw new ServiceError(400, '授权修订须给出 ref 或 license');
  }
  const change = recordChange(state, { id: input.id, kind: '授权修订', target: input.target, ref: license.id, at: now });
  const withdrawn = reevaluate(state, now);
  return { change, license, withdrawn: withdrawn.map((release) => release.id) };
}

// 字样更正：仅影响年代、印面释字等著录；已发引用仍指向旧文本来源，不悄悄改指。
function applyTextCorrection(state, input, now) {
  const target = state.artifacts.get(input.target);
  if (!target) throw new ServiceError(400, '未知的更正对象：' + input.target);
  const revision = state.artifacts.get(input.ref);
  if (!revision) throw new ServiceError(400, '未知的更正稿：' + input.ref);
  if (revision.parent !== target.id) throw new ServiceError(422, '更正稿须以前版为 parent');
  if (revision.rightsHolder !== target.rightsHolder) throw new ServiceError(422, '更正稿权利方须与前版一致');
  target.supersededBy = revision.id;
  const change = recordChange(state, { id: input.id, kind: '字样更正', target: target.id, ref: revision.id, at: now });
  return { change };
}

// 撤换确认：外部领取方确认已撤换；未确认的领取方使该渠道保持“撤换中”。
function applyTakedownConfirmation(state, input, now) {
  const release = state.releases.get(input.ref);
  if (!release) throw new ServiceError(400, '未知的发布：' + (input.ref ?? ''));
  requireFields(input, ['partner']);
  if (input.target && input.target !== release.content && input.target !== release.id) {
    throw new ServiceError(422, '确认对象与发布内容不一致');
  }
  if (!release.withdrawnAt) throw new ServiceError(409, '该发布未处于撤换流程：' + release.id);
  const previous = release.confirmations[input.partner];
  release.confirmations[input.partner] = {
    state: 'confirmed',
    updatedAt: now,
    history: [...(previous?.history ?? []), { event: '撤换确认', at: now }],
  };
  release.evidence.push({ kind: '撤换确认', partner: input.partner, at: now });
  const change = recordChange(state, {
    id: input.id,
    kind: '撤换确认',
    target: input.target ?? release.content,
    ref: release.id,
    partner: input.partner,
    at: now,
  });
  return { change, release: release.id, takedown: takedownView(release) };
}

// 上线确认：迟到的旧版上线确认留下证据并推动该渠道继续撤换，
// 绝不把已撤下的资料重新标成可领取。
function applyLiveReport(state, input, now) {
  const release = state.releases.get(input.ref);
  if (!release) throw new ServiceError(400, '未知的发布：' + (input.ref ?? ''));
  requireFields(input, ['partner']);
  release.evidence.push({
    kind: '上线确认',
    partner: input.partner,
    at: now,
    releaseStatus: release.withdrawnAt ? '已撤下' : '发布中',
  });
  if (release.withdrawnAt) {
    const previous = release.confirmations[input.partner];
    release.confirmations[input.partner] = {
      state: 'pending',
      updatedAt: now,
      history: [...(previous?.history ?? []), { event: '旧版仍在线', at: now, note: '继续撤换' }],
    };
  }
  const change = recordChange(state, {
    id: input.id,
    kind: '上线确认',
    target: input.target ?? release.content,
    ref: release.id,
    partner: input.partner,
    at: now,
  });
  return { change, release: release.id, takedown: takedownView(release) };
}

// ---------- 视图与查询 ----------

function takedownView(release) {
  if (!release.withdrawnAt) return null;
  const entries = Object.entries(release.confirmations);
  const pending = entries.filter(([, item]) => item.state !== 'confirmed').map(([partner]) => partner);
  const confirmed = entries.filter(([, item]) => item.state === 'confirmed').map(([partner]) => partner);
  return { state: pending.length ? '撤换中' : '撤换完成', pending, confirmed, evidence: release.evidence };
}

export function statusOf(release) {
  if (!release.withdrawnAt) return { code: 'claimable', label: '可领取' };
  const takedown = takedownView(release);
  return takedown.state === '撤换中'
    ? { code: 'takedown', label: '撤换中', pending: takedown.pending }
    : { code: 'citable-only', label: '仅可引用著录' };
}

// 逐组件描述发布内容：最小描述（代号、形制、权利方、馆藏出处）始终保留，
// 内容字段仅在该组件现行授权覆盖给定渠道与地区时给出，否则随现行授权隐藏。
export function describeComponents(state, release, use) {
  return usageClosure(state.artifacts, release.content).map((artifact) => {
    if (artifact.includes && !currentLicense(state.licenses, artifact.id)) {
      // 复合展签本身未单独授权，以其组成素材为准；编者说明等自有字段照登。
      return {
        code: artifact.id,
        medium: artifact.medium,
        rightsHolder: artifact.rightsHolder,
        source: artifact.source ?? artifact.rightsHolder,
        derivedFrom: null,
        permitted: null,
        fields: artifact.fields,
        supersededBy: artifact.supersededBy,
      };
    }
    const perm = effectivePermission(state.artifacts, state.licenses, artifact.id);
    const permitted = covers(perm, use);
    return {
      code: artifact.id,
      medium: artifact.medium,
      rightsHolder: artifact.rightsHolder,
      source: artifact.source ?? artifact.rightsHolder,
      derivedFrom: artifact.cropOf ?? artifact.parent,
      permitted,
      fields: permitted ? artifact.fields : HIDDEN,
      supersededBy: artifact.supersededBy,
    };
  });
}

function familyRoot(state, release) {
  let current = release;
  const seen = new Set();
  while (current.replaces && state.releases.has(current.replaces) && !seen.has(current.id)) {
    seen.add(current.id);
    current = state.releases.get(current.replaces);
  }
  return current.id;
}

function familyOf(state, release) {
  const root = familyRoot(state, release);
  return [...state.releases.values()]
    .filter((candidate) => familyRoot(state, candidate) === root)
    .sort((left, right) => left.version - right.version);
}

function diff(former, latter) {
  const set = new Set(latter ?? []);
  return (former ?? []).filter((item) => !set.has(item));
}

// 涉及指定对象集合的授权修订及其许可差异。
export function adjustmentsFor(state, artifactIds) {
  const ids = new Set(artifactIds);
  const out = [];
  for (const change of state.changes.values()) {
    if (change.kind !== '授权修订' || !ids.has(change.target)) continue;
    const license = state.licenses.get(change.ref);
    const history = [...state.licenses.values()]
      .filter((item) => item.target === change.target)
      .sort((left, right) => left.revision - right.revision);
    const index = history.findIndex((item) => item.id === change.ref);
    const previous = index > 0 ? history[index - 1] : null;
    out.push({
      change: change.id,
      target: change.target,
      license: change.ref,
      revision: license?.revision ?? null,
      removedRights: diff(previous?.rights, license?.rights),
      addedRights: diff(license?.rights, previous?.rights),
      removedRegion: diff(previous?.region, license?.region),
      addedRegion: diff(license?.region, previous?.region),
      validUntil: license?.validUntil ?? null,
      at: change.at ?? null,
    });
  }
  return out;
}

function describeRelease(state, release, now) {
  const components = describeComponents(state, release, {
    channel: release.channel,
    region: release.region,
    at: now,
  });
  const family = familyOf(state, release);
  const latest = family[family.length - 1];
  return {
    citation: release.citation,
    release: release.id,
    content: release.content,
    version: release.version,
    channel: release.channel,
    region: release.region,
    publishedAt: release.publishedAt,
    withdrawnAt: release.withdrawnAt,
    withdrawalReason: release.withdrawalReason,
    status: statusOf(release),
    components,
    corrections: components
      .filter((component) => component.supersededBy)
      .map((component) => ({
        code: component.code,
        supersededBy: component.supersededBy,
        note: '著录修正：已发引用仍核对旧文本来源',
      })),
    takedown: takedownView(release),
    downloadedBy: release.downloadedBy,
    latestVersion:
      latest.id === release.id
        ? null
        : { release: latest.id, citation: latest.citation, status: statusOf(latest).label },
    rightsAdjustments: adjustmentsFor(
      state,
      usageClosure(state.artifacts, release.content).map((artifact) => artifact.id),
    ),
  };
}

export function getArtifact(state, id) {
  const artifact = state.artifacts.get(id);
  if (!artifact) throw new ServiceError(404, '未知的对象代号：' + id);
  return {
    ...artifact,
    currentLicense: currentLicense(state.licenses, id) ?? null,
    effectivePermission: serializePerm(effectivePermission(state.artifacts, state.licenses, id)),
  };
}

export function getRelease(state, id, now) {
  const release = state.releases.get(id);
  if (!release) throw new ServiceError(404, '未知的发布：' + id);
  reevaluate(state, now);
  return describeRelease(state, release, now);
}

// 引用解析：旧引用始终指向曾发行的那一版及其状态，不悄悄改指新版本。
export function resolveCitation(state, citation, now) {
  const release = [...state.releases.values()].find((item) => item.citation === citation);
  if (!release) throw new ServiceError(404, '未知的引用号：' + citation);
  reevaluate(state, now);
  return describeRelease(state, release, now);
}

// 用户访问视图：给定渠道与地区，辨认哪个版本可领、哪些只能引用著录、哪些还在撤换中。
export function accessView(state, { channel, region, at }, now) {
  if (!channel || !region) throw new ServiceError(400, '访问视图须给定渠道与地区');
  const when = at ?? now;
  reevaluate(state, when);
  const families = new Map();
  for (const release of state.releases.values()) {
    if (release.channel !== channel || release.region !== region) continue;
    const root = familyRoot(state, release);
    if (!families.has(root)) families.set(root, []);
    families.get(root).push({
      release: release.id,
      citation: release.citation,
      version: release.version,
      content: release.content,
      status: statusOf(release),
    });
  }
  return {
    channel,
    region,
    at: when,
    families: [...families.entries()].map(([family, versions]) => {
      const sorted = versions.sort((left, right) => left.version - right.version);
      return {
        family,
        versions: sorted,
        claimable: sorted.find((item) => item.status.code === 'claimable')?.citation ?? null,
      };
    }),
  };
}

// 目录合作方的可搜索著录：获准的组件指出资料与馆藏出处；
// 涉及已禁用内容的摘要或缩略图按当前许可去掉。
export function catalogFeed(state, { region, at }, now) {
  const when = at ?? now;
  reevaluate(state, when);
  const use = { channel: 'catalog', region, at: when };
  const entries = [];
  for (const release of state.releases.values()) {
    const components = describeComponents(state, release, use);
    if (!components.some((component) => component.permitted)) continue;
    entries.push({
      citation: release.citation,
      release: release.id,
      status: statusOf(release).label,
      channel: release.channel,
      region: release.region,
      provenance: components
        .filter((component) => component.permitted)
        .map((component) => ({ code: component.code, source: component.source })),
      components,
      excerpts: excerptsOf(state, release, use),
    });
  }
  return { channel: 'catalog', region: region ?? null, at: when, entries };
}

// 摘要、缩略图等着录字段：仅当其全部来源组件现行授权覆盖该渠道与地区时保留。
function excerptsOf(state, release, use) {
  const byKey = new Map();
  for (const artifact of usageClosure(state.artifacts, release.content)) {
    for (const key of Object.keys(artifact.fields ?? {})) {
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(artifact.id);
    }
  }
  const out = {};
  for (const [key, contributors] of byKey) {
    const allowed = contributors.every((id) =>
      covers(effectivePermission(state.artifacts, state.licenses, id), use),
    );
    if (allowed) out[key] = { from: contributors };
  }
  return out;
}

// 内容合作方的可领取内容：仅限当前仍获有效授权的发布。
export function contentFeed(state, { channel, region, at }, now) {
  if (!channel) throw new ServiceError(400, '内容领取须给定渠道');
  const when = at ?? now;
  reevaluate(state, when);
  const entries = [...state.releases.values()]
    .filter((release) => release.channel === channel && (!region || release.region === region))
    .filter((release) => !release.withdrawnAt)
    .filter(
      (release) =>
        checkPublishable(state.artifacts, state.licenses, release.content, {
          channel: release.channel,
          region: release.region,
          at: when,
        }).ok,
    )
    .map((release) => ({
      citation: release.citation,
      release: release.id,
      version: release.version,
      components: describeComponents(state, release, {
        channel: release.channel,
        region: release.region,
        at: when,
      }),
    }));
  return { channel, region: region ?? null, at: when, entries };
}

// 馆方影响查询：哪一份权利的调整涉及哪些衍生内容及对外领取确认。
export function objectImpact(state, id, now) {
  const artifact = state.artifacts.get(id);
  if (!artifact) throw new ServiceError(404, '未知的对象代号：' + id);
  reevaluate(state, now);
  const relationOf = (candidate) => {
    if (candidate.cropOf === id) return '裁片';
    if (candidate.parent === id) return '修订';
    if ((candidate.includes ?? []).includes(id)) return '展签组成';
    return '间接依赖';
  };
  return {
    object: id,
    medium: artifact.medium,
    rightsHolder: artifact.rightsHolder,
    effectivePermission: serializePerm(effectivePermission(state.artifacts, state.licenses, id)),
    licenseHistory: [...state.licenses.values()]
      .filter((license) => license.target === id)
      .sort((left, right) => left.revision - right.revision),
    rightsAdjustments: adjustmentsFor(state, [id]),
    derivatives: dependentsOf(state.artifacts, id).map((candidate) => ({
      code: candidate.id,
      medium: candidate.medium,
      relation: relationOf(candidate),
    })),
    releases: [...state.releases.values()]
      .filter((release) => usageClosure(state.artifacts, release.content).some((item) => item.id === id))
      .map((release) => ({
        release: release.id,
        citation: release.citation,
        channel: release.channel,
        region: release.region,
        status: statusOf(release),
        downloadedBy: release.downloadedBy,
        takedown: takedownView(release),
      })),
  };
}
